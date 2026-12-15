import { INestApplication } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { categoryId, createApp, invite, registerCompany, Session, today } from './helpers';

describe('The overview of open work', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let lead: Session;
  let dev: Session;
  let tenantId: string;
  let category: string;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const overview = async (s = admin) => (await s.agent.get('/overview').expect(200)).body as Record<string, any>;
  const claim = (amount: number, data: Partial<Prisma.ExpenseUncheckedCreateInput> = {}) =>
    prisma.expense.create({ data: { tenantId, userId: dev.id, categoryId: category, expenseDate: new Date(today()), merchant: 'Uber', amount, currency: 'INR', paymentMode: 'UPI', ...data } });
  const submit = async (amount: number) => {
    const { id } = await claim(amount);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    return id;
  };

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', roles: ['MANAGER'], managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', roles: ['EMPLOYEE'], managerId: lead.id });
    ({ tenantId } = await prisma.user.findUniqueOrThrow({ where: { id: dev.id } }));
    category = await categoryId(admin, 'TRAVEL');
    const other = await registerCompany(app, 'Other Co');
    const { tenantId: theirs } = await prisma.user.findUniqueOrThrow({ where: { id: other.id } });
    await claim(999, { tenantId: theirs, userId: other.id, categoryId: await categoryId(other, 'TRAVEL'), status: 'APPROVED', decidedAt: new Date(), policyFlags: [{ message: 'Theirs' }] });
  });
  afterAll(() => app.close());

  it('is for those who see the whole company', async () => {
    await dev.agent.get('/overview').expect(403);
    await lead.agent.get('/overview').expect(403);
    const auditor = await invite(app, admin, { name: 'Audit', roles: ['AUDITOR'] });
    expect(await overview(auditor)).toEqual({
      currency: 'INR',
      approvals: { count: 0, total: '0', limitHours: 48, late: 0, oldest: [] },
      payouts: { people: 0, claims: 0, total: '0', oldest: null, corporateCard: 0, batches: { count: 0, total: '0', late: 0, next: [] } },
      budgets: { running: 0, over: 0, near: 0, fullest: [] },
      flagged: { count: 0, newest: [] },
    });
  });

  it('shows what waits for approval, the longest first', async () => {
    await claim(1000); // a draft waits for nobody
    const [first, second] = [await submit(100), await submit(50.5)];
    await prisma.expenseApproval.updateMany({ where: { expenseId: second }, data: { pendingSince: new Date(Date.now() - 49 * 3_600_000) } });
    const { approvals } = await overview();
    expect(approvals).toMatchObject({ count: 2, total: '150.5', late: 1 });
    expect(approvals.oldest).toMatchObject([
      { id: second, merchant: 'Uber', amount: '50.5', user: { name: 'Dev' }, approver: { name: 'Lead' }, late: true },
      { id: first, late: false },
    ]);
  });

  it('shows what is approved and not paid, and the batches', async () => {
    const approved = { status: 'APPROVED', decidedAt: new Date('2026-11-01') } as const;
    const a = await claim(70, approved);
    await claim(30, { ...approved, decidedAt: new Date('2026-11-05') });
    await claim(20, { ...approved, userId: lead.id });
    await claim(500, { ...approved, paymentMode: 'CORPORATE_CARD' });
    expect((await overview()).payouts).toMatchObject({ people: 2, claims: 3, total: '120', oldest: '2026-11-01T00:00:00.000Z', corporateCard: 1, batches: { count: 0 } });

    const batch = (await admin.agent.post('/payment-batches').send({ mode: 'NEFT', payDate: today(), expenseIds: [a.id] }).expect(201)).body as { id: string };
    expect((await overview()).payouts).toMatchObject({ claims: 2, total: '50', batches: { count: 1, total: '70', late: 0, next: [{ id: batch.id, payDate: today(), total: '70', late: false }] } });
    await prisma.paymentBatch.update({ where: { id: batch.id }, data: { payDate: new Date('2026-11-10') } });
    expect((await overview()).payouts.batches).toMatchObject({ late: 1, next: [{ payDate: '2026-11-10', late: true }] });
  });

  it('shows the budgets of today that are overspent or past an alert, the fullest first', async () => {
    const budget = (allocated: number, body: object = {}) => admin.agent.post('/budgets').send({ period: 'MONTH', date: today(), allocated, control: 'WARN', thresholds: [80], ...body }).expect(201);
    // 620 is used this month: 70, 30, 20 and 500.
    await budget(700);
    await budget(600, { categoryId: category });
    await budget(10_000, { period: 'YEAR' });
    const { budgets } = await overview();
    expect(budgets).toMatchObject({ running: 3, over: 1, near: 1, fullest: [{ allocated: '600', remaining: '-20' }, { allocated: '700', remaining: '80' }] });
  });

  it('shows the claims that broke a spending rule until they are paid', async () => {
    const flag = (message: string) => [{ ruleId: 'x', kind: 'CLAIM_LIMIT', effect: 'WARN', message }];
    await claim(10, { status: 'APPROVED', decidedAt: new Date(), submittedAt: new Date('2026-12-01'), policyFlags: flag('Over the limit.') });
    await claim(11, { status: 'SUBMITTED', submittedAt: new Date('2026-12-02'), policyFlags: flag('On a Sunday.') });
    await claim(12, { status: 'PAID', submittedAt: new Date(), policyFlags: flag('Paid.') });
    await claim(13, { status: 'DRAFT', policyFlags: flag('Draft.') });
    const { flagged } = await overview();
    expect(flagged.count).toBe(2);
    expect(flagged.newest).toMatchObject([{ amount: '11', reasons: ['On a Sunday.'] }, { amount: '10', reasons: ['Over the limit.'] }]);
  });
});
