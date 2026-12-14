import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { APP_ENV, AppEnv } from '../src/config/env';
import { categoryId, createApp, invite, registerCompany, Session, today } from './helpers';
import { sheets } from './workbook';

describe('Projects, people and cost centres', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let dev: Session;
  let other: Session;

  const add = async (path: string, body: object, s = admin) => (await s.agent.post(path).send(body).expect(201)).body as { id: string } & Record<string, unknown>;
  const change = async (path: string, body: object, status = 200, s = admin) => (await s.agent.patch(path).send(body).expect(status)).body as Record<string, unknown>;
  const list = async (path: string, s = admin) => (await s.agent.get(path).expect(200)).body as (Record<string, unknown> & { id: string })[];
  const person = async (id: string) => (await list('/users')).find((p) => p.id === id)!;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    other = await registerCompany(app, 'Other Co');
    dev = await invite(app, admin, { name: 'Dev', roles: ['EMPLOYEE'], managerId: admin.id });
  });
  afterAll(() => app.close());

  it('keeps the first and last day of a project', async () => {
    const p = await add('/projects', { code: 'DATES', name: 'Dates', startsOn: '2026-04-01' });
    expect(p).toMatchObject({ startsOn: '2026-04-01', endsOn: null });
    // Checked against the day that is there already.
    expect((await change(`/projects/${p.id}`, { endsOn: '2026-03-31' }, 400)).message).toMatch(/before its first day/);
    expect(await change(`/projects/${p.id}`, { endsOn: '2026-04-01' })).toMatchObject({ startsOn: '2026-04-01', endsOn: '2026-04-01' });
    expect(await change(`/projects/${p.id}`, { name: 'Days' })).toMatchObject({ name: 'Days', endsOn: '2026-04-01' });
    expect(await change(`/projects/${p.id}`, { startsOn: null })).toMatchObject({ startsOn: null });
    expect((await change(`/projects/${p.id}`, { endsOn: '2026-02-30' }, 400)).message).toEqual(['The last day is not a real date']);
    await admin.agent.post('/projects').send({ code: 'BAD', name: 'Bad', startsOn: '2026-05-02', endsOn: '2026-05-01' }).expect(400);
  });

  it('puts one person on several projects', async () => {
    const [a, b] = [await add('/projects', { code: 'AA', name: 'First' }), await add('/projects', { code: 'BB', name: 'Second' })];
    const foreign = await add('/projects', { code: 'AA', name: 'Theirs' }, other);
    await change(`/users/${dev.id}`, { projectIds: [a.id, b.id] });
    expect((await person(dev.id)).projects).toEqual([{ id: a.id, code: 'AA', name: 'First' }, { id: b.id, code: 'BB', name: 'Second' }]);
    const mine = async (s: Session) => (await list('/projects', s)).filter((p) => p.mine).map((p) => p.code);
    expect([await mine(dev), await mine(admin)]).toEqual([['AA', 'BB'], []]);

    // Only what changed is written, and other changes leave the projects alone.
    const kept = await prisma.projectMember.findFirstOrThrow({ where: { userId: dev.id, projectId: b.id } });
    await change(`/users/${dev.id}`, { projectIds: [b.id] });
    await change(`/users/${dev.id}`, { name: 'Dev' });
    expect(await prisma.projectMember.findMany({ where: { userId: dev.id } })).toEqual([kept]);

    await change(`/users/${dev.id}`, { projectIds: [foreign.id] }, 400);
    await change(`/users/${dev.id}`, { projectIds: null }, 400);
    await change(`/users/${dev.id}`, { projectIds: [] }, 403, dev);
    expect(await mine(dev)).toEqual(['BB']);
    const { user } = await add('/users', { name: 'New', email: 'new.person@example.com', projectIds: [a.id], phone: '98765 43210' });
    expect(await person((user as { id: string }).id)).toMatchObject({ projects: [{ code: 'AA' }], phone: '98765 43210' });
  });

  it('keeps a phone number', async () => {
    for (const phone of ['+91 98765 43210', '(020) 1234-5678']) expect(await change(`/users/${dev.id}`, { phone })).toMatchObject({ phone });
    expect(await change(`/users/${dev.id}`, { phone: '020.1234\u00a0567\u20118' })).toMatchObject({ phone: '020 1234 567-8' });
    for (const phone of ['12345', 'call me', '+91 98765 43210 98765', '98765\u000043210']) await change(`/users/${dev.id}`, { phone }, 400);
    expect(await change(`/users/${dev.id}`, { phone: '' })).toMatchObject({ phone: null });
  });

  it('gives claims the cost centre of the person, or else of the department', async () => {
    const [cc1, cc2] = [await add('/cost-centers', { code: 'cc-100', name: 'Delivery' }), await add('/cost-centers', { code: 'CC-200', name: 'Pre-sales' })];
    const foreign = await add('/cost-centers', { code: 'CC-100', name: 'Theirs' }, other);
    await admin.agent.post('/cost-centers').send({ code: 'CC-100', name: 'Again' }).expect(409);
    await dev.agent.post('/cost-centers').send({ code: 'CC-300', name: 'Mine' }).expect(403);
    const eng = await add('/departments', { code: 'ENG', name: 'Engineering' });
    await change(`/departments/${eng.id}`, { costCenterId: foreign.id }, 400);
    await change(`/users/${dev.id}`, { costCenterId: foreign.id }, 400);
    await change(`/cost-centers/${foreign.id}`, { active: false }, 404);

    const category = await categoryId(admin, 'SOFTWARE');
    const { id } = await add('/expenses', { expenseDate: today(), merchant: 'Figma', amount: 100, categoryId: category, paymentMode: 'UPI', departmentId: eng.id }, dev);
    await prisma.expense.update({ where: { id }, data: { status: 'APPROVED', decidedAt: new Date() } });
    const inRegister = async () => {
      const res = await admin.agent.get('/analytics/claims.xlsx').query({ from: today(), to: today() }).responseType('blob').expect(200);
      return sheets(res.body as Buffer)['Expense register'].map((r) => r['Cost centre']?.slice(2) ?? null);
    };
    expect(await inRegister()).toEqual([null]);
    await change(`/departments/${eng.id}`, { costCenterId: cc1.id });
    expect((await list('/departments')).find((d) => d.id === eng.id)).toMatchObject({ costCenter: { code: 'CC-100', name: 'Delivery' } });
    expect(await inRegister()).toEqual(['CC-100']);
    await change(`/users/${dev.id}`, { costCenterId: cc2.id });
    expect(await inRegister()).toEqual(['CC-200']);
    // Out of use, it stays where it is.
    expect(await change(`/cost-centers/${cc2.id}`, { active: false })).toMatchObject({ active: false });
    expect(await inRegister()).toEqual(['CC-200']);
    await change(`/users/${dev.id}`, { costCenterId: cc2.id });
    expect((await change(`/users/${admin.id}`, { costCenterId: cc2.id }, 400)).message).toMatch(/no longer in use/);
    await change(`/departments/${eng.id}`, { costCenterId: cc2.id }, 400);
    await change(`/users/${dev.id}`, { costCenterId: null });
    expect(await inRegister()).toEqual(['CC-100']);
  });

  it('can close registration, or allow only the first company', async () => {
    const env = app.get<AppEnv>(APP_ENV);
    const open = async () => ((await other.agent.get('/auth/registration').expect(200)).body as { open: boolean }).open;
    const register = (n: number) =>
      other.agent.post('/auth/register-company').send({ companyName: `Late ${n}`, adminName: 'Late', email: `late${n}@example.com`, password: 'a-long-password-1' });
    expect(await open()).toBe(true);
    try {
      for (const closed of ['closed', 'first'] as const) {
        env.registration = closed;
        expect(await open()).toBe(false);
        expect((await register(0).expect(403)).body.message).toMatch(/cannot register/);
      }
      await prisma.$executeRawUnsafe('TRUNCATE "Tenant" CASCADE');
      expect(await open()).toBe(true);
      // Both at once: one gets it.
      expect((await Promise.all([register(1), register(2), register(3)])).map((r) => r.status).sort()).toEqual([201, 403, 403]);
      expect(await prisma.tenant.count()).toBe(1);
    } finally {
      env.registration = 'open';
    }
  });
});
