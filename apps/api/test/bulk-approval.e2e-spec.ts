import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { categoryId, createApp, invite, registerCompany, Session, today } from './helpers';

interface Item {
  id: string;
  submittedAt: string;
}

describe('Bulk approval', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let lead: Session;
  let dev: Session;
  let food: string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());

  const submitted = async (s: Session): Promise<Item> => {
    const res = await s.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant: 'Cafe', amount: 100, categoryId: food, paymentMode: 'CASH' })
      .expect(201);
    const done = await s.agent.post(`/expenses/${res.body.id}/submit`).expect(200);
    return { id: res.body.id, submittedAt: done.body.submittedAt };
  };
  const bulk = (s: Session, items: Item[], comment?: string) => s.agent.post('/expenses/bulk-approve').send({ items, comment });
  const status = async (id: string) => (await admin.agent.get(`/expenses/${id}`).expect(200)).body.status as string;

  it('approves each claim with its own history and notification', async () => {
    const items = [await submitted(dev), await submitted(dev), await submitted(dev)];
    const res = await bulk(lead, items, 'Team day').expect(200);
    expect(res.body).toEqual({ approved: items.map((i) => i.id), failed: [] });
    for (const { id } of items) {
      const claim = (await dev.agent.get(`/expenses/${id}`).expect(200)).body;
      expect(claim.status).toBe('APPROVED');
      expect(claim.events.at(-1)).toMatchObject({ action: 'APPROVED', comment: 'Team day', actor: { id: lead.id } });
    }
    const told = (await dev.agent.get('/notifications').expect(200)).body.items as { link: string; type: string }[];
    expect(told.filter((n) => n.type === 'EXPENSE_APPROVED').map((n) => n.link).sort()).toEqual(items.map((i) => `/expenses/${i.id}`).sort());
  });

  it('approves what it can and says why for the rest', async () => {
    const good = await submitted(dev);
    const own = await submitted(lead);
    const done = await submitted(dev);
    await lead.agent.post(`/expenses/${done.id}/approve`).send({}).expect(200);
    const other = await registerCompany(app, 'Other Co');
    const theirStaff = await invite(app, other, { name: 'Theirs', managerId: other.id });
    const otherFood = await categoryId(theirStaff, 'FOOD_TRANSPORT');
    const draft = await theirStaff.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant: 'X', amount: 10, categoryId: otherFood, paymentMode: 'CASH' })
      .expect(201);
    const foreign = await theirStaff.agent.post(`/expenses/${draft.body.id}/submit`).expect(200);

    const res = await bulk(lead, [own, done, { id: foreign.body.id, submittedAt: foreign.body.submittedAt }, good]).expect(200);
    expect(res.body.approved).toEqual([good.id]);
    expect(res.body.failed).toEqual([
      { id: own.id, reason: 'You cannot approve or reject your own expense' },
      { id: done.id, reason: 'This expense is approved and cannot be changed this way' },
      { id: foreign.body.id, reason: 'Expense not found' },
    ]);
    expect(await status(own.id)).toBe('SUBMITTED');
    expect((await other.agent.get(`/expenses/${foreign.body.id}`).expect(200)).body.status).toBe('SUBMITTED');
  });

  it('does not approve a claim changed and resubmitted since the list was loaded', async () => {
    const seen = await submitted(dev);
    await lead.agent.post(`/expenses/${seen.id}/send-back`).send({ comment: 'Wrong amount' }).expect(200);
    await dev.agent.patch(`/expenses/${seen.id}`).send({ amount: 499 }).expect(200);
    await dev.agent.post(`/expenses/${seen.id}/submit`).expect(200);
    const res = await bulk(lead, [seen]).expect(200);
    expect(res.body.approved).toEqual([]);
    expect(res.body.failed[0].reason).toMatch(/submitted again since you loaded the list/);
    expect(await status(seen.id)).toBe('SUBMITTED');
  });

  it('lands once when sent twice at the same moment', async () => {
    const items = [await submitted(dev), await submitted(dev)];
    const [a, b] = await Promise.all([bulk(lead, items).expect(200), bulk(lead, items).expect(200)]);
    expect([...a.body.approved, ...b.body.approved].sort()).toEqual(items.map((i) => i.id).sort());
    for (const { id } of items) {
      const events = (await dev.agent.get(`/expenses/${id}`).expect(200)).body.events as { action: string }[];
      expect(events.filter((e) => e.action === 'APPROVED')).toHaveLength(1);
    }
  });

  it('stops approving as soon as the approver loses the role, even partway through', async () => {
    await admin.agent.post('/approval-rules').send({ name: 'Finance', priority: 1, steps: [{ kind: 'FINANCE' }] }).expect(201);
    const fin = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'], managerId: admin.id });
    const items: Item[] = [];
    for (let i = 0; i < 25; i++) items.push(await submitted(dev));
    const approvedBy = () => prisma.expenseApproval.count({ where: { decidedById: fin.id } });

    const running = bulk(fin, items).then((r) => r);
    while ((await approvedBy()) < 3) await new Promise((r) => setTimeout(r, 5));
    await admin.agent.patch(`/users/${fin.id}`).send({ roles: ['EMPLOYEE'] }).expect(200);
    const atRemoval = await approvedBy();
    const res = await running;
    expect(atRemoval).toBeLessThan(25);
    expect(await approvedBy()).toBe(atRemoval);
    expect(res.body.approved).toHaveLength(atRemoval);
    expect(res.body.failed).toHaveLength(25 - atRemoval);
    await prisma.approvalRule.deleteMany({});
  }, 90_000);

  it('approves everything when several managers run large batches at once', async () => {
    const teams = [];
    for (const name of ['One', 'Two', 'Three']) {
      const boss = await invite(app, admin, { name: `Boss ${name}`, managerId: admin.id });
      const staff = await invite(app, admin, { name: `Staff ${name}`, managerId: boss.id });
      const items: Item[] = [];
      for (let i = 0; i < 10; i++) items.push(await submitted(staff));
      teams.push({ boss, items });
    }
    const results = await Promise.all(teams.map((t) => bulk(t.boss, t.items).expect(200)));
    for (const r of results) {
      expect(r.body.failed).toEqual([]);
      expect(r.body.approved).toHaveLength(10);
    }
  }, 90_000);

  it('validates the request', async () => {
    const item = await submitted(dev);
    await bulk(lead, []).expect(400);
    await bulk(lead, [item, item]).expect(400);
    await bulk(lead, Array.from({ length: 51 }, (_, i) => ({ ...item, id: item.id.slice(0, -2) + String(10 + i) }))).expect(400);
    await lead.agent.post('/expenses/bulk-approve').send({ items: [{ id: item.id }] }).expect(400);
    await lead.agent.post('/expenses/bulk-approve').send({ items: [null] }).expect(400);
    expect(await status(item.id)).toBe('SUBMITTED');
  });
});
