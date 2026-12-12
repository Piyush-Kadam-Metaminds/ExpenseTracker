import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { serializable } from '../src/common/serializable';
import { PrismaService } from '../src/prisma/prisma.service';
import { asTenant } from '../src/prisma/tenant-context';
import { categoryId, createApp, invite, registerCompany, Session, today } from './helpers';

const TEAMS = 12;

describe('People acting at the same moment', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let food: string;
  const teams: { lead: Session; staff: Session }[] = [];

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    food = await categoryId(admin, 'FOOD_TRANSPORT');
    for (let i = 0; i < TEAMS; i++) {
      const lead = await invite(app, admin, { name: `Lead ${i}`, managerId: admin.id });
      teams.push({ lead, staff: await invite(app, admin, { name: `Staff ${i}`, managerId: lead.id }) });
    }
  }, 60_000);
  afterAll(() => app.close());

  const budget = (allocated: number, control = 'WARN') =>
    admin.agent.post('/budgets').send({ categoryId: food, period: 'MONTH', date: today(), allocated, control }).expect(201);
  const draft = async (s: Session) =>
    (await s.agent.post('/expenses').send({ expenseDate: today(), merchant: 'Cafe', amount: 10, categoryId: food, paymentMode: 'CASH' }).expect(201)).body.id as string;

  it('submits and approves for everyone against one budget', async () => {
    await budget(100_000);
    const answers: number[] = [];
    for (let round = 0; round < 5; round++) {
      const ids = await Promise.all(teams.map((t) => draft(t.staff)));
      const sent = await Promise.all(teams.map((t, i) => t.staff.agent.post(`/expenses/${ids[i]}/submit`)));
      const approved = await Promise.all(teams.map((t, i) => t.lead.agent.post(`/expenses/${ids[i]}/approve`).send({})));
      answers.push(...[...sent, ...approved].map((r) => r.status));
    }
    expect(answers.filter((a) => a !== 200)).toEqual([]);
    expect(await prisma.expense.count({ where: { status: 'APPROVED' } })).toBe(5 * TEAMS);
  }, 60_000);

  /** Reads what everyone else writes, like approving against a budget. `started` grows each time one is tried. */
  const clashing = (tenantId: string, started: string[], label: string) =>
    asTenant(tenantId, () =>
      serializable(app.get(PrismaService), async (tx) => {
        started.push(label);
        const before = await tx.department.count({ where: { tenantId } });
        await tx.department.create({ data: { tenantId, name: label, code: label } });
        return before;
      }),
    );
  const tenantOf = async (s: Session) => (await prisma.user.findUniqueOrThrow({ where: { id: s.id } })).tenantId;

  it('takes one at a time in a company, so nothing has to be tried again', async () => {
    const tenantId = await tenantOf(await registerCompany(app, 'Queue Co'));
    const started: string[] = [];
    const labels = Array.from({ length: 30 }, (_, i) => `Q${i}`);
    const seen = await Promise.allSettled(labels.map((l) => clashing(tenantId, started, l)));
    expect(seen.map((r) => (r.status === 'fulfilled' ? 'ok' : String(r.reason)))).toEqual(labels.map(() => 'ok'));
    expect(started).toEqual(labels);
  }, 30_000);

  it('does not hold up other companies, and a failure does not stop the queue', async () => {
    const one = await tenantOf(await registerCompany(app, 'Slow Co'));
    const two = await tenantOf(await registerCompany(app, 'Quick Co'));
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const slow = asTenant(one, () =>
      serializable(app.get(PrismaService), async () => {
        await held;
        throw new Error('slow one failed');
      }),
    ).catch((e: Error) => e.message);
    const started: string[] = [];
    const behind = clashing(one, started, 'BEHIND');
    await clashing(two, started, 'OTHER');
    expect(started).toEqual(['OTHER']);
    release();
    expect(await slow).toBe('slow one failed');
    expect(await behind).toBe(0);
  });

  it('gives up waiting after a while, and then never runs', async () => {
    const tenantId = await tenantOf(await registerCompany(app, 'Stuck Co'));
    const started: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const stuck = { $transaction: () => held.then(() => 'late') } as unknown as PrismaService;
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    let late: Promise<unknown>;
    try {
      late = asTenant(tenantId, () => serializable(stuck, () => Promise.resolve()));
      const refused = expect(clashing(tenantId, started, 'TOO_LATE')).rejects.toThrow(/Please try again/);
      await jest.advanceTimersByTimeAsync(10_001);
      await refused;
    } finally {
      jest.useRealTimers();
    }
    release();
    // The one that had started still gives its answer.
    expect(await late).toBe('late');
    await clashing(tenantId, started, 'NEXT');
    expect(started).toEqual(['NEXT']);
  });

  it('still works when two API instances serve one company', async () => {
    const tenantId = await tenantOf(await registerCompany(app, 'Two Servers Co'));
    // A second copy of the module has its own queue, as a second process would. The rest is shared.
    let other!: typeof serializable;
    const shared = { prisma: jest.requireActual<object>('@prisma/client'), context: jest.requireActual<object>('../src/prisma/tenant-context') };
    jest.isolateModules(() => {
      jest.doMock('@prisma/client', () => shared.prisma);
      jest.doMock('../src/prisma/tenant-context', () => shared.context);
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      other = (require('../src/common/serializable') as { serializable: typeof serializable }).serializable;
    });
    jest.dontMock('@prisma/client').dontMock('../src/prisma/tenant-context');
    expect(other).not.toBe(serializable);
    let tries = 0;
    const add = (run: typeof serializable, label: string) =>
      asTenant(tenantId, () =>
        run(app.get(PrismaService), async (tx) => {
          tries++;
          await tx.department.count({ where: { tenantId } });
          await tx.department.create({ data: { tenantId, name: label, code: label } });
        }),
      );
    await Promise.all(Array.from({ length: 20 }, (_, i) => [add(serializable, `A${i}`), add(other, `B${i}`)]).flat());
    expect(await prisma.department.count({ where: { tenantId, code: { in: Array.from({ length: 20 }, (_, i) => [`A${i}`, `B${i}`]).flat() } } })).toBe(40);
    // They did clash, so this tests trying again.
    expect(tries).toBeGreaterThan(40);
  }, 30_000);
});
