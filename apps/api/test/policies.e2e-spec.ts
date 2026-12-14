import { INestApplication } from '@nestjs/common';
import { PrismaClient, Role } from '@prisma/client';
import request from 'supertest';
import { createApp, finishSignIn, invite, PASSWORD, registerCompany, Session, today, uniqueEmail } from './helpers';

interface Rule { id: string; kind: string; effect: string; active: boolean; limit: string | null; fieldKey: string | null; merchants: string[]; updatedAt: string; category: { name: string } | null }
interface Category { id: string; code: string; name: string; fields: { key: string; label: string }[]; subcategories: { id: string; name: string }[] }
interface Claim { status: string; submittedAt: string; awaitingRole: string | null; breaches: Breach[]; events: { comment: string }[]; approvalSteps: { label: string; note: string; status: string }[] }
interface Breach { ruleId: string; kind: string; effect: string; message: string }

describe('Spending rules', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let lead: Session;
  let dev: Session;
  let fin: Session;
  let categories: Category[];
  let project: string;

  const cat = (code: string) => categories.find((c) => c.code === code)!;
  const message = (r: { body: { message: string | string[] } }) => [r.body.message].flat().join(' ');
  const add = async (body: object, status = 201, s = admin) => (await s.agent.post('/policy-rules').send({ effect: 'WARN', active: true, ...body }).expect(status)).body as Rule & { message: string | string[] };
  const list = async (s: Session = admin) => (await s.agent.get('/policy-rules').expect(200)).body as Rule[];
  const draft = (code: string, body: object = {}) => ({ expenseDate: '2026-11-11', merchant: 'Cafe', amount: 100, paymentMode: 'CASH', categoryId: cat(code).id, ...body });
  const check = async (code: string, body: object = {}, s = dev) => {
    const claim = { ...draft(code, body), paymentMode: undefined };
    return ((await s.agent.post('/expenses/check').send(claim).expect(200)).body as { breaches: Breach[] }).breaches.map((b) => b.message);
  };
  const file = async (code: string, body: object = {}, s = dev) => (await s.agent.post('/expenses').send(draft(code, body)).expect(201)).body as { id: string; breaches: Breach[] };
  const submit = async (id: string, status = 200, s = dev) => (await s.agent.post(`/expenses/${id}/submit`).expect(status)).body as { message: string };
  const get = async (id: string, s = dev) => (await s.agent.get(`/expenses/${id}`).expect(200)).body as Claim;
  const approve = (id: string, s: Session, status = 200) => s.agent.post(`/expenses/${id}/approve`).send({}).expect(status);

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', roles: ['MANAGER', 'EMPLOYEE'], managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', roles: ['EMPLOYEE'], managerId: lead.id });
    fin = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'], managerId: admin.id });
    categories = (await admin.agent.get('/categories').expect(200)).body as Category[];
    project = ((await admin.agent.post('/projects').send({ name: 'Web', code: 'WEB' }).expect(201)).body as { id: string }).id;
  });
  afterAll(() => app.close());
  afterEach(async () => {
    await prisma.expense.deleteMany({});
    await prisma.policyRule.deleteMany({});
    await prisma.approvalRule.deleteMany({});
    await prisma.notification.deleteMany({});
  });

  it('start as warnings, with amounts only for companies that work in rupees', async () => {
    const rules = async (s: Session) => (await list(s)).map((r) => `${r.category?.name}: ${r.kind} ${r.effect} ${r.limit ?? ''}`.trim()).sort();
    const rupees = await registerCompany(app, 'Rupees');
    expect(await rules(rupees)).toEqual([
      'Cloud services (AWS, Azure, GCP): PROJECT_REQUIRED WARN',
      'Development tools and licenses: CLAIM_LIMIT WARN 50000',
      'Internet and mobile bills: MONTH_LIMIT WARN 1500',
      'Internet and mobile bills: ONCE_A_MONTH WARN',
      'Laptop and hardware purchases: CLAIM_LIMIT WARN 25000',
      'Project-related expenses: PROJECT_REQUIRED WARN',
    ]);
    const agent = request.agent(app.getHttpServer());
    const email = uniqueEmail('dollars');
    const res = await agent.post('/auth/register-company').send({ companyName: 'Dollars', adminName: 'Ann', email, password: PASSWORD, baseCurrency: 'USD' }).expect(201);
    await finishSignIn(app, agent, email, res.body as { step?: string }, ['ADMIN']);
    expect(await rules({ agent, id: '' })).toEqual([
      'Cloud services (AWS, Azure, GCP): PROJECT_REQUIRED WARN',
      'Internet and mobile bills: ONCE_A_MONTH WARN',
      'Project-related expenses: PROJECT_REQUIRED WARN',
    ]);
  });

  it('cannot be avoided by leaving the sub-category out', async () => {
    const travel = cat('TRAVEL');
    const [hotel, trains] = ['Hotel', 'Trains'].map((name) => travel.subcategories.find((s) => s.name === name)!.id);
    await add({ kind: 'CLAIM_LIMIT', limit: 50, effect: 'BLOCK', categoryId: travel.id, subcategoryId: hotel });
    await add({ kind: 'WEEKEND', categoryId: travel.id, subcategoryId: trains });
    const says = 'Choose a sub-category, because some have their own rules (Business travel).';
    expect(await check('TRAVEL')).toEqual([says]);
    const { id } = await file('TRAVEL');
    expect(message({ body: await submit(id, 400) })).toContain(says);
    expect(await check('TRAVEL', { subcategoryId: trains })).toEqual([]);
    expect(await check('TRAVEL', { subcategoryId: hotel })).toHaveLength(1);
    expect(await check('FOOD_TRANSPORT')).toEqual([]);
    // Nobody can choose one that is out of use, and a rule for another grade is not about this person.
    await prisma.policyRule.updateMany({ data: { grade: 'L9' } });
    expect(await check('TRAVEL')).toEqual([]);
    await prisma.policyRule.updateMany({ data: { grade: null } });
    await prisma.expenseSubcategory.updateMany({ where: { id: { in: [hotel, trains] } }, data: { active: false } });
    expect(await check('TRAVEL')).toEqual([]);
    await prisma.expenseSubcategory.updateMany({ where: { id: { in: [hotel, trains] } }, data: { active: true } });
  });

  it('are set by admins, read by auditors, and stay within the company', async () => {
    const audit = await invite(app, admin, { name: 'Audit', roles: ['AUDITOR'] });
    const rule = await add({ kind: 'CLAIM_LIMIT', limit: 100, advice: '  Ask first.  ' });
    expect((await list(audit)).map((r) => r.id)).toEqual([rule.id]);
    for (const s of [dev, lead, fin]) await s.agent.get('/policy-rules').expect(403);
    await add({ kind: 'WEEKEND' }, 403, audit);
    await audit.agent.delete(`/policy-rules/${rule.id}`).expect(403);
    const other = await registerCompany(app, 'Other');
    const body = { kind: 'CLAIM_LIMIT', effect: 'BLOCK', active: true, limit: 5 };
    await other.agent.put(`/policy-rules/${rule.id}`).send(body).expect(404);
    await other.agent.delete(`/policy-rules/${rule.id}`).expect(404);
    await other.agent.post('/expenses/check').send({ expenseDate: today(), amount: 1, categoryId: cat('TRAVEL').id }).expect(400);
    await add({ kind: 'CLAIM_LIMIT', limit: 1, categoryId: cat('TRAVEL').id }, 400, other);

    const changed = (await admin.agent.put(`/policy-rules/${rule.id}`).send({ ...body, updatedAt: rule.updatedAt }).expect(200)).body as Rule;
    expect(changed).toMatchObject({ effect: 'BLOCK', limit: '5', advice: null });
    // A page opened before that change.
    expect(message(await admin.agent.put(`/policy-rules/${rule.id}`).send({ ...body, limit: 9, updatedAt: rule.updatedAt }).expect(409))).toMatch(/Someone else/);
    await admin.agent.delete(`/policy-rules/${rule.id}`).expect(204);
    expect(await list()).toEqual([]);
  });

  it('refuse settings that make no sense', async () => {
    const bad = async (body: object, says: RegExp) => expect([(await add(body, 400)).message].flat().join(' ')).toMatch(says);
    const [food, software] = [cat('FOOD_TRANSPORT'), cat('SOFTWARE')];
    await bad({ kind: 'MONTH_LIMIT' }, /Enter the limit/);
    await bad({ kind: 'CLAIM_LIMIT', limit: -1 }, /limit/);
    await bad({ kind: 'TOO_OLD' }, /number of days/);
    await bad({ kind: 'APPROVED_MERCHANTS', merchants: [] }, /at least one/);
    await bad({ kind: 'APPROVED_MERCHANTS', merchants: ['--'] }, /letter or number/);
    await bad({ kind: 'ONCE_A_MONTH' }, /Choose a category/);
    await bad({ kind: 'UNIT_LIMIT', limit: 5 }, /divide the amount/);
    await bad({ kind: 'UNIT_LIMIT', limit: 5, categoryId: food.id, fieldKey: 'attendees' }, /number field/);
    await bad({ kind: 'ONCE_A_MONTH', categoryId: software.id, fieldKey: 'seats' }, /text field/);
    await bad({ kind: 'WEEKEND', categoryId: food.id, subcategoryId: software.subcategories[0].id }, /sub-category of this category/);
    await bad({ kind: 'WEEKEND', advice: 'a\u0000b' }, /one line/);
    // What the kind does not use is not kept.
    expect(await add({ kind: 'WEEKEND', limit: 5, days: 3, merchants: ['x'] })).toMatchObject({ limit: null, days: null, merchants: [] });
  });

  it('warn about what is wrong with a claim while it is filled in', async () => {
    const [food, net, software] = [cat('FOOD_TRANSPORT'), cat('INTERNET_MOBILE'), cat('SOFTWARE')];
    const meals = food.subcategories.find((s) => s.name === 'Team meals')!;
    await add({ kind: 'CLAIM_LIMIT', limit: 1000 });
    await add({ kind: 'UNIT_LIMIT', limit: 300, categoryId: food.id, subcategoryId: meals.id, fieldKey: 'people' });
    await add({ kind: 'WEEKEND', categoryId: food.id, advice: 'Say why in the description.' });
    await add({ kind: 'APPROVED_MERCHANTS', categoryId: software.id, merchants: ['Slack', 'slack', 'JetBrains s.r.o.'] });
    await add({ kind: 'PROJECT_REQUIRED', categoryId: cat('CLOUD').id });
    await add({ kind: 'CLAIM_LIMIT', limit: 1, active: false });

    expect(await check('TRAVEL', { amount: 1000 })).toEqual([]);
    expect(await check('TRAVEL', { amount: 1000.01 })).toEqual(['₹1,000.01 is over the limit of ₹1,000.00 for one claim.']);
    // Only for the sub-category it is about.
    expect(await check('FOOD_TRANSPORT', { amount: 900, subcategoryId: food.subcategories.find((s) => s.name === 'Cab')!.id })).toEqual([]);
    const meal = (people?: unknown) => check('FOOD_TRANSPORT', { amount: 900, subcategoryId: meals.id, details: { people } });
    expect(await meal()).toEqual(['"Number of people" is empty. The limit is ₹300.00 for each (Team meals).']);
    expect(await meal('many')).toHaveLength(1);
    expect(await meal(2)).toEqual(['Number of people: 2, so ₹450.00 each. The limit is ₹300.00 (Team meals).']);
    expect(await meal(3)).toEqual([]);
    expect(await check('FOOD_TRANSPORT', { amount: 900.01, subcategoryId: meals.id, details: { people: 3 } })).toEqual(['Number of people: 3, so ₹300.01 each. The limit is ₹300.00 (Team meals).']);
    expect(await check('FOOD_TRANSPORT', { expenseDate: '2026-11-14', subcategoryId: food.subcategories.find((s) => s.name === 'Cab')!.id })).toEqual(['The expense is dated on a Saturday (Office food and transportation). Say why in the description.']);
    expect(await check('SOFTWARE', { merchant: 'SLACK Technologies, Inc.' })).toEqual([]);
    expect(await check('SOFTWARE', { merchant: 'JetBrains, s r o' })).toEqual([]);
    expect(await check('SOFTWARE', { merchant: 'Slackware' })).toEqual(['Slackware is not on the approved list (Software subscriptions).']);
    expect(await check('SOFTWARE', { merchant: '' })).toEqual([]);
    expect(await check('SOFTWARE', { merchant: '--' })).toEqual(['-- is not on the approved list (Software subscriptions).']);
    expect(await check('CLOUD')).toEqual(['A project is needed (Cloud services (AWS, Azure, GCP)).']);
    expect(await check('CLOUD', { projectId: project })).toEqual([]);
    // Half-typed answers are ignored, not refused.
    expect(await check('INTERNET_MOBILE', { details: { billingMonth: '2026-1', nonsense: { a: 1 } } })).toEqual([]);
    expect(net.fields.map((f) => f.key)).toContain('connection');
    await dev.agent.post('/expenses/check').send({ expenseDate: '2026-02-30', amount: 1, categoryId: food.id }).expect(400);
  });

  it('know how old an expense is and which grade a rule is for', async () => {
    await add({ kind: 'TOO_OLD', days: 30 });
    const daysAgo = (n: number) => new Date(new Date(`${today()}T00:00:00Z`).getTime() - n * 86_400_000).toISOString().slice(0, 10);
    expect(await check('TRAVEL', { expenseDate: daysAgo(30) })).toEqual([]);
    expect(await check('TRAVEL', { expenseDate: daysAgo(31) })).toEqual(['The expense is 31 days old. The limit is 30 days.']);
    await prisma.policyRule.deleteMany({});
    await add({ kind: 'CLAIM_LIMIT', limit: 10, grade: 'L1' });
    expect(await check('TRAVEL')).toEqual([]);
    const grade = async (value: string) => ((await admin.agent.patch(`/users/${dev.id}`).send({ grade: value }).expect(200)).body as { grade: string | null }).grade;
    expect(await grade('L1')).toBe('L1');
    expect(await check('TRAVEL')).toHaveLength(1);
    expect(await grade('')).toBeNull();
  });

  it('add up a month of filed claims, and find the same connection claimed twice', async () => {
    const net = cat('INTERNET_MOBILE');
    await add({ kind: 'MONTH_LIMIT', limit: 1500, categoryId: net.id });
    await add({ kind: 'ONCE_A_MONTH', categoryId: net.id, fieldKey: 'connection' });
    // So that no receipt is needed.
    await admin.agent.patch(`/categories/${net.id}`).send({ receiptRequiredAbove: 5000 }).expect(200);
    const bill = (connection: string, billingMonth = '2026-10', amount = 800) => ({ amount, details: { connection, billingMonth } });
    const first = await file('INTERNET_MOBILE', bill('98765-43210'));
    // A draft does not count.
    expect(await check('INTERNET_MOBILE', bill('98765 43210'))).toEqual([]);
    await submit(first.id);
    const both = ['With this claim, November 2026 comes to ₹1,600.00. The limit is ₹1,500.00 a month (Internet and mobile bills).', 'There is already a claim for October 2026 with the same “Connection or phone number”. The limit is one a month (Internet and mobile bills).'];
    expect(await check('INTERNET_MOBILE', bill('98765 43210'))).toEqual(both);
    expect(await check('INTERNET_MOBILE', { ...bill('98765 43210'), id: first.id })).toEqual([]);
    expect(await check('INTERNET_MOBILE', bill('98765 43210', '2026-09', 700))).toEqual([]);
    expect(await check('INTERNET_MOBILE', bill('11111', '2026-10', 700))).toEqual([]);
    // Found for a colleague too, without saying whose it is.
    expect(await check('INTERNET_MOBILE', bill('9876543210'), lead)).toEqual([both[1]]);
    // However late it is claimed.
    expect(await check('INTERNET_MOBILE', { ...bill('9876543210'), expenseDate: '2027-10-01' }, lead)).toEqual([both[1]]);
    expect(await check('INTERNET_MOBILE', { amount: 1, expenseDate: '9999-12-31', details: { connection: '2' } })).toEqual([]);
    expect(await check('INTERNET_MOBILE', { amount: 5 })).toEqual(['"Connection or phone number" is empty. Each can be claimed once a month (Internet and mobile bills).']);
    // One that was sent back no longer counts.
    await lead.agent.post(`/expenses/${first.id}/send-back`).send({ comment: 'Wrong bill' }).expect(200);
    expect(await check('INTERNET_MOBILE', bill('98765 43210'))).toEqual([]);
  });

  it('allow one claim a month for each person where no field is chosen', async () => {
    await add({ kind: 'ONCE_A_MONTH', categoryId: cat('FOOD_TRANSPORT').id });
    await submit((await file('FOOD_TRANSPORT')).id);
    expect(await check('FOOD_TRANSPORT', { expenseDate: '2026-11-30' })).toEqual(['There is already a claim for November 2026. The limit is one a month (Office food and transportation).']);
    expect(await check('FOOD_TRANSPORT', { expenseDate: '2026-12-01' })).toEqual([]);
    expect(await check('FOOD_TRANSPORT', {}, lead)).toEqual([]);
  });

  it('that only warn let a claim through, and tell the approver', async () => {
    await add({ kind: 'CLAIM_LIMIT', limit: 50 });
    const claim = await file('FOOD_TRANSPORT');
    const says = '₹100.00 is over the limit of ₹50.00 for one claim.';
    expect(claim.breaches).toMatchObject([{ effect: 'WARN', message: says }]);
    await submit(claim.id);
    // What was found then stays, whatever happens to the rule.
    await prisma.policyRule.deleteMany({});
    const seen = await get(claim.id, lead);
    expect(seen.breaches).toMatchObject([{ effect: 'WARN', message: says }]);
    expect(seen).not.toHaveProperty('policyFlags');
    expect(seen.events.at(-1)!.comment).toBe(`Breaks a spending rule: ${says}`);
    expect((await lead.agent.get('/expenses?view=approvals').expect(200)).body.items).toMatchObject([{ id: claim.id, brokenRules: 1 }]);
    const told = await prisma.notification.findFirstOrThrow({ where: { userId: lead.id } });
    expect(told.body).toMatch(/Breaks a spending rule:\n₹100\.00 is over/);
    await approve(claim.id, lead);
    expect((await get(claim.id)).status).toBe('APPROVED');
    const { outsideRules, count } = (await fin.agent.get('/analytics/spend?from=2026-11-01&to=2026-11-30').expect(200)).body as { outsideRules: number; count: number };
    expect([outsideRules, count]).toEqual([1, 1]);
    expect((await fin.agent.get('/analytics/claims.csv?from=2026-11-01&to=2026-11-30').expect(200)).text).toContain(says);
    expect((await dev.agent.get('/analytics/claims.csv?from=2026-11-01&to=2026-11-30').expect(200)).text).not.toContain('over the limit');
  });

  it('that block stop a claim until it is put right', async () => {
    await add({ kind: 'CLAIM_LIMIT', limit: 50, effect: 'BLOCK', advice: 'Ask your lead.' });
    await add({ kind: 'CLAIM_LIMIT', limit: 60 });
    const claim = await file('FOOD_TRANSPORT');
    expect(claim.breaches.map((b) => b.effect)).toEqual(['BLOCK', 'WARN']);
    expect(message({ body: await submit(claim.id, 400) })).toBe('This claim breaks a spending rule, so it cannot be submitted. ₹100.00 is over the limit of ₹50.00 for one claim. Ask your lead.');
    await dev.agent.patch(`/expenses/${claim.id}`).send({ amount: 50 }).expect(200);
    await submit(claim.id);
  });

  it('cannot be passed by two claims submitted at once', async () => {
    await add({ kind: 'MONTH_LIMIT', limit: 150, effect: 'BLOCK' });
    const ids = [(await file('FOOD_TRANSPORT')).id, (await file('FOOD_TRANSPORT')).id];
    const answers = await Promise.all(ids.map((id) => dev.agent.post(`/expenses/${id}/submit`)));
    expect(answers.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  describe('that need finance', () => {
    beforeEach(() => add({ kind: 'CLAIM_LIMIT', limit: 50, effect: 'EXTRA_APPROVAL' }));

    it('add a finance step after the manager', async () => {
      const { id } = await file('FOOD_TRANSPORT');
      await submit(id);
      const steps = (await get(id)).approvalSteps;
      expect(steps.map((s) => [s.label, s.status])).toEqual([['Reporting manager', 'PENDING'], ['Finance, spending rule', 'WAITING']]);
      expect(steps[1].note).toBe('₹100.00 is over the limit of ₹50.00 for one claim.');
      await approve(id, lead);
      // Not from a list, where the reason is not shown.
      const { submittedAt } = await get(id, fin);
      const bulk = (await fin.agent.post('/expenses/bulk-approve').send({ items: [{ id, submittedAt }] }).expect(200)).body as { failed: { reason: string }[] };
      expect(bulk.failed[0].reason).toMatch(/breaks a spending rule that finance signs off/);
      await approve(id, fin);
      expect((await get(id)).status).toBe('APPROVED');
    });

    it('are satisfied by a finance step that is there anyway', async () => {
      await admin.agent.post('/approval-rules').send({ name: 'All', priority: 1, steps: [{ kind: 'REPORTING_MANAGER' }, { kind: 'FINANCE' }] }).expect(201);
      const { id } = await file('FOOD_TRANSPORT');
      await submit(id);
      expect((await get(id)).approvalSteps).toHaveLength(2);
      await approve(id, lead);
      await approve(id, fin);
      expect((await get(id)).status).toBe('APPROVED');
    });

    it('still reach finance when the step of a named finance person was decided by someone else', async () => {
      await admin.agent.post('/approval-rules').send({ name: 'Named', priority: 1, steps: [{ kind: 'SPECIFIC_USER', userId: fin.id }] }).expect(201);
      const { id } = await file('FOOD_TRANSPORT');
      await submit(id);
      expect((await get(id)).approvalSteps).toHaveLength(1);
      // As an escalation does.
      await prisma.expense.update({ where: { id }, data: { approverId: lead.id } });
      await prisma.expenseApproval.updateMany({ where: { expenseId: id }, data: { approverId: lead.id, escalatedFrom: [] } });
      await approve(id, lead);
      const after = await get(id);
      expect([after.status, after.awaitingRole]).toEqual(['SUBMITTED', 'FINANCE']);
      expect(after.events.at(-1)!.comment).toMatch(/so finance must approve it too/);
      await approve(id, fin);
      expect((await get(id)).status).toBe('APPROVED');
    });

    it('refuse a claim that nobody in finance could approve', async () => {
      const role = (roles: Role[]) => prisma.user.update({ where: { id: admin.id }, data: { roles } });
      const { roles } = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
      await role(['ADMIN']);
      const alone = await file('FOOD_TRANSPORT', {}, fin);
      expect(message({ body: await submit(alone.id, 409, fin) })).toMatch(/nobody there is free to.*₹100\.00 is over/);
      await role(roles);
    });
  });

  it('keep someone in finance for a claim that still needs their approval', async () => {
    await add({ kind: 'CLAIM_LIMIT', limit: 50, effect: 'EXTRA_APPROVAL' });
    const other = await invite(app, admin, { name: 'Named', roles: ['FINANCE'], managerId: lead.id });
    await admin.agent.post('/approval-rules').send({ name: 'Named', priority: 1, steps: [{ kind: 'SPECIFIC_USER', userId: other.id }] }).expect(201);
    const { id } = await file('FOOD_TRANSPORT');
    await submit(id);
    const setRoles = (who: Session, roles: Role[]) => prisma.user.update({ where: { id: who.id }, data: { roles } });
    const { roles } = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    await setRoles(admin, ['ADMIN']);
    await setRoles(fin, ['EMPLOYEE']);
    // Their step would go to their manager, who is not in finance, and then nobody could sign the rule off.
    const drop = async (status: number) => message(await admin.agent.post(`/users/${other.id}/deactivate`).expect(status));
    expect(await drop(409)).toMatch(/nobody else in finance could approve/);
    expect(message(await admin.agent.patch(`/users/${other.id}`).send({ roles: ['EMPLOYEE'] }).expect(409))).toMatch(/nobody else in finance/);
    await setRoles(fin, ['FINANCE']);
    await admin.agent.post(`/users/${other.id}/deactivate`).expect(200);
    // Should it happen all the same, the advice is one that helps.
    await setRoles(fin, ['EMPLOYEE']);
    expect(message(await approve(id, lead, 409))).toMatch(/give someone else the Finance role, or send the claim back/);
    await setRoles(fin, ['FINANCE']);
    await setRoles(admin, roles);
    await approve(id, lead);
    await approve(id, fin);
    expect((await get(id)).status).toBe('APPROVED');
  });

  it('show in the audit log, by name', async () => {
    const food = cat('FOOD_TRANSPORT');
    const rule = await add({ kind: 'UNIT_LIMIT', limit: 300, categoryId: food.id, fieldKey: 'people' });
    await admin.agent.put(`/policy-rules/${rule.id}`).send({ kind: 'UNIT_LIMIT', effect: 'BLOCK', active: true, limit: 200, categoryId: food.id, fieldKey: 'people' }).expect(200);
    const { items } = (await admin.agent.get('/audit?kind=settings').expect(200)).body as { items: { lines: { entity: string; label: string; changes: { field: string; from: unknown; to: unknown }[] }[] }[] };
    expect(items[0].lines[0]).toMatchObject({ entity: 'PolicyRule', label: 'UNIT_LIMIT Office food and transportation' });
    expect(items[0].lines[0].changes).toEqual(expect.arrayContaining([{ field: 'effect', from: 'WARN', to: 'BLOCK' }, { field: 'limit', from: 300, to: 200 }]));
    expect(items[1].lines[0].changes).toEqual(expect.arrayContaining([{ field: 'fieldKey', from: null, to: 'Number of people' }]));
  });
});
