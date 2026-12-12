import { INestApplication } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { periodBounds, usageOf } from '../src/budgets/budget-usage';
import { toDateString } from '../src/common/dates';
import { serializable } from '../src/common/serializable';
import { PrismaService } from '../src/prisma/prisma.service';
import { asTenant } from '../src/prisma/tenant-context';
import { categoryId, createApp, invite, registerCompany, Session, today } from './helpers';

interface Claim {
  id: string;
  submittedAt: string;
}

describe('Budgets', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session; // admin and finance
  let boss: Session; // approves the lead's claims, not in finance
  let lead: Session;
  let dev: Session;
  let fin: Session;
  let food: string;
  let software: string;
  let eng: string;
  let ops: string;
  let project: string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    boss = await invite(app, admin, { name: 'Boss', managerId: admin.id });
    lead = await invite(app, admin, { name: 'Lead', managerId: boss.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    fin = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'], managerId: admin.id });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
    software = (await prisma.expenseCategory.findFirstOrThrow({ where: { id: { not: food }, tenant: { users: { some: { id: admin.id } } } } })).id;
    eng = (await admin.agent.post('/departments').send({ name: 'Engineering', code: 'ENG' }).expect(201)).body.id;
    ops = (await admin.agent.post('/departments').send({ name: 'Operations', code: 'OPS' }).expect(201)).body.id;
    project = (await admin.agent.post('/projects').send({ name: 'Web', code: 'WEB' }).expect(201)).body.id;
    for (const s of [lead, dev]) await admin.agent.patch(`/users/${s.id}`).send({ departmentId: eng }).expect(200);
  });
  afterAll(() => app.close());
  afterEach(async () => {
    await prisma.budget.deleteMany({});
    await prisma.expense.deleteMany({});
    await prisma.notification.deleteMany({});
    await prisma.approvalRule.deleteMany({});
  });

  const budget = async (body: Record<string, unknown> = {}) =>
    (await admin.agent.post('/budgets').send({ departmentId: eng, period: 'MONTH', date: today(), allocated: 400, ...body }).expect(201)).body as { id: string };
  const draft = async (s: Session, amount: number, extra: Record<string, unknown> = {}): Promise<string> =>
    (await s.agent.post('/expenses').send({ expenseDate: today(), merchant: 'Cafe', amount, categoryId: food, paymentMode: 'CASH', ...extra }).expect(201)).body.id as string;
  const submitted = async (s: Session, amount: number, extra: Record<string, unknown> = {}): Promise<Claim> => {
    const id = await draft(s, amount, extra);
    const res = await s.agent.post(`/expenses/${id}/submit`).expect(200);
    return { id, submittedAt: res.body.submittedAt };
  };
  const approve = (s: Session, id: string) => s.agent.post(`/expenses/${id}/approve`).send({});
  const approved = async (amount: number, extra: Record<string, unknown> = {}) => {
    const c = await submitted(dev, amount, extra);
    await approve(lead, c.id).expect(200);
    return c;
  };
  const listed = async (s: Session, query = '') => (await s.agent.get(`/budgets${query}`).expect(200)).body as { items: Record<string, unknown>[]; total: number };
  const alerts = async (s: Session) => prisma.notification.findMany({ where: { userId: s.id, type: 'BUDGET_ALERT' }, orderBy: { createdAt: 'asc' } });

  describe('setting budgets', () => {
    it('follows the fiscal year for quarters and years', () => {
      const bounds = (...args: Parameters<typeof periodBounds>) => Object.values(periodBounds(...args)).map(toDateString);
      expect(bounds('MONTH', '2028-02-10', 4)).toEqual(['2028-02-01', '2028-02-29']);
      expect(bounds('QUARTER', '2026-12-31', 4)).toEqual(['2026-10-01', '2026-12-31']);
      expect(bounds('QUARTER', '2027-01-01', 2)).toEqual(['2026-11-01', '2027-01-31']);
      expect(bounds('YEAR', '2027-03-31', 4)).toEqual(['2026-04-01', '2027-03-31']);
      expect(bounds('YEAR', '2027-04-01', 4)).toEqual(['2027-04-01', '2028-03-31']);
      expect(bounds('YEAR', '2026-06-01', 1)).toEqual(['2026-01-01', '2026-12-31']);
    });

    it('lets finance and admins set, change and delete them, and nobody else', async () => {
      const b = (await fin.agent.post('/budgets').send({ departmentId: eng, categoryId: food, period: 'YEAR', date: '2026-12-12', allocated: 1000.5 }).expect(201)).body;
      expect(b).toMatchObject({ name: 'Engineering · Office food and transportation, Apr 2026 – Mar 2027', control: 'WARN', thresholds: [75, 90, 100], remaining: '1000.5' });
      for (const s of [lead, dev]) {
        await s.agent.post('/budgets').send({ period: 'YEAR', date: today(), allocated: 1 }).expect(403);
        await s.agent.patch(`/budgets/${b.id}`).send({ allocated: 1 }).expect(403);
        await s.agent.delete(`/budgets/${b.id}`).expect(403);
      }
      const changed = await fin.agent.patch(`/budgets/${b.id}`).send({ allocated: 2000, control: 'BLOCK', thresholds: [100, 50], ownerId: lead.id }).expect(200);
      expect(changed.body).toMatchObject({ allocated: '2000', control: 'BLOCK', thresholds: [50, 100], owner: { id: lead.id } });
      await fin.agent.delete(`/budgets/${b.id}`).expect(204);
      await fin.agent.delete(`/budgets/${b.id}`).expect(404);
    });

    it('refuses a second budget for the same thing and period, and bad values', async () => {
      await budget({ departmentId: null });
      await admin.agent.post('/budgets').send({ period: 'MONTH', date: today(), allocated: 5 }).expect(409);
      await budget({ departmentId: null, period: 'YEAR' });
      for (const bad of [{ allocated: 0 }, { date: '2026-02-30' }, { thresholds: [] }, { thresholds: [0] }, { control: null }, { thresholds: null }, { thresholds: ['x'] }, { projectId: eng }, { ownerId: eng }]) {
        await admin.agent.post('/budgets').send({ departmentId: ops, period: 'MONTH', date: today(), allocated: 5, ...bad }).expect(400);
      }
    });

    it('keeps companies apart', async () => {
      const b = await budget();
      const other = await registerCompany(app, 'Other Co');
      expect((await listed(other)).items).toEqual([]);
      await other.agent.patch(`/budgets/${b.id}`).send({ allocated: 1 }).expect(404);
      await other.agent.delete(`/budgets/${b.id}`).expect(404);
      await other.agent.post('/budgets').send({ departmentId: eng, period: 'MONTH', date: today(), allocated: 5 }).expect(400);
      await other.agent.post('/budgets').send({ ownerId: lead.id, period: 'MONTH', date: today(), allocated: 5 }).expect(400);
    });

    it('shows each person the budgets they answer for', async () => {
      await budget();
      await budget({ departmentId: ops });
      await budget({ departmentId: null, projectId: project });
      const names = async (s: Session) => (await listed(s)).items.map((b) => (b.name as string).split(',')[0]).sort();
      expect(await names(fin)).toEqual(['Engineering', 'Operations', 'WEB']);
      expect(await names(lead)).toEqual(['Engineering']); // a manager in Engineering
      expect(await names(dev)).toEqual([]);
      const linked = async () => (await dev.agent.get('/auth/me').expect(200)).body.seesBudgets as boolean;
      expect(await linked()).toBe(false);
      await admin.agent.patch(`/projects/${project}`).send({ managerId: dev.id }).expect(200);
      expect(await names(dev)).toEqual(['WEB']);
      expect(await linked()).toBe(true);
      await admin.agent.patch(`/projects/${project}`).send({ managerId: null }).expect(200);
    });
  });

  describe('usage', () => {
    it('counts claims by date, department, project and category, split by status', async () => {
      await budget({ allocated: 10_000 });
      await budget({ departmentId: null, projectId: project, categoryId: food, allocated: 10_000 });
      await budget({ departmentId: ops, allocated: 10_000 });
      await draft(dev, 1);
      await submitted(dev, 10);
      await approved(20);
      const paid = await approved(30, { projectId: project });
      await fin.agent.post(`/expenses/${paid.id}/pay`).send({ paymentReference: 'X' }).expect(200);
      const scheduled = await approved(40, { projectId: project });
      await fin.agent.post(`/expenses/${scheduled.id}/schedule`).send({}).expect(200);
      await approved(50, { projectId: project, categoryId: software });
      await approved(60, { expenseDate: '2025-01-15' });
      const rejected = await submitted(dev, 70);
      await lead.agent.post(`/expenses/${rejected.id}/reject`).send({ comment: 'No' }).expect(200);

      const items = (await listed(fin)).items;
      expect(items[0]).toMatchObject({ awaiting: '10', committed: '110', spent: '30', remaining: '9860' });
      expect(items[1]).toMatchObject({ awaiting: '0', committed: '40', spent: '30', remaining: '9930' });
      expect(items[2]).toMatchObject({ awaiting: '0', committed: '0', spent: '0', remaining: '10000' });
    });

    it('lists ended budgets separately', async () => {
      await budget();
      await budget({ date: '2025-01-15' });
      expect((await listed(fin)).total).toBe(1);
      expect((await listed(fin, '?past=true')).items.map((b) => b.name)).toEqual(['Engineering, Jan 2025']);
    });

    it("still counts a claim whose department was cleared towards its filer's department", async () => {
      await budget({ control: 'BLOCK' });
      const id = await draft(dev, 450);
      await dev.agent.patch(`/expenses/${id}`).send({ departmentId: null }).expect(200);
      await dev.agent.post(`/expenses/${id}/submit`).expect(409);
      await dev.agent.patch(`/expenses/${id}`).send({ amount: 300 }).expect(200);
      expect((await dev.agent.post(`/expenses/${id}/submit`).expect(200)).body.department.id).toBe(eng);
    });
  });

  describe('alerts', () => {
    it('tells the owner and finance once per threshold, the highest one reached', async () => {
      const b = await budget({ ownerId: boss.id });
      await approved(200);
      expect(await alerts(boss)).toHaveLength(0);
      await approved(170); // 92.5%, past 75 and 90 together
      for (const s of [boss, fin, admin]) expect((await alerts(s)).map((n) => n.title)).toEqual([expect.stringMatching(/Engineering, .* budget has reached 90%/)]);
      expect(await alerts(dev)).toHaveLength(0);
      await approved(10);
      expect(await alerts(boss)).toHaveLength(1);
      await approved(20); // exactly 100%
      expect((await alerts(boss)).map((n) => n.title).at(-1)).toMatch(/reached 100%/);

      // More room: 400 of 500 is 80%, so 90 can alert again.
      await admin.agent.patch(`/budgets/${b.id}`).send({ allocated: 500 }).expect(200);
      expect(await alerts(boss)).toHaveLength(2);
      await approved(60);
      expect((await alerts(boss)).map((n) => n.title).at(-1)).toMatch(/reached 90%/);
    });

    it('goes to the department head without an owner, and not to the person who made the edit', async () => {
      await admin.agent.patch(`/departments/${eng}`).send({ headId: boss.id }).expect(200);
      await approved(390);
      await budget();
      expect(await alerts(boss)).toHaveLength(1);
      expect(await alerts(fin)).toHaveLength(1);
      expect(await alerts(admin)).toHaveLength(0);
      await admin.agent.patch(`/departments/${eng}`).send({ headId: null }).expect(200);
    });
  });

  it('copes with an owner who has left', async () => {
    const gone = await invite(app, admin, { name: 'Gone', managerId: admin.id });
    await admin.agent.patch(`/departments/${eng}`).send({ headId: boss.id }).expect(200);
    const b = await budget({ ownerId: gone.id });
    await admin.agent.post(`/users/${gone.id}/deactivate`).expect(200);
    await approved(320);
    expect(await alerts(boss)).toHaveLength(1); // the department head, instead
    await admin.agent.patch(`/budgets/${b.id}`).send({ allocated: 500, ownerId: gone.id }).expect(200);
    await budget({ departmentId: ops });
    await admin.agent.post('/budgets').send({ period: 'MONTH', date: today(), allocated: 5, ownerId: gone.id }).expect(400);
    await admin.agent.patch(`/departments/${eng}`).send({ headId: null }).expect(200);
  });

  it('retries when a usage query loses a clash', async () => {
    const tenantId = (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).tenantId;
    const b = await budget();
    const service = app.get(PrismaService);
    let tries = 0;
    const total = await asTenant(tenantId, () =>
      serializable(service, async (tx) => {
        tries++;
        if (tries === 1) {
          throw new Prisma.PrismaClientKnownRequestError('could not serialize access', { code: 'P2010', clientVersion: '', meta: { code: '40001' } });
        }
        return (await usageOf(tx, tenantId, [b.id])).get(b.id)!.spent.toString();
      }),
    );
    expect([tries, total]).toEqual([2, '0']);
  });

  describe('warn only', () => {
    it('lets the claim through and says so in its history', async () => {
      await budget();
      const c = await submitted(dev, 450);
      const seen = (await lead.agent.get(`/expenses/${c.id}`).expect(200)).body;
      expect(seen.budgets).toEqual([expect.objectContaining({ control: 'WARN', allocated: '400', used: '0', remainingAfter: '-50' })]);
      expect((await dev.agent.get(`/expenses/${c.id}`).expect(200)).body.budgets).toEqual([]);
      const done = (await approve(lead, c.id).expect(200)).body;
      expect(done.status).toBe('APPROVED');
      const comments = done.events.map((e: { comment: string | null }) => e.comment).filter(Boolean);
      expect(comments).toEqual([expect.stringMatching(/Over the "Engineering, .*" budget/), expect.stringMatching(/^Over the "Engineering, .*" budget$/)]);
    });
  });

  describe('hard block', () => {
    it('refuses a claim with no room, without showing the filer any amounts', async () => {
      await budget({ control: 'BLOCK' });
      const id = await draft(dev, 400.01);
      const res = await dev.agent.post(`/expenses/${id}/submit`).expect(409);
      expect(res.body.message).toMatch(/Engineering/);
      expect(res.body.message).not.toMatch(/400/);
      await dev.agent.patch(`/expenses/${id}`).send({ amount: 400 }).expect(200);
      await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    });

    it('checks again at the final approval, even when two happen at once', async () => {
      await budget({ control: 'BLOCK' });
      const team = [];
      for (const name of ['One', 'Two', 'Three', 'Four']) {
        const l = await invite(app, admin, { name: `L ${name}`, managerId: admin.id });
        const s = await invite(app, admin, { name: `S ${name}`, managerId: l.id });
        team.push({ l, c: await submitted(s, 150, { departmentId: eng }) });
      }
      const results = await Promise.all(team.map(({ l, c }) => approve(l, c.id).then((r) => r.status)));
      expect(results.sort()).toEqual([200, 200, 409, 409]);
      expect((await listed(fin)).items[0]).toMatchObject({ committed: '300', awaiting: '300' });
    });
  });

  describe('extra approval', () => {
    const steps = async (id: string) =>
      ((await admin.agent.get(`/expenses/${id}`).expect(200)).body.approvalSteps as { label: string; status: string }[]).map((s) => `${s.label}: ${s.status}`);

    it('adds a finance step when the claim is over at submit', async () => {
      await budget({ control: 'EXTRA_APPROVAL' });
      const c = await submitted(dev, 450);
      expect((await approve(lead, c.id).expect(200)).body.status).toBe('SUBMITTED');
      expect(await steps(c.id)).toEqual(['Reporting manager: APPROVED', 'Finance, over budget: PENDING']);
      await approve(lead, c.id).expect(404); // no longer theirs
      expect((await approve(fin, c.id).expect(200)).body.status).toBe('APPROVED');
    });

    it('adds one at the last approval when the budget filled up after submit', async () => {
      await budget({ control: 'EXTRA_APPROVAL' });
      const first = await submitted(dev, 300);
      const second = await submitted(dev, 300);
      expect((await approve(lead, first.id).expect(200)).body.status).toBe('APPROVED');
      expect((await approve(lead, second.id).expect(200)).body.status).toBe('SUBMITTED');
      expect(await steps(second.id)).toEqual(['Reporting manager: APPROVED', 'Finance, over budget: PENDING']);
      expect((await prisma.expenseEvent.findFirstOrThrow({ where: { expenseId: second.id, action: 'APPROVED' } })).comment).toMatch(/so finance must approve it too$/);
      expect(await prisma.notification.count({ where: { userId: fin.id, link: `/expenses/${second.id}` } })).toBe(1);
      expect((await approve(fin, second.id).expect(200)).body.status).toBe('APPROVED');
    });

    it('does not count a finance approval given while there was still room', async () => {
      await admin.agent.post('/approval-rules').send({ name: 'F', priority: 1, categoryId: software, steps: [{ kind: 'FINANCE' }, { kind: 'REPORTING_MANAGER' }] }).expect(201);
      await budget({ control: 'EXTRA_APPROVAL' });
      const c = await submitted(dev, 300, { categoryId: software });
      await approve(fin, c.id).expect(200);
      await approved(300);
      expect((await approve(lead, c.id).expect(200)).body.status).toBe('SUBMITTED');
      await approve(fin, c.id).expect(403); // a different person in finance
      expect((await approve(admin, c.id).expect(200)).body.status).toBe('APPROVED');
    });

    it("does not count finance's approval of one budget towards another that filled up later", async () => {
      await admin.agent.post('/approval-rules').send({ name: 'F', priority: 1, categoryId: software, steps: [{ kind: 'FINANCE' }, { kind: 'REPORTING_MANAGER' }] }).expect(201);
      await budget({ control: 'EXTRA_APPROVAL' });
      await budget({ departmentId: null, categoryId: software, allocated: 100, control: 'EXTRA_APPROVAL' });
      const c = await submitted(dev, 300, { categoryId: software });
      await approve(fin, c.id).expect(200); // over the category budget only
      await approved(350); // now Engineering has no room either
      expect((await approve(lead, c.id).expect(200)).body.status).toBe('SUBMITTED');
      const added = (await prisma.expenseApproval.findFirstOrThrow({ where: { expenseId: c.id, status: 'PENDING' } })).note;
      expect(added).toMatch(/Engineering/);
      expect(added).not.toMatch(/ and /);
      expect((await approve(admin, c.id).expect(200)).body.status).toBe('APPROVED');
    });

    it('needs no extra step when finance is already on the path and approves it over budget', async () => {
      await admin.agent.post('/approval-rules').send({ name: 'F', priority: 1, categoryId: software, steps: [{ kind: 'FINANCE' }, { kind: 'REPORTING_MANAGER' }] }).expect(201);
      await budget({ control: 'EXTRA_APPROVAL' });
      const c = await submitted(dev, 450, { categoryId: software });
      await approve(fin, c.id).expect(200);
      expect((await approve(lead, c.id).expect(200)).body.status).toBe('APPROVED');
      expect(await steps(c.id)).toHaveLength(2);
    });

    it('is refused in bulk, where the approver does not see the budget', async () => {
      await budget({ control: 'EXTRA_APPROVAL' });
      const c = await submitted(dev, 450);
      await approve(lead, c.id).expect(200);
      const res = await fin.agent.post('/expenses/bulk-approve').send({ items: [c] }).expect(200);
      expect(res.body).toEqual({ approved: [], failed: [{ id: c.id, reason: expect.stringMatching(/over the .* budget\. Open it/) }] });
    });

    it('is refused when nobody in finance could give it', async () => {
      const other = await registerCompany(app, 'Solo Co'); // the admin is the only one in finance
      const chief = await invite(app, other, { name: 'Chief', managerId: other.id });
      await other.agent.post('/budgets').send({ period: 'MONTH', date: today(), allocated: 400, control: 'EXTRA_APPROVAL' }).expect(201);
      const cat = await categoryId(other, 'FOOD_TRANSPORT');
      await other.agent.patch(`/users/${other.id}`).send({ managerId: chief.id }).expect(200);
      const file = async (s: Session) =>
        (await s.agent.post('/expenses').send({ expenseDate: today(), merchant: 'X', amount: 450, categoryId: cat, paymentMode: 'CASH' }).expect(201)).body.id as string;
      const refused = await other.agent.post(`/expenses/${await file(other)}/submit`).expect(409);
      expect(refused.body.message).toMatch(/finance must approve it/);
      // A named approver in finance is enough.
      const id = await file(chief);
      await chief.agent.post(`/expenses/${id}/submit`).expect(200);
      expect((await approve(other, id).expect(200)).body.status).toBe('APPROVED');
    });
  });

  it('bulk approval by several managers at once still works against a shared budget', async () => {
    await budget({ departmentId: null, allocated: 100_000 });
    const teams = [];
    for (const name of ['One', 'Two', 'Three']) {
      const b = await invite(app, admin, { name: `B ${name}`, managerId: admin.id });
      const s = await invite(app, admin, { name: `T ${name}`, managerId: b.id });
      const items: Claim[] = [];
      for (let i = 0; i < 10; i++) items.push(await submitted(s, 10));
      teams.push({ b, items });
    }
    const results = await Promise.all(teams.map((t) => t.b.agent.post('/expenses/bulk-approve').send({ items: t.items }).expect(200)));
    for (const r of results) expect(r.body.failed).toEqual([]);
    expect((await listed(fin)).items[0]).toMatchObject({ committed: '300' });
  }, 90_000);
});
