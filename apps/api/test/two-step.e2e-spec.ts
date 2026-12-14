import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import TestAgent from 'supertest/lib/agent';
import { counterAt, matchTotp, totp } from '../src/common/totp';
import { MailService } from '../src/notifications/mail.service';
import { createApp, finishSignIn, invite, PASSWORD, registerCompany, Session, takeCode, uniqueEmail } from './helpers';

type Person = Session & { email: string };

describe('Two-step sign-in', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let mail: MailService;
  let admin: Person;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    mail = app.get(MailService);
    admin = await registerCompany(app);
  });
  afterAll(() => app.close());

  const browser = () => request.agent(app.getHttpServer());
  /** The password step in a new browser. */
  const password = async (email: string, agent = browser()) => ({ agent, body: (await agent.post('/auth/login').send({ email, password: PASSWORD }).expect(200)).body as { step?: string } });
  const code = (agent: TestAgent, value: string, status = 200) => agent.post('/auth/step').send({ code: value }).expect(status);
  const person = (name: string, ...roles: string[]) => invite(app, admin, { name, roles, managerId: admin.id });
  const subjects = (email: string) => mail.sent.filter((m) => m.to === email).map((m) => m.subject);
  const wrong = (right: string) => String((Number(right) + 1) % 1_000_000).padStart(6, '0');
  /** Lets the next app code be used now, instead of waiting 30 seconds for it. */
  const forgetUsed = (p: Person) => prisma.twoStep.update({ where: { userId: p.id }, data: { lastCounter: 0 } });
  const now = (secret: string) => totp(secret, counterAt(new Date()));

  async function setUpApp(p: Person) {
    const { secret, uri } = (await p.agent.post('/me/two-step/app').send({ currentPassword: PASSWORD }).expect(200)).body as { secret: string; uri: string };
    const used = now(secret);
    const { recoveryCodes } = (await p.agent.post('/me/two-step/app/confirm').send({ code: used }).expect(200)).body as { recoveryCodes: string[] };
    return { secret, uri, used, recoveryCodes };
  }

  it('makes the codes of the standard', () => {
    // RFC 6238, appendix B, the last 6 of its 8 digits. The key is "12345678901234567890".
    const key = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const vectors: [number, string][] = [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']];
    for (const [seconds, expected] of vectors) expect([seconds, totp(key, counterAt(new Date(seconds * 1000)))]).toEqual([seconds, expected]);
    const at = new Date(1234567890_000);
    const c = counterAt(at);
    expect([-2, -1, 0, 1, 2].map((d) => matchTotp(key, totp(key, c + d), 0, at))).toEqual([null, c - 1, c, c + 1, null]);
    expect(matchTotp(key, totp(key, c), c, at)).toBeNull();
  });

  it('asks finance and admins for an emailed code, and nobody else', async () => {
    for (const [roles, step] of [[['ADMIN'], 'EMAIL'], [['FINANCE', 'EMPLOYEE'], 'EMAIL'], [['MANAGER'], undefined], [['EMPLOYEE'], undefined], [['AUDITOR'], undefined]] as const) {
      const p = await person('P', ...roles);
      const { agent, body } = await password(p.email);
      expect([roles, body.step]).toEqual([roles, step]);
      await agent.get('/auth/me').expect(step ? 401 : 200);
      if (!step) continue;
      expect((await agent.get('/auth/step').expect(200)).body).toEqual({ step: 'EMAIL', email: p.email });
      await code(agent, takeCode(app, p.email));
      await agent.get('/auth/me').expect(200);
      await agent.get('/auth/step').expect(401);
    }
  });

  it('opens nothing between the two steps', async () => {
    const { agent } = await password(admin.email);
    const res = await agent.post('/auth/login').send({ email: admin.email, password: PASSWORD }).expect(200);
    expect(res.body).toEqual({ userId: admin.id, step: 'EMAIL' });
    const cookies = (res.headers['set-cookie'] as unknown as string[]).filter((c) => !/Expires=Thu, 01 Jan 1970/.test(c));
    expect(cookies).toEqual([expect.stringMatching(/^et_step=.*HttpOnly; SameSite=Strict/)]);
    const token = /et_step=([^;]+)/.exec(cookies[0])![1];
    for (const headers of [{ cookie: `et_session=${token}` }, { authorization: `Bearer ${token}` }]) await request(app.getHttpServer()).get('/auth/me').set(headers).expect(401);
    // Nor does a session stand in for the password.
    const session = await app.get(JwtService).signAsync({ sub: admin.id, tid: 'x' });
    await request(app.getHttpServer()).get('/auth/step').set('cookie', `et_step=${session}`).expect(401);
    takeCode(app, admin.email);
  });

  it('asks for a code after registering and after accepting an invite, so the address is known to work', async () => {
    const agent = browser();
    const email = uniqueEmail('new');
    const res = await agent.post('/auth/register-company').send({ companyName: 'New', adminName: 'Win a prize', email, password: PASSWORD }).expect(201);
    expect(res.body.step).toBe('EMAIL');
    await agent.get('/auth/me').expect(401);
    // It can land with someone who never signed up.
    const sent = mail.sent.filter((m) => m.to === email).at(-1)!;
    expect(sent.text).toMatch(/If you did not ask for this code, you can ignore it/);
    expect(sent.text).not.toContain('Win a prize');
    await finishSignIn(app, agent, email, res.body, ['ADMIN']);
    await agent.get('/auth/me').expect(200);

    const invited = uniqueEmail('second');
    const { inviteUrl } = (await admin.agent.post('/users').send({ name: 'Second', email: invited, roles: ['ADMIN'] }).expect(201)).body as { inviteUrl: string };
    const second = browser();
    const accepted = await second.post('/auth/accept-invite').send({ token: new URL(inviteUrl).searchParams.get('token'), password: PASSWORD }).expect(200);
    await second.get('/auth/me').expect(401);
    await finishSignIn(app, second, invited, accepted.body, ['ADMIN']);
    await second.get('/auth/me').expect(200);
  });

  it('takes each emailed code once, only the newest, and for ten minutes', async () => {
    const p = await person('Fin', 'FINANCE');
    const first = await password(p.email);
    await first.agent.post('/auth/step/resend').expect(400);
    const again = await password(p.email); // within a minute: no second mail, the first code still works
    expect(subjects(p.email).filter((s) => s === 'Your sign-in code')).toHaveLength(1);
    const old = takeCode(app, p.email);
    await prisma.twoStep.update({ where: { userId: p.id }, data: { codeSentAt: new Date(Date.now() - 61_000) } });
    await again.agent.post('/auth/step/resend').expect(204);
    const newest = takeCode(app, p.email);
    if (old !== newest) await code(again.agent, old, 400);
    await code(again.agent, ` ${newest.slice(0, 3)} ${newest.slice(3)} `);
    await code(first.agent, newest, 400);

    const late = await password(p.email);
    const value = takeCode(app, p.email);
    await prisma.twoStep.update({ where: { userId: p.id }, data: { codeExpiresAt: new Date(Date.now() - 1000) } });
    await code(late.agent, value, 400);
  });

  it('blocks after five wrong codes, also in parallel, and warns the person', async () => {
    const p = await person('Fin', 'FINANCE');
    const { agent } = await password(p.email);
    const right = takeCode(app, p.email);
    const tries = await Promise.all(Array.from({ length: 12 }, () => agent.post('/auth/step').send({ code: wrong(right) })));
    expect(tries.map((t) => t.status)).toEqual(Array(12).fill(400));
    expect((await prisma.twoStep.findUniqueOrThrow({ where: { userId: p.id } })).wrongCodes).toBe(5);
    expect((await code(agent, right, 400)).body.message).toMatch(/Too many wrong codes/);
    // Knowing the password neither gives new tries nor sends more mail.
    await browser().post('/auth/login').send({ email: p.email, password: PASSWORD }).expect(400);
    await agent.post('/auth/step/resend').expect(400);
    expect(subjects(p.email).filter((s) => s.startsWith('Someone tried'))).toHaveLength(1);
    expect(subjects(p.email)).not.toContain('Your sign-in code');
    await prisma.twoStep.update({ where: { userId: p.id }, data: { lockedUntil: new Date(Date.now() - 1000), codeSentAt: null } });
    const after = await password(p.email);
    const good = takeCode(app, p.email);
    // The last try counts like the others when it is right, and the lock goes with it.
    for (let i = 0; i < 4; i++) await code(after.agent, wrong(good), 400);
    await code(after.agent, good);
    expect(await prisma.twoStep.findUniqueOrThrow({ where: { userId: p.id } })).toMatchObject({ wrongCodes: 0, lockedUntil: null });
  });

  it('never leaves someone without tries and without an end to the lock', async () => {
    const p = await person('Fin', 'FINANCE');
    const { agent } = await password(p.email);
    const right = takeCode(app, p.email);
    const states = await Promise.all([
      ...Array.from({ length: 5 }, () => code(agent, wrong(right), 400)),
      ...Array.from({ length: 20 }, () => prisma.twoStep.findUniqueOrThrow({ where: { userId: p.id } })),
    ]);
    expect(states.filter((s) => 'wrongCodes' in s && s.wrongCodes >= 5 && !s.lockedUntil)).toEqual([]);
    expect((await prisma.twoStep.findUniqueOrThrow({ where: { userId: p.id } })).lockedUntil).not.toBeNull();
  });

  it('does not let a sign-in with the old password go on after it was changed', async () => {
    const p = await person('Fin', 'FINANCE');
    const { passwordHash } = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    const statuses: number[] = [];
    // The change lands at different moments of the slow password check.
    for (const ms of [20, 60, 100, 140]) {
      const before = await prisma.user.findUniqueOrThrow({ where: { id: p.id } });
      const login = browser().post('/auth/login').send({ email: p.email, password: PASSWORD });
      const [res] = await Promise.all([login.then((r) => r), new Promise((r) => setTimeout(r, ms)).then(() => prisma.user.update({ where: { id: p.id }, data: { passwordHash } }))]);
      statuses.push(res.status);
      await prisma.user.update({ where: { id: p.id }, data: { passwordHash: before.passwordHash } });
    }
    expect(statuses).toContain(401);
  });

  it('ends a session without a second step when the person joins finance', async () => {
    const p = await person('Dev', 'EMPLOYEE');
    await p.agent.get('/auth/me').expect(200);
    await admin.agent.patch(`/users/${p.id}`).send({ roles: ['EMPLOYEE', 'FINANCE'] }).expect(200);
    await p.agent.get('/auth/me').expect(401);
    const { agent } = await password(p.email);
    await code(agent, takeCode(app, p.email));
    await agent.get('/expenses?view=finance').expect(200);
    // A new password keeps what this session has shown.
    await agent.post('/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'another-long-password' }).expect(200);
    await agent.get('/auth/me').expect(200);
  });

  it('works with an authenticator app, where each code counts once', async () => {
    const p = await person('Dev', 'EMPLOYEE');
    const other = await password(p.email);
    await prisma.$executeRaw`SELECT pg_sleep(1.1)`; // sessions are told apart by whole seconds
    await p.agent.post('/me/two-step/app').send({ currentPassword: 'wrong-password-123' }).expect(400);
    const { secret, uri, used, recoveryCodes } = await setUpApp(p);
    expect(uri).toBe(`otpauth://totp/${encodeURIComponent(`IT Expense Tracker:${p.email}`)}?secret=${secret}&issuer=IT%20Expense%20Tracker`);
    expect(new Set(recoveryCodes).size).toBe(10);
    expect(recoveryCodes.every((c) => /^([A-Z2-7]{4}-){3}[A-Z2-7]{4}$/.test(c))).toBe(true);
    expect((await p.agent.get('/me/two-step').expect(200)).body).toEqual({ app: true, asksCode: true, required: false, recoveryCodesLeft: 10 });
    await other.agent.get('/auth/me').expect(401); // signed out, this one stays
    expect(subjects(p.email)).toContain('Your authenticator app is set up');
    const row = await prisma.twoStep.findUniqueOrThrow({ where: { userId: p.id } });
    expect(JSON.stringify(row)).not.toContain(secret);
    expect(JSON.stringify(row)).not.toContain(recoveryCodes[0].replace(/-/g, ''));

    const { agent, body } = await password(p.email);
    expect(body.step).toBe('APP');
    expect(subjects(p.email)).not.toContain('Your sign-in code');
    await agent.post('/auth/step/resend').expect(400);
    // The very code from the setup: a new one would be right if 30 seconds have just begun.
    const again = await code(agent, used, 400);
    expect(again.body.message).toMatch(/used already|not right/);
    await forgetUsed(p);
    const value = now(secret);
    const twice = await Promise.all([password(p.email), password(p.email)]);
    const answers = await Promise.all(twice.map((t) => t.agent.post('/auth/step').send({ code: value })));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 400]);
  });

  it('takes a recovery code once, in place of the app', async () => {
    const p = await person('Fin', 'FINANCE');
    const { recoveryCodes } = await setUpApp(p);
    const twice = await Promise.all([password(p.email), password(p.email)]);
    const answers = await Promise.all(twice.map((t) => t.agent.post('/auth/step').send({ code: recoveryCodes[3].toLowerCase() })));
    expect(answers.map((a) => a.status).sort()).toEqual([200, 400]);
    expect(subjects(p.email)).toContain('A recovery code was used');
    expect((await p.agent.get('/me/two-step').expect(200)).body.recoveryCodesLeft).toBe(9);
    const renewed = (await p.agent.post('/me/two-step/recovery-codes').send({ currentPassword: PASSWORD, code: recoveryCodes[4] }).expect(200)).body.recoveryCodes as string[];
    await code((await password(p.email)).agent, recoveryCodes[5], 400);
    await code((await password(p.email)).agent, renewed[5]);
  });

  it('lets someone who signed in with their last recovery code move to a new phone, for a while', async () => {
    const p = await person('Fin', 'FINANCE');
    const { recoveryCodes } = await setUpApp(p);
    const row = await prisma.twoStep.findUniqueOrThrow({ where: { userId: p.id } });
    const last = recoveryCodes[0];
    await prisma.twoStep.update({ where: { userId: p.id }, data: { recoveryCodes: [row.recoveryCodes[0]] } });
    const { agent } = await password(p.email);
    await code(agent, last);
    expect((await agent.get('/me/two-step').expect(200)).body).toEqual({ app: true, asksCode: false, required: true, recoveryCodesLeft: 0 });
    // Their other session, begun with the app, has proved nothing of the kind.
    await p.agent.post('/me/two-step/app').send({ currentPassword: PASSWORD }).expect(400);
    const { tid } = app.get(JwtService).decode<{ tid: string }>(/et_session=([^;]+)/.exec(agent.jar.getCookie('et_session', { path: '/', domain: '127.0.0.1', secure: false, script: false })!.toString())![1]);
    const late = await app.get(JwtService).signAsync({ sub: p.id, tid, mfa: true, rec: true, iat: Math.floor(Date.now() / 1000) - 16 * 60 });
    await prisma.twoStep.update({ where: { userId: p.id }, data: { changedAt: null } });
    await request(app.getHttpServer()).post('/me/two-step/app').set('authorization', `Bearer ${late}`).send({ currentPassword: PASSWORD }).expect(400);
    const { secret } = (await agent.post('/me/two-step/app').send({ currentPassword: PASSWORD }).expect(200)).body as { secret: string };
    await agent.post('/me/two-step/app/confirm').send({ code: now(secret) }).expect(200);
    expect((await agent.get('/me/two-step').expect(200)).body).toMatchObject({ asksCode: true, recoveryCodesLeft: 10 });
  });

  it('withdraws an offered key after five wrong codes, also in parallel', async () => {
    const p = await person('Dev', 'EMPLOYEE');
    const { secret } = (await p.agent.post('/me/two-step/app').send({ currentPassword: PASSWORD }).expect(200)).body as { secret: string };
    const tries = await Promise.all(Array.from({ length: 20 }, () => p.agent.post('/me/two-step/app/confirm').send({ code: wrong(now(secret)) })));
    expect(tries.filter((t) => /not right/.test(t.body.message)).length).toBe(5);
    expect((await p.agent.post('/me/two-step/app/confirm').send({ code: now(secret) }).expect(400)).body.message).toMatch(/run out/);
    await setUpApp(p); // a new offer has its own tries
  });

  it('turns notifications off on every device when the app is added or removed', async () => {
    const p = await person('Dev', 'EMPLOYEE');
    const { tenantId } = await prisma.user.findUniqueOrThrow({ where: { id: p.id } });
    const device = () => prisma.pushDevice.create({ data: { tenantId, userId: p.id, endpoint: `https://push.example.test/${p.id}`, p256dh: 'x', auth: 'x', label: 'Phone' } });
    await device();
    const { secret } = await setUpApp(p);
    expect(await prisma.pushDevice.count({ where: { userId: p.id } })).toBe(0);
    await device();
    await forgetUsed(p);
    await p.agent.post('/me/two-step/app/remove').send({ currentPassword: PASSWORD, code: now(secret) }).expect(204);
    expect(await prisma.pushDevice.count({ where: { userId: p.id } })).toBe(0);
  });

  it('asks for the password and a code before the app is replaced or removed', async () => {
    const p = await person('Fin', 'FINANCE');
    await p.agent.post('/me/two-step/recovery-codes').send({ currentPassword: PASSWORD }).expect(400); // no app yet
    const first = await setUpApp(p);
    await forgetUsed(p);
    for (const path of ['app', 'app/remove', 'recovery-codes']) {
      expect((await p.agent.post(`/me/two-step/${path}`).send({ currentPassword: PASSWORD }).expect(400)).body.message).toMatch(/Enter a code/);
      await p.agent.post(`/me/two-step/${path}`).send({ currentPassword: 'wrong-password-123', code: now(first.secret) }).expect(400);
    }
    const offer = (await p.agent.post('/me/two-step/app').send({ currentPassword: PASSWORD, code: now(first.secret) }).expect(200)).body as { secret: string };
    // Until the new app has shown a code, the old one stays.
    await p.agent.post('/me/two-step/app/confirm').send({ code: wrong(now(offer.secret)) }).expect(400);
    await forgetUsed(p);
    await code((await password(p.email)).agent, now(first.secret));
    await p.agent.post('/me/two-step/app/confirm').send({ code: now(offer.secret) }).expect(200);
    await p.agent.post('/me/two-step/app/confirm').send({ code: now(offer.secret) }).expect(400);
    await forgetUsed(p);
    await code((await password(p.email)).agent, now(first.secret), 400);

    await p.agent.post('/me/two-step/app/remove').send({ currentPassword: PASSWORD, code: now(offer.secret) }).expect(204);
    await p.agent.get('/auth/me').expect(200);
    const { body } = await password(p.email);
    expect(body.step).toBe('EMAIL'); // finance is never without
  });

  it('forgets an offered key after fifteen minutes', async () => {
    const p = await person('Dev', 'EMPLOYEE');
    const { secret } = (await p.agent.post('/me/two-step/app').send({ currentPassword: PASSWORD }).expect(200)).body as { secret: string };
    await prisma.twoStep.update({ where: { userId: p.id }, data: { newSecretAt: new Date(Date.now() - 16 * 60_000) } });
    await p.agent.post('/me/two-step/app/confirm').send({ code: now(secret) }).expect(400);
    expect((await password(p.email)).body.step).toBeUndefined();
  });

  it('lets an admin reset it for someone else in the company', async () => {
    const p = await person('Dev', 'EMPLOYEE');
    await admin.agent.post(`/users/${p.id}/reset-two-step`).expect(400); // nothing to reset
    const { secret } = await setUpApp(p);
    await prisma.pushDevice.create({ data: { tenantId: (await prisma.user.findUniqueOrThrow({ where: { id: p.id } })).tenantId, userId: p.id, endpoint: `https://push.example.test/${p.id}`, p256dh: 'x', auth: 'x', label: 'Phone' } });
    const other = await registerCompany(app, 'Other');
    await other.agent.post(`/users/${p.id}/reset-two-step`).expect(404);
    await p.agent.post(`/users/${p.id}/reset-two-step`).expect(403);
    await admin.agent.post(`/users/${admin.id}/reset-two-step`).expect(400);
    const flags = (await admin.agent.get('/users').expect(200)).body as Record<string, unknown>[];
    expect(flags.find((u) => u.id === p.id)).toMatchObject({ authenticatorApp: true });
    expect(JSON.stringify(flags)).not.toMatch(/secret|twoStep/i);

    const waiting = await password(p.email);
    await prisma.$executeRaw`SELECT pg_sleep(1.1)`;
    await admin.agent.post(`/users/${p.id}/reset-two-step`).expect(204);
    await p.agent.get('/auth/me').expect(401);
    await code(waiting.agent, now(secret), 401); // the password step has to be done again
    expect(await prisma.pushDevice.count({ where: { userId: p.id } })).toBe(0);
    expect(mail.sent.filter((m) => m.to === p.email).at(-1)!.text).toMatch(/Asha Admin removed the authenticator app/);
    expect((await password(p.email)).body.step).toBeUndefined();
  });

  it('stops at the second step when the person was deactivated or got a new password meanwhile', async () => {
    const p = await person('Fin', 'FINANCE');
    const a = await password(p.email);
    const value = takeCode(app, p.email);
    await prisma.user.update({ where: { id: p.id }, data: { passwordChangedAt: new Date(Date.now() + 2000) } });
    await code(a.agent, value, 401);
    await prisma.user.update({ where: { id: p.id }, data: { passwordChangedAt: null, status: 'DEACTIVATED' } });
    await code(a.agent, value, 401);
  });
});
