import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { EscalationService } from '../src/approvals/escalation.service';
import { categoryId, createApp, invite, registerCompany, Session, today } from './helpers';

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000);

describe('Approval reminders and escalation', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let job: EscalationService;
  let admin: Session; // ADMIN + FINANCE
  let head: Session;
  let lead: Session;
  let dev: Session;
  let food: string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    job = app.get(EscalationService);
    admin = await registerCompany(app);
    head = await invite(app, admin, { name: 'Head', managerId: admin.id });
    lead = await invite(app, admin, { name: 'Lead', managerId: head.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());
  afterEach(async () => {
    await prisma.expense.deleteMany({});
    await prisma.notification.deleteMany({});
    await prisma.approvalRule.deleteMany({});
    await admin.agent.patch('/company').send({ approvalSlaHours: 48 }).expect(200);
  });

  /** Lets a whole limit pass, from hour `from`: the reminder, then the move. */
  const limitPasses = async (from = 0) => {
    await job.runOnce(inHours(from + 24.5));
    await prisma.notification.deleteMany({});
    await job.runOnce(inHours(from + 49));
  };
  const submitted = async (s: Session) => {
    const res = await s.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant: 'Cafe', amount: 100, categoryId: food, paymentMode: 'CASH' })
      .expect(201);
    await s.agent.post(`/expenses/${res.body.id}/submit`).expect(200);
    await prisma.notification.deleteMany({});
    return res.body.id as string;
  };
  const claim = async (id: string) =>
    (await admin.agent.get(`/expenses/${id}`).expect(200)).body as {
      status: string;
      approver: { id: string } | null;
      events: { action: string }[];
    };
  const titles = async (s: Session) =>
    ((await s.agent.get('/notifications').expect(200)).body.items as { title: string }[]).map((n) => n.title);
  const rule = (steps: Record<string, unknown>[]) =>
    admin.agent.post('/approval-rules').send({ name: 'Chain', priority: 1, categoryId: food, steps }).expect(201);

  it('reminds once at half the limit, then moves the claim up at the limit', async () => {
    const id = await submitted(dev);
    await job.runOnce(inHours(23));
    expect(await titles(lead)).toEqual([]);

    await job.runOnce(inHours(25));
    await job.runOnce(inHours(26));
    expect(await titles(lead)).toEqual(["Reminder: Dev's expense is waiting for your approval"]);
    expect((await claim(id)).approver?.id).toBe(lead.id);

    await job.runOnce(inHours(49));
    const moved = await claim(id);
    expect(moved).toMatchObject({ status: 'SUBMITTED', approver: { id: head.id } });
    expect(moved.events.at(-1)).toMatchObject({ action: 'ESCALATED', actor: null, comment: 'Moved from Lead to Head: no decision in 48 hours' });
    expect(await titles(head)).toEqual(["Dev's expense moved to you for approval"]);
    expect((await titles(lead))[0]).toBe("Dev's expense moved to Head");
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(404);
    await head.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    expect((await claim(id)).status).toBe('APPROVED');
  });

  it('gives each new approver the full time, and stops at the top without going back', async () => {
    const id = await submitted(dev);
    await limitPasses(); // Lead to Head
    await job.runOnce(inHours(60));
    expect((await claim(id)).approver?.id).toBe(head.id);
    await limitPasses(49); // Head to Admin
    expect((await claim(id)).approver?.id).toBe(admin.id);

    await limitPasses(98); // nobody left
    await job.runOnce(inHours(148));
    expect((await claim(id)).approver?.id).toBe(admin.id);
    expect(await titles(admin)).toEqual(["Overdue: Dev's expense is waiting for your approval"]);
    await job.runOnce(inHours(196)); // chased again a limit later
    expect(await titles(admin)).toHaveLength(2);
  });

  it('never moves a claim to its filer or to someone on another step', async () => {
    // Lead files; Head is the approver, whose manager is Admin, who is already step 2.
    await rule([{ kind: 'REPORTING_MANAGER' }, { kind: 'SPECIFIC_USER', userId: admin.id }]);
    const id = await submitted(lead);
    await limitPasses();
    expect((await claim(id)).approver?.id).toBe(head.id);
    expect(await titles(head)).toEqual(["Overdue: Lead's expense is waiting for your approval"]);
    expect(await titles(admin)).toEqual(["Lead's expense is overdue for approval"]);
  });

  it('never moves a step to the only person who could approve a later finance step', async () => {
    await rule([{ kind: 'REPORTING_MANAGER' }, { kind: 'FINANCE' }]);
    const id = await submitted(lead); // Head, then finance (only Admin)
    await limitPasses();
    expect((await claim(id)).approver?.id).toBe(head.id);
    await head.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
  });

  it('keeps a finance step with finance, and starts its clock when it is reached', async () => {
    await rule([{ kind: 'REPORTING_MANAGER' }, { kind: 'FINANCE' }]);
    const id = await submitted(dev);
    await prisma.expenseApproval.updateMany({ where: { expenseId: id, position: 0 }, data: { pendingSince: inHours(-40) } });
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await prisma.notification.deleteMany({});
    await job.runOnce(inHours(20));
    expect(await titles(admin)).toEqual([]);
    await limitPasses();
    expect(await claim(id)).toMatchObject({ approver: null, awaitingRole: 'FINANCE' });
    expect(await titles(admin)).toEqual(["Overdue: Dev's expense is waiting for your approval"]);
  });

  it('never moves a claim whose approver was not reminded first, even when the limit is lowered', async () => {
    const id = await submitted(dev);
    await job.runOnce(inHours(10));
    await admin.agent.patch('/company').send({ approvalSlaHours: 4 }).expect(200);
    await job.runOnce(inHours(10));
    expect((await claim(id)).approver?.id).toBe(lead.id);
    expect(await titles(lead)).toEqual(["Reminder: Dev's expense is waiting for your approval"]);
    await job.runOnce(inHours(11));
    expect((await claim(id)).approver?.id).toBe(lead.id);
    await job.runOnce(inHours(12.1));
    expect((await claim(id)).approver?.id).toBe(head.id);
  });

  it('keeps the earlier approver out even when they cover for the new one', async () => {
    await head.agent.post('/delegations').send({ delegateId: lead.id, startDate: today(), endDate: today() }).expect(201);
    const id = await submitted(dev);
    await limitPasses();
    expect(await titles(lead)).toEqual(["Dev's expense moved to Head"]);
    const seen = (await lead.agent.get(`/expenses/${id}`).expect(200)).body;
    expect(seen).toMatchObject({ coveredBy: null, permissions: { canDecide: false } });
    expect((await lead.agent.get('/expenses?view=approvals').expect(200)).body.items).toEqual([]);
    const refused = await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(403);
    expect(refused.body.message).toMatch(/moved on from you to Head/);
    await head.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await prisma.delegation.deleteMany({});
  });

  it('never moves a step to the named approver of a step someone approved for them', async () => {
    // Head (approved by Cover for Head), then Lead, whose manager is Head: must skip to Admin.
    const cover = await invite(app, admin, { name: 'Cover', managerId: admin.id });
    await rule([{ kind: 'SPECIFIC_USER', userId: head.id }, { kind: 'SPECIFIC_USER', userId: lead.id }]);
    await head.agent.post('/delegations').send({ delegateId: cover.id, startDate: today(), endDate: today() }).expect(201);
    const id = await submitted(dev);
    await cover.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await limitPasses();
    expect((await claim(id)).approver?.id).toBe(admin.id);
    await prisma.delegation.deleteMany({});
  });

  it('starts the clock for a waiting claim that has no start time', async () => {
    const id = await submitted(dev);
    await prisma.expenseApproval.updateMany({ where: { expenseId: id }, data: { pendingSince: null } });
    await job.runOnce(inHours(100));
    expect((await claim(id)).approver?.id).toBe(lead.id);
    await limitPasses(100);
    expect((await claim(id)).approver?.id).toBe(head.id);
  });

  it('two checks at the same moment act once', async () => {
    const id = await submitted(dev);
    await Promise.all([job.runOnce(inHours(25)), job.runOnce(inHours(25))]);
    expect(await titles(lead)).toHaveLength(1);
    await Promise.all([job.runOnce(inHours(49)), job.runOnce(inHours(49))]);
    const events = (await claim(id)).events.filter((e) => e.action === 'ESCALATED');
    expect(events).toHaveLength(1);
    expect(await titles(head)).toHaveLength(1);
  });

  it('uses each company’s own limit, which only its admins can change', async () => {
    await lead.agent.patch('/company').send({ approvalSlaHours: 4 }).expect(403);
    await admin.agent.patch('/company').send({ approvalSlaHours: 1 }).expect(400);
    expect((await admin.agent.patch('/company').send({ approvalSlaHours: 4 }).expect(200)).body.approvalSlaHours).toBe(4);

    const other = await registerCompany(app, 'Other Co');
    expect((await other.agent.get('/company').expect(200)).body.approvalSlaHours).toBe(48);
    const theirs = await invite(app, other, { name: 'Theirs', managerId: other.id });
    const otherFood = await categoryId(theirs, 'FOOD_TRANSPORT');
    const made = await theirs.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant: 'Cafe', amount: 100, categoryId: otherFood, paymentMode: 'CASH' })
      .expect(201);
    await theirs.agent.post(`/expenses/${made.body.id}/submit`).expect(200);

    const id = await submitted(dev);
    await job.runOnce(inHours(2.5));
    await job.runOnce(inHours(5));
    expect((await claim(id)).approver?.id).toBe(head.id);
    expect((await other.agent.get(`/expenses/${made.body.id}`).expect(200)).body.approver.id).toBe(other.id);
    expect(await titles(other)).toEqual([]);
  });
});
