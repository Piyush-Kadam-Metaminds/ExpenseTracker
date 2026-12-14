import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { EscalationService } from '../src/approvals/escalation.service';
import { ExpensesService } from '../src/expenses/expenses.service';
import { Mail, MailService } from '../src/notifications/mail.service';
import { categoryId, createApp, invite, PASSWORD, registerCompany, Session, today } from './helpers';

const DAY = 86_400_000;

describe('Approving from an email link', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let mail: MailService;
  let admin: Session;
  let lead: Session & { email: string };
  let dev: Session & { email: string };
  let finance: Session & { email: string };
  let food: string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    mail = app.get(MailService);
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    finance = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'], managerId: admin.id });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());

  /** No cookie: the person has not signed in on this device. */
  const call = (path: 'view' | 'approve', token: unknown) => request(app.getHttpServer()).post(`/approval-links/${path}`).send({ token });
  const tokenIn = (m: Mail | undefined) => /\/approve#([\w-]+)/.exec(m?.text ?? '')?.[1];
  const lastTo = (email: string) => mail.sent.filter((m) => m.to === email).at(-1);

  async function file(s: Session, body: Record<string, unknown> = {}): Promise<string> {
    const res = await s.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant: 'Cafe', description: 'Team lunch', amount: 120, categoryId: food, paymentMode: 'CASH', ...body })
      .expect(201);
    await s.agent.post(`/expenses/${res.body.id}/submit`).expect(200);
    return res.body.id as string;
  }
  /** A claim waiting for the lead, with the token from the email they were sent. */
  async function waiting(body?: Record<string, unknown>) {
    const id = await file(dev, body);
    return { id, token: tokenIn(lastTo(lead.email))! };
  }
  const claim = async (id: string) =>
    (await admin.agent.get(`/expenses/${id}`).expect(200)).body as { status: string; approver: { id: string }; events: { action: string; comment: string }[] };

  it('says which spending rules a claim breaks, and leaves signing one off to the app', async () => {
    const rule = { kind: 'CLAIM_LIMIT', active: true, limit: 50 };
    await admin.agent.post('/policy-rules').send({ ...rule, effect: 'WARN' }).expect(201);
    const { token } = await waiting();
    const says = '₹120.00 is over the limit of ₹50.00 for one claim.';
    expect(lastTo(lead.email)!.text).toContain(says);
    expect((await call('view', token).expect(200)).body).toMatchObject({ mustOpen: null, brokenRules: [{ message: says, effect: 'WARN' }] });
    await admin.agent.post('/policy-rules').send({ ...rule, effect: 'EXTRA_APPROVAL' }).expect(201);
    const next = await waiting();
    await call('approve', next.token).expect(200);
    // Finance gets the email without an Approve link.
    expect(lastTo(finance.email)!.text).toContain(says);
    expect(tokenIn(lastTo(finance.email))).toBeUndefined();
    await prisma.policyRule.deleteMany({});
  });

  it('shows the claim, changes nothing until approved, and records how it was approved', async () => {
    const { id, token } = await waiting();
    const mailSent = lastTo(lead.email)!;
    expect(mailSent.html).toContain(`/approve#${token}`);
    expect(mailSent.text).toContain(`/expenses/${id}`);
    expect(mailSent.text).toMatch(/Do not forward/);

    const seen = (await call('view', token).expect(200)).body;
    expect(seen).toEqual({
      approver: 'Lead',
      onBehalfOf: null,
      expense: {
        id,
        filedBy: 'Dev',
        merchant: 'Cafe',
        description: 'Team lunch',
        amount: '120',
        currency: 'INR',
        expenseDate: today(),
        category: expect.any(String),
        department: null,
        project: null,
        receipts: 0,
        missingReceiptReason: null,
        billedNote: null,
      },
      brokenRules: [],
      mustOpen: null,
      overBudget: [],
    });
    // A mail scanner opening the link is only a view.
    await call('view', token).expect(200);
    expect((await claim(id)).status).toBe('SUBMITTED');

    const res = await call('approve', token).expect(200);
    expect(res.headers['set-cookie']).toBeUndefined();
    const after = await claim(id);
    expect(after.status).toBe('APPROVED');
    expect(after.events.at(-1)).toMatchObject({ action: 'APPROVED', actor: { id: lead.id }, comment: 'Approved from an email link' });
    expect(lastTo(dev.email)!.subject).toBe('Your expense was approved');

    for (const path of ['view', 'approve'] as const) expect((await call(path, token).expect(409)).body.message).toMatch(/already approved/);
  });

  it('lands once when pressed twice at the same moment', async () => {
    const { id, token } = await waiting();
    const codes = (await Promise.all([call('approve', token), call('approve', token), call('approve', token)])).map((r) => r.status).sort();
    expect(codes).toEqual([200, 409, 409]);
    expect((await claim(id)).events.filter((e) => e.action === 'APPROVED')).toHaveLength(1);
  });

  it('keeps only a hash of the token, and the token opens nothing else', async () => {
    const { token } = await waiting();
    const rows = JSON.stringify(await prisma.approvalLink.findMany());
    expect(rows).not.toContain(token);
    await request(app.getHttpServer()).get('/expenses').set('Authorization', `Bearer ${token}`).expect(401);
    await request(app.getHttpServer()).get('/expenses').set('Cookie', `et_session=${token}`).expect(401);
  });

  it('refuses unknown, malformed and expired links', async () => {
    const { id, token } = await waiting();
    expect((await call('approve', 'nope').expect(400)).body.message).toMatch(/invalid or has expired/);
    for (const bad of ['', null, 5, ['x'], { $ne: '' }, 'x'.repeat(201)]) await call('approve', bad).expect(400);
    await prisma.approvalLink.updateMany({ where: { expenseId: id }, data: { expiresAt: new Date(Date.now() - 1) } });
    for (const path of ['view', 'approve'] as const) await call(path, token).expect(400);
    expect((await claim(id)).status).toBe('SUBMITTED');
  });

  it('does not approve a claim changed and submitted again since the email', async () => {
    const { id, token } = await waiting();
    await lead.agent.post(`/expenses/${id}/send-back`).send({ comment: 'Wrong amount' }).expect(200);
    await call('view', token).expect(409);
    await dev.agent.patch(`/expenses/${id}`).send({ amount: 450 }).expect(200);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    await call('view', token).expect(409);
    expect((await call('approve', token).expect(409)).body.message).toMatch(/submitted again since you were asked/);
    // The new email's link works.
    const fresh = tokenIn(lastTo(lead.email))!;
    expect((await call('view', fresh).expect(200)).body.expense.amount).toBe('450');
    await call('approve', fresh).expect(200);
  });

  it('gives each step its own link', async () => {
    const rule = await admin.agent
      .post('/approval-rules')
      .send({ name: 'Two steps', priority: 1, minAmount: 300, steps: [{ kind: 'REPORTING_MANAGER' }, { kind: 'FINANCE' }] })
      .expect(201);
    const { id, token } = await waiting({ amount: 400 });
    await call('approve', token).expect(200);
    const second = tokenIn(lastTo(finance.email))!;
    expect((await claim(id)).status).toBe('SUBMITTED');
    expect((await call('approve', token).expect(409)).body.message).toMatch(/already approved/);
    expect((await call('view', second).expect(200)).body.approver).toBe('Fin');
    await call('approve', second).expect(200);
    const after = await claim(id);
    expect(after.status).toBe('APPROVED');
    expect(after.events.at(-1)!.comment).toMatch(/step 2 of 2\nApproved from an email link$/);
    await admin.agent.delete(`/approval-rules/${rule.body.id}`);
  });

  it('refuses someone the claim was moved away from, and works for whoever it moved to', async () => {
    const { id, token } = await waiting();
    const adminMail = (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).email;
    const jobs = app.get(EscalationService);
    const now = Date.now();
    await jobs.runOnce(new Date(now + 1.5 * DAY));
    const reminder = tokenIn(lastTo(lead.email))!;
    expect(reminder).not.toBe(token);
    await call('view', reminder).expect(200);
    await jobs.runOnce(new Date(now + 2.6 * DAY));
    expect((await claim(id)).approver.id).toBe(admin.id);
    for (const t of [token, reminder]) {
      await call('view', t).expect(409);
      expect((await call('approve', t)).status).toBeGreaterThanOrEqual(403);
    }
    await call('approve', tokenIn(lastTo(adminMail))!).expect(200);
    // Links past their date are cleared away.
    const old = (await prisma.approvalLink.findMany({ select: { id: true } })).map((l) => l.id);
    await jobs.runOnce(new Date(now + 10 * DAY));
    expect(await prisma.approvalLink.count({ where: { id: { in: old } } })).toBe(0);
  });

  it('lets a delegate approve only while they are covering', async () => {
    const cover = await invite(app, admin, { name: 'Cover', managerId: admin.id });
    const d = await lead.agent.post('/delegations').send({ delegateId: cover.id, startDate: today(), endDate: today() }).expect(201);
    const first = await waiting();
    const t1 = tokenIn(lastTo(cover.email))!;
    expect((await call('view', t1).expect(200)).body).toMatchObject({ approver: 'Cover', onBehalfOf: 'Lead' });
    await call('approve', t1).expect(200);
    expect((await claim(first.id)).events.at(-1)!.comment).toBe('on behalf of Lead\nApproved from an email link');
    await waiting();
    const t2 = tokenIn(lastTo(cover.email))!;
    await lead.agent.delete(`/delegations/${d.body.id}`);
    await call('view', t2).expect(409);
    expect((await call('approve', t2)).status).toBeGreaterThanOrEqual(403);
  });

  it('stops when the password changes or the person is deactivated', async () => {
    const temp = await invite(app, admin, { name: 'Temp', managerId: admin.id });
    const staff = await invite(app, admin, { name: 'Staff', managerId: temp.id });
    const id = await file(staff);
    const token = tokenIn(lastTo(temp.email))!;
    await call('view', token).expect(200);
    await temp.agent.post('/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'another-long-passphrase' }).expect((r) => expect(r.status).toBeLessThan(300));
    await call('view', token).expect(400);
    await call('approve', token).expect(400);
    await file(staff);
    const later = tokenIn(lastTo(temp.email))!;
    await call('view', later).expect(200);
    await prisma.user.update({ where: { id: temp.id }, data: { status: 'DEACTIVATED' } });
    await call('approve', later).expect(400);
    expect((await claim(id)).status).toBe('SUBMITTED');
  });

  it('warns about a budget, and sends finance to the claim to sign off an overrun', async () => {
    const boss = await invite(app, admin, { name: 'Boss', roles: ['FINANCE'], managerId: admin.id });
    const staff = await invite(app, admin, { name: 'Spender', managerId: boss.id });
    const projectWith = async (code: string, control: string) => {
      const id = (await admin.agent.post('/projects').send({ code, name: code }).expect(201)).body.id as string;
      const b = await finance.agent.post('/budgets').send({ projectId: id, period: 'YEAR', date: today(), allocated: 200, control }).expect(201);
      return { id, budget: b.body.id as string };
    };
    const shrink = (budget: string) => finance.agent.patch(`/budgets/${budget}`).send({ allocated: 100 }).expect(200);

    // Over when the email goes out: the email of someone in finance has no Approve link.
    const tap = await projectWith('TAP', 'EXTRA_APPROVAL');
    const over = await file(staff, { projectId: tap.id, amount: 250 });
    expect(lastTo(boss.email)!.text).toContain(`/expenses/${over}`);
    expect(lastTo(boss.email)!.text).not.toMatch(/Approve works/);
    expect(tokenIn(lastTo(boss.email))).toBeUndefined();

    // Over only since then: the page knows, and approving is refused.
    const id = await file(staff, { projectId: tap.id, amount: 150 });
    const token = tokenIn(lastTo(boss.email))!;
    expect((await call('view', token).expect(200)).body).toMatchObject({ mustOpen: null, overBudget: [] });
    await shrink(tap.budget);
    expect((await call('view', token).expect(200)).body).toMatchObject({
      mustOpen: 'SIGN_OFF',
      overBudget: [{ name: expect.stringContaining('TAP'), control: 'EXTRA_APPROVAL', by: '50' }],
    });
    expect((await call('approve', token).expect(409)).body.message).toMatch(/Open it to approve it/);
    expect((await claim(id)).status).toBe('SUBMITTED');

    // Someone outside finance can approve the same overrun: it then goes to finance.
    const wait = await projectWith('WAIT', 'EXTRA_APPROVAL');
    const mine = await waiting({ projectId: wait.id, amount: 150 });
    await shrink(wait.budget);
    expect((await call('view', mine.token).expect(200)).body).toMatchObject({ mustOpen: null, overBudget: [{ by: '50' }] });
    await call('approve', mine.token).expect(200);
    expect((await claim(mine.id)).status).toBe('SUBMITTED');

    // A budget that allows no overrun stops it for everyone.
    const full = await projectWith('FULL', 'BLOCK');
    const stuck = await waiting({ projectId: full.id, amount: 150 });
    await shrink(full.budget);
    expect((await call('view', stuck.token).expect(200)).body.mustOpen).toBe('BLOCKED');
    expect((await call('approve', stuck.token).expect(409)).body.message).toMatch(/does not allow overspending/);
  });

  it('checks the link again as it writes the decision', async () => {
    const { id, token } = await waiting();
    const service = app.get(ExpensesService);
    const real = service.approveByLink.bind(service);
    // The switch goes off after the link was accepted and before the decision is saved.
    const spy = jest.spyOn(service, 'approveByLink').mockImplementation(async (...args) => {
      await prisma.tenant.updateMany({ data: { emailApprovals: false } });
      return real(...args);
    });
    try {
      expect((await call('approve', token).expect(403)).body.message).toMatch(/no longer works/);
    } finally {
      spy.mockRestore();
      await prisma.tenant.updateMany({ data: { emailApprovals: true } });
    }
    expect((await claim(id)).status).toBe('SUBMITTED');
  });

  it('can be turned off by an admin, which also stops links already sent', async () => {
    const { token } = await waiting();
    await lead.agent.patch('/company').send({ emailApprovals: false }).expect(403);
    for (const bad of [null, 'no', 0]) await admin.agent.patch('/company').send({ emailApprovals: bad }).expect(400);
    const off = await admin.agent.patch('/company').send({ emailApprovals: false }).expect(200);
    expect(off.body).toMatchObject({ emailApprovals: false, approvalSlaHours: 48 });
    await call('view', token).expect(400);
    await call('approve', token).expect(400);
    const id = await file(dev);
    expect(tokenIn(lastTo(lead.email))).toBeUndefined();
    expect(lastTo(lead.email)!.text).toContain(`/expenses/${id}`);
    // On again: new links work, the old ones stay dead.
    await admin.agent.patch('/company').send({ emailApprovals: true }).expect(200);
    await call('view', token).expect(400);
    await call('view', (await waiting()).token).expect(200);
  });
});
