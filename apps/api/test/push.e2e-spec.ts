import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createECDH, randomBytes } from 'node:crypto';
import request from 'supertest';
import * as webpush from 'web-push';
import { loadEnv } from '../src/config/env';
import { deviceLabel, isPushEndpoint } from '../src/notifications/push-devices';
import { PushService } from '../src/notifications/push.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { asTenant } from '../src/prisma/tenant-context';
import { categoryId, createApp, invite, PASSWORD, registerCompany, Session, today } from './helpers';

const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36';

describe('Notifications on devices', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let push: PushService;
  let admin: Session;
  let lead: Session & { email: string };
  let dev: Session & { email: string };
  let food: string;
  let seq = 0;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    push = app.get(PushService);
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());
  afterEach(async () => {
    await prisma.pushDevice.deleteMany({});
    push.sent.length = 0;
  });

  const subscription = () => ({
    endpoint: `https://fcm.googleapis.com/fcm/send/device-${++seq}`,
    keys: { p256dh: createECDH('prime256v1').generateKeys('base64url'), auth: randomBytes(16).toString('base64url') },
  });
  const add = async (s: Session, sub = subscription()) =>
    (await s.agent.post('/push/devices').set('User-Agent', ANDROID).send(sub).expect(201)).body as { id: string; endpoint: string; label: string };
  const devices = async (s: Session) => ((await s.agent.get('/push').expect(200)).body as { devices: { id: string; endpoint: string }[] }).devices;
  async function file(s: Session, amount = 120): Promise<string> {
    const res = await s.agent.post('/expenses').send({ expenseDate: today(), merchant: 'Cafe', amount, categoryId: food, paymentMode: 'CASH' }).expect(201);
    await s.agent.post(`/expenses/${res.body.id}/submit`).expect(200);
    return res.body.id as string;
  }
  const approve = (token: string) => request(app.getHttpServer()).post('/approval-links/approve').send({ token });

  it('tells each device, and approves from the notification', async () => {
    const one = await add(lead);
    const two = await add(lead);
    expect(one.label).toBe('Chrome on Android');
    const id = await file(dev);
    expect(push.sent.map((p) => p.endpoint).sort()).toEqual([one.endpoint, two.endpoint].sort());
    const { message } = push.sent[0];
    expect(message).toEqual({
      title: 'Dev sent you an expense to approve',
      body: 'INR 120.00 at Cafe (Office food and transportation)',
      url: `/expenses/${id}`,
      tag: `/expenses/${id}`,
      approve: expect.any(String),
    });
    push.sent.length = 0;
    const mine = await add(dev);
    await approve(message.approve!).expect(200);
    const claim = (await dev.agent.get(`/expenses/${id}`).expect(200)).body;
    expect([claim.status, claim.events.at(-1).comment, claim.events.at(-1).actor.id]).toEqual(['APPROVED', 'Approved from a notification', lead.id]);
    // The person who filed it is told, with nothing to approve.
    expect(push.sent).toEqual([{ endpoint: mine.endpoint, message: { title: 'Your expense was approved', body: expect.stringContaining('Approved by Lead.'), url: `/expenses/${id}`, tag: `/expenses/${id}` } }]);
    expect((await approve(message.approve!).expect(409)).body.message).toMatch(/already approved/);
  });

  it('leaves the button out when the claim goes over a budget or the company turned it off', async () => {
    await add(lead);
    const budget = (await admin.agent.post('/budgets').send({ categoryId: food, period: 'MONTH', date: today(), allocated: 1 }).expect(201)).body.id as string;
    await file(dev);
    await admin.agent.delete(`/budgets/${budget}`).expect(204);
    await admin.agent.patch('/company').send({ emailApprovals: false }).expect(200);
    await file(dev);
    await admin.agent.patch('/company').send({ emailApprovals: true }).expect(200);
    await file(dev);
    expect(push.sent.map((p) => !!p.message.approve)).toEqual([false, false, true]);
  });

  it('leaves the button out when the receipt is declared missing, which needs a look', async () => {
    await add(lead);
    await admin.agent.patch('/company').send({ receiptDeclarationUpTo: 1000 }).expect(200);
    const { id } = (await dev.agent.post('/expenses').send({ expenseDate: today(), merchant: 'Cab', amount: 800, categoryId: food, paymentMode: 'CASH' }).expect(201)).body as { id: string };
    await dev.agent.put(`/expenses/${id}/missing-receipt`).send({ reason: 'Lost' }).expect(200);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    expect(push.sent).toHaveLength(1);
    expect(push.sent[0].message.body).toContain('No receipt: Lost');
    expect(push.sent[0].message.approve).toBeUndefined();
  });

  it('ends the Approve buttons already sent to a device when it is removed, and only those', async () => {
    const shared = await add(lead);
    const phone = await add(lead);
    const id = await file(dev);
    const token = (endpoint: string) => push.sent.find((p) => p.endpoint === endpoint)!.message.approve!;
    const [onShared, onPhone] = [token(shared.endpoint), token(phone.endpoint)];
    expect(onShared).not.toBe(onPhone);
    await lead.agent.delete(`/push/devices/${shared.id}`).expect(204);
    await approve(onShared).expect(400);
    expect((await dev.agent.get(`/expenses/${id}`).expect(200)).body.status).toBe('SUBMITTED');
    await approve(onPhone).expect(200);
  });

  it('refuses from the notification once the claim goes over a budget, whatever kind', async () => {
    await add(lead);
    const spent = Number((await prisma.expense.aggregate({ where: { categoryId: food }, _sum: { amount: true } }))._sum.amount ?? 0);
    const budget = (await admin.agent.post('/budgets').send({ categoryId: food, period: 'MONTH', date: today(), allocated: spent + 150 }).expect(201)).body.id as string;
    const first = await file(dev, 100);
    const second = await file(dev, 40);
    const [a, b] = push.sent.map((p) => p.message.approve!);
    expect([!!a, !!b]).toEqual([true, true]);
    await admin.agent.patch(`/budgets/${budget}`).send({ allocated: 1 }).expect(200);
    expect((await approve(a).expect(409)).body.message).toMatch(/now goes over a budget/);
    expect((await dev.agent.get(`/expenses/${first}`).expect(200)).body.status).toBe('SUBMITTED');
    // Still approvable on its own page, where the overrun shows.
    await lead.agent.post(`/expenses/${second}/approve`).send({}).expect(200);
    await admin.agent.delete(`/budgets/${budget}`).expect(204);
    await approve(a).expect(200);
  });

  it('keeps each person to their own devices, and companies apart', async () => {
    const mine = await add(lead);
    expect(await devices(dev)).toEqual([]);
    await dev.agent.delete(`/push/devices/${mine.id}`).expect(404);
    const other = await registerCompany(app, 'Other Co');
    expect(await devices(other)).toEqual([]);
    await other.agent.delete(`/push/devices/${mine.id}`).expect(404);
    await other.agent.post('/push/devices').send({ ...subscription(), endpoint: mine.endpoint }).expect(409);
    expect((await devices(lead)).map((d) => d.id)).toEqual([mine.id]);
    await lead.agent.delete(`/push/devices/${mine.id}`).expect(204);
    expect(await devices(lead)).toEqual([]);
    await request(app.getHttpServer()).get('/push').expect(401);
  });

  it('gives a shared browser to whoever turned it on last', async () => {
    const sub = subscription();
    await add(lead, sub);
    await add(dev, sub);
    expect([(await devices(lead)).length, (await devices(dev)).length]).toEqual([0, 1]);
  });

  it('keeps the ten newest devices', async () => {
    const first = await add(lead);
    for (let i = 0; i < 10; i++) await add(lead);
    const ids = (await devices(lead)).map((d) => d.id);
    expect(ids).toHaveLength(10);
    expect(ids).not.toContain(first.id);
  });

  it('forgets every device when the password changes, and links sent before stop', async () => {
    const temp = await invite(app, admin, { name: 'Temp', managerId: admin.id });
    const staff = await invite(app, admin, { name: 'Staff', managerId: temp.id });
    await add(temp);
    await file(staff);
    const token = push.sent[0].message.approve!;
    await temp.agent.post('/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'another-long-passphrase' }).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await devices(temp)).toEqual([]);
    await approve(token).expect(400);
    push.sent.length = 0;
    await file(staff);
    expect(push.sent).toEqual([]);
  });

  it('sends nothing to someone deactivated', async () => {
    const gone = await invite(app, admin, { name: 'Gone', managerId: admin.id });
    const staff = await invite(app, admin, { name: 'Left', managerId: gone.id });
    await add(gone);
    const id = await file(staff);
    push.sent.length = 0;
    await add(staff);
    await prisma.user.update({ where: { id: staff.id }, data: { status: 'DEACTIVATED' } });
    expect(await prisma.pushDevice.count({ where: { userId: staff.id } })).toBe(1);
    await gone.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    expect(push.sent).toEqual([]);
  });

  it('accepts only real push services and well-formed keys', async () => {
    const good = subscription();
    const bad = [
      { endpoint: 'http://fcm.googleapis.com/x' },
      { endpoint: 'https://localhost/x' },
      { endpoint: 'https://169.254.169.254/latest/meta-data' },
      { endpoint: 'https://fcm.googleapis.com.evil.test/x' },
      { endpoint: 'https://evilpush.apple.com.test/x' },
      { endpoint: 'https://fcm.googleapis.com:8443/x' },
      { endpoint: 'https://user@fcm.googleapis.com/x' },
      // The library that sends reads these hosts differently from URL.
      { endpoint: "https://169.254.169.254'.push.apple.com/x" },
      { endpoint: 'https://localhost;.push.apple.com/x' },
      { endpoint: 'https://intranet.corp{.notify.windows.com/x' },
      { endpoint: 'https://intranet.corp`.notify.windows.com/x' },
      { endpoint: 'https://localhost".push.apple.com/x' },
      { endpoint: 'https:\\\\localhost\\.push.apple.com/x' },
      { endpoint: 'https://FCM.googleapis.com/x' },
      { endpoint: ['https://fcm.googleapis.com/x'] },
      { endpoint: null },
      { keys: { ...good.keys, auth: 'c2hvcnQ' } },
      { keys: { ...good.keys, p256dh: randomBytes(65).fill(1).toString('base64url') } },
      { keys: [] },
      { keys: null },
      { extra: 1 },
    ];
    for (const b of bad) await lead.agent.post('/push/devices').send({ ...good, ...b }).expect(400);
    expect(await devices(lead)).toEqual([]);
    for (const url of ['https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) expect([url, isPushEndpoint(url)]).toEqual([url, true]);
    expect([deviceLabel(undefined), deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 Version/18 Safari/604'), deviceLabel('Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537 Edg/140')]).toEqual(['Browser', 'Safari on iPhone', 'Edge on Windows']);
  });

  it('encrypts each message, and forgets a device its push service no longer knows', async () => {
    const { id: userId, tenantId } = await prisma.user.findUniqueOrThrow({ where: { id: lead.id } });
    for (let i = 0; i < 3; i++) await add(lead);
    const real = new PushService(app.get(PrismaService), loadEnv({ ...process.env, PUSH_TRANSPORT: 'web' }));
    const statuses = [201, 410, 500];
    const calls: { url: string; status: number; body: string }[] = [];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const spy = jest.spyOn(require('web-push') as typeof webpush, 'sendNotification').mockImplementation((sub, payload, options) => {
      const details = webpush.generateRequestDetails(sub, payload as string, options);
      const status = statuses[calls.length];
      calls.push({ url: details.endpoint, status, body: details.body.toString('latin1') });
      return status === 201 ? Promise.resolve({ statusCode: 201, body: '', headers: {} }) : Promise.reject(new webpush.WebPushError('no', status, {}, '', details.endpoint));
    });
    try {
      const all = await asTenant(tenantId, () => real.devicesOf(tenantId, userId));
      for (const d of all) real.send(d, { title: 'Secret lunch', body: 'x', url: '/' });
      for (let i = 0; i < 100 && (await devices(lead)).length === 3; i++) await new Promise((r) => setTimeout(r, 20));
    } finally {
      spy.mockRestore();
    }
    expect(calls).toHaveLength(3);
    for (const c of calls) expect(c.body).not.toContain('Secret');
    const left = (await devices(lead)).map((d) => d.endpoint).sort();
    expect(left).toEqual(calls.filter((c) => c.status !== 410).map((c) => c.url).sort());
  });

  it('is off without keys, and refuses half a pair', () => {
    const env = { ...process.env, VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '' };
    expect(loadEnv(env).push).toBeUndefined();
    for (const key of ['', webpush.generateVAPIDKeys().privateKey, `${process.env.VAPID_PRIVATE_KEY}=`]) {
      expect(() => loadEnv({ ...process.env, VAPID_PRIVATE_KEY: key })).toThrow(/must be a pair/);
    }
    expect(() => loadEnv({ ...process.env, VAPID_SUBJECT: 'me' })).toThrow(/VAPID_SUBJECT/);
  });
});
