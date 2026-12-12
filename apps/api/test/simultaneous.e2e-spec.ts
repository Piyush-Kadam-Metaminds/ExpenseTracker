import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { QueueTimeout, serializable } from '../src/common/serializable';
import { ExpensesService } from '../src/expenses/expenses.service';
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

  it('lets the next ones go ahead when one is stuck, and gives up on a turn that never comes', async () => {
    const tenantId = await tenantOf(await registerCompany(app, 'Stuck Co'));
    const started: string[] = [];
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const stub = (label: string, result: Promise<unknown>) =>
      asTenant(tenantId, () =>
        serializable({ $transaction: () => (started.push(label), result) } as unknown as PrismaService, () => Promise.resolve()),
      );
    const stuck: Promise<unknown>[] = [];
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
    try {
      stuck.push(stub('S0', held.then(() => 'late')));
      const next = stub('NEXT', Promise.resolve('next'));
      await jest.advanceTimersByTimeAsync(1_900);
      expect(started).toEqual(['S0']);
      await jest.advanceTimersByTimeAsync(200);
      expect(await next).toBe('next');

      // Two seconds each: these five fill the ten seconds that anyone waits.
      for (let i = 1; i <= 5; i++) stuck.push(stub(`S${i}`, held));
      const refused = [1, 2].map((i) => expect(stub(`NEVER${i}`, Promise.resolve())).rejects.toThrow(QueueTimeout));
      await jest.advanceTimersByTimeAsync(20_000);
      await Promise.all(refused);
    } finally {
      jest.useRealTimers();
    }
    release();
    // One that had started still gives its answer, however long it took.
    expect((await Promise.all(stuck))[0]).toBe('late');
    expect(started).toEqual(['S0', 'NEXT', 'S1', 'S2', 'S3', 'S4', 'S5']);
    await clashing(tenantId, started, 'AFTER');
    expect(started.at(-1)).toBe('AFTER');
  });

  it('refuses a call inside another at once', async () => {
    const tenantId = await tenantOf(admin);
    const nested = asTenant(tenantId, () => serializable(app.get(PrismaService), () => serializable(app.get(PrismaService), () => Promise.resolve())));
    await expect(nested).rejects.toThrow(/inside another/);
  });

  it('a lock on one claim does not stop approvals of others', async () => {
    const [x, y] = teams;
    const ids = [await draft(x.staff), await draft(y.staff)];
    await x.staff.agent.post(`/expenses/${ids[0]}/submit`).expect(200);
    await y.staff.agent.post(`/expenses/${ids[1]}/submit`).expect(200);
    const took: number[] = [];
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Expense" WHERE "id" = ${ids[0]}::uuid FOR UPDATE`;
        const locked = x.lead.agent.post(`/expenses/${ids[0]}/approve`).send({}).then(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 300));
        const from = Date.now();
        await y.lead.agent.post(`/expenses/${ids[1]}/approve`).send({}).expect(200);
        took.push(Date.now() - from);
        void locked;
      },
      { timeout: 15_000 },
    );
    expect(took[0]).toBeLessThan(6_000);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }, 30_000);

  describe('what changed while waiting', () => {
    /** Keeps the company's queue busy while `send` runs, then lets it go. */
    async function whileBusy<T>(tenantId: string, send: () => Promise<T>): Promise<T> {
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      const busy = asTenant(tenantId, () => serializable(app.get(PrismaService), () => held));
      const result = send();
      await pause(600);
      release();
      await busy;
      return result;
    }
    const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const later = async (ms: number, send: () => PromiseLike<{ status: number }>) => {
      await pause(ms);
      return (await send()).status;
    };

    it('two admins cannot deactivate or demote each other', async () => {
      for (const body of [undefined, { roles: ['EMPLOYEE'] }]) {
        const a = await registerCompany(app, 'Duel Co');
        const b = await invite(app, a, { name: 'Second', roles: ['ADMIN'], managerId: a.id });
        const tenantId = await tenantOf(a);
        const remove = (by: Session, id: string) => (body ? by.agent.patch(`/users/${id}`).send(body) : by.agent.post(`/users/${id}/deactivate`));
        const statuses = await whileBusy(tenantId, () => Promise.all([later(0, () => remove(a, b.id)), later(200, () => remove(b, a.id))]));
        expect(statuses.map((s) => s < 300)).toEqual([true, false]);
        expect(await prisma.user.count({ where: { tenantId, status: 'ACTIVE', roles: { has: 'ADMIN' } } })).toBe(1);
      }
    });

    it('waiting claims go to the manager the person has by then', async () => {
      const boss = await registerCompany(app, 'Move Co');
      const [m1, m2] = [await invite(app, boss, { name: 'M1', managerId: boss.id }), await invite(app, boss, { name: 'M2', managerId: boss.id })];
      const lead = await invite(app, boss, { name: 'Lead', managerId: m1.id });
      const staff = await invite(app, boss, { name: 'Staff', managerId: lead.id });
      const cat = await categoryId(boss, 'FOOD_TRANSPORT');
      const id = (await staff.agent.post('/expenses').send({ expenseDate: today(), merchant: 'Cafe', amount: 10, categoryId: cat, paymentMode: 'CASH' }).expect(201)).body.id as string;
      await staff.agent.post(`/expenses/${id}/submit`).expect(200);
      const statuses = await whileBusy(await tenantOf(boss), () =>
        Promise.all([
          later(0, () => boss.agent.patch(`/users/${lead.id}`).send({ managerId: m2.id })),
          later(200, () => boss.agent.post(`/users/${lead.id}/deactivate`)),
        ]),
      );
      expect(statuses.every((s) => s < 300)).toBe(true);
      expect((await prisma.expense.findUniqueOrThrow({ where: { id } })).approverId).toBe(m2.id);
    });
  });

  it('a bulk approval stops when its turn does not come or time runs out, and says which it left', async () => {
    const actor = { id: admin.id, tenantId: await tenantOf(admin), roles: [], name: '', email: '' };
    const service = app.get(ExpensesService);
    const items = ['a', 'b', 'c'].map((id) => ({ id, submittedAt: new Date().toISOString() }));
    const decide = jest.spyOn(service as unknown as { decide: () => Promise<void> }, 'decide');
    const realNow = Date.now.bind(Date);
    const clock = jest.spyOn(Date, 'now');
    try {
      decide.mockRejectedValueOnce(new QueueTimeout());
      const first = await service.bulkApprove(actor, { items });
      expect([first.approved, first.failed.map((f) => f.reason.split(',')[0])]).toEqual([[], [new QueueTimeout().message, 'Not tried', 'Not tried']]);
      expect(decide).toHaveBeenCalledTimes(1);
      decide.mockImplementationOnce(() => {
        clock.mockImplementation(() => realNow() + 19_000);
        return Promise.resolve();
      });
      const second = await service.bulkApprove(actor, { items });
      expect([second.approved, second.failed.map((f) => f.id)]).toEqual([['a'], ['b', 'c']]);
    } finally {
      decide.mockRestore();
      clock.mockRestore();
    }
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
