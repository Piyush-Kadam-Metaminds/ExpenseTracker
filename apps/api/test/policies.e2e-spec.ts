import { INestApplication } from '@nestjs/common';
import { PrismaClient, Role } from '@prisma/client';
import request from 'supertest';
import { createApp, finishSignIn, invite, PASSWORD, registerCompany, Session, today, uniqueEmail } from './helpers';

interface Rule { id: string; kind: string; effect: string; active: boolean; limit: string | null; fieldKey: string | null; merchants: string[]; updatedAt: string; category: { name: string } | null }
interface Category { id: string; code: string; name: string; fields: { key: string; label: string; options?: string[] }[]; subcategories: { id: string; name: string }[] }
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
      'Cloud services (AWS, Azure, GCP): MONTH_JUMP WARN',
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
      'Cloud services (AWS, Azure, GCP): MONTH_JUMP WARN',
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
    await bad({ kind: 'MONTH_JUMP', categoryId: software.id }, /Enter the percentage/);
    await bad({ kind: 'MONTH_JUMP', percent: 20 }, /Choose a category/);
    await bad({ kind: 'MONTH_JUMP', percent: -1, categoryId: software.id }, /percent/);
    const night = { kind: 'TIME_OF_DAY', categoryId: food.id, fieldKey: 'time', fromTime: '21:00', toTime: '06:00' };
    for (const times of [{ toTime: null }, { toTime: '21:00' }]) await bad({ ...night, ...times }, /two different times/);
    await bad({ ...night, toTime: '24:00' }, /HH:MM/);
    await bad({ ...night, fieldKey: null }, /field with the time/);
    await bad({ ...night, fieldKey: 'from' }, /time field/);
    const travel = cat('TRAVEL');
    await bad({ kind: 'ALLOWED_ANSWERS', answers: ['x'] }, /Choose the field/);
    await bad({ kind: 'ALLOWED_ANSWERS', categoryId: travel.id, fieldKey: 'travelClass' }, /at least one allowed answer/);
    await bad({ kind: 'ALLOWED_ANSWERS', categoryId: travel.id, fieldKey: 'nights', answers: ['2'] }, /text or choice field/);
    await bad({ kind: 'ALLOWED_ANSWERS', categoryId: travel.id, fieldKey: 'travelClass', answers: ['Rocket'] }, /“Rocket” is not one of the choices/);
    await bad({ kind: 'DAY_LIMIT', limit: 5, categoryId: food.id, fieldKey: 'from' }, /number field/);
    await bad({ kind: 'YEAR_LIMIT', limit: 5, fieldKey: 'clientName' }, /Choose a category/);
    await bad({ kind: 'CLAIM_LIMIT', limit: 5, whenKey: 'city', whenAnswers: ['Pune'] }, /Choose a category/);
    await bad({ kind: 'CLAIM_LIMIT', limit: 5, categoryId: travel.id, whenKey: 'city', whenAnswers: [] }, /the rule depends on/);
    await bad({ kind: 'CLAIM_LIMIT', limit: 5, categoryId: travel.id, whenKey: 'city', whenAnswers: ['--'] }, /letter or number/);
    await bad({ kind: 'CLAIM_LIMIT', limit: 5, categoryId: travel.id, whenKey: 'clientName', whenAnswers: ['x'] }, /text or choice field/);
    expect(await add({ kind: 'MONTH_LIMIT', limit: 5, categoryId: travel.id, whenKey: 'city', whenAnswers: ['Pune'], whenNot: true })).toMatchObject({ whenKey: null, whenAnswers: [], whenNot: false });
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

  it('depend on an answer, such as a hotel limit by city', async () => {
    const travel = cat('TRAVEL');
    const [hotel, flights] = ['Hotel', 'Flights'].map((name) => travel.subcategories.find((s) => s.name === name)!.id);
    const big = ['Mumbai', 'Delhi'];
    const limit = { kind: 'UNIT_LIMIT', categoryId: travel.id, subcategoryId: hotel, fieldKey: 'nights', whenKey: 'city', whenAnswers: big };
    await add({ ...limit, limit: 7000 });
    await add({ ...limit, limit: 4000, whenNot: true, effect: 'BLOCK' });
    const stay = (city: string | undefined, amount: number) => check('TRAVEL', { subcategoryId: hotel, amount, details: { nights: 2, ...(city && { city }) } });
    expect(await stay('Mumbai', 14_000)).toEqual([]);
    expect(await stay('navi MUMBAI, Vashi', 14_100)).toEqual(['Number of nights (hotel): 2, so ₹7,050.00 each. The limit is ₹7,000.00 (Hotel; City (hotel): Mumbai).']);
    expect(await stay('Pune', 14_000)).toEqual(['Number of nights (hotel): 2, so ₹7,000.00 each. The limit is ₹4,000.00 (Hotel; City (hotel): Pune).']);
    expect(await stay('Pune', 8000)).toEqual([]);
    // Leaving it out, or signs only, is no way around them. It is said once, by the strictest that may be broken.
    const empty = '"City (hotel)" is empty, and what is allowed depends on it (Hotel).';
    for (const city of [undefined, '--']) expect(await stay(city, 14_001)).toEqual([empty]);
    expect(await stay(undefined, 8000)).toEqual([]);
    await admin.agent.patch(`/categories/${travel.id}`).send({ receiptRequiredAbove: 9000 }).expect(200);
    const { id } = await file('TRAVEL', { subcategoryId: hotel, amount: 8001, details: { nights: 2 } });
    expect(message({ body: await submit(id, 400) })).toContain(empty);
    expect(await check('TRAVEL', { subcategoryId: flights, amount: 90_000 })).toEqual([]);
    // A field that is no longer asked cannot decide anything.
    const { fields } = await prisma.expenseCategory.findUniqueOrThrow({ where: { id: travel.id } });
    for (const key of ['city', 'nights']) {
      await prisma.expenseCategory.update({ where: { id: travel.id }, data: { fields: (fields as { key: string }[]).map((f) => ({ ...f, active: f.key !== key })) } });
      expect(await stay(undefined, 90_000)).toEqual([]);
      expect(await check('TRAVEL', { amount: 90_000 })).toEqual([]);
    }
    await prisma.expenseCategory.update({ where: { id: travel.id }, data: { fields: fields as object[] } });
  });

  it('allow only certain answers, such as the travel class of a grade', async () => {
    const travel = cat('TRAVEL');
    const flights = travel.subcategories.find((s) => s.name === 'Flights')!.id;
    await add({ kind: 'ALLOWED_ANSWERS', categoryId: travel.id, subcategoryId: flights, fieldKey: 'travelClass', answers: ['Economy'], grade: 'L1' });
    const fly = (travelClass?: string) => check('TRAVEL', { subcategoryId: flights, details: { travelClass } });
    expect(await fly('Business')).toEqual([]);
    await admin.agent.patch(`/users/${dev.id}`).send({ grade: 'L1' }).expect(200);
    expect(await fly('Economy')).toEqual([]);
    // A choice is exact: this one only contains the word.
    expect(await fly('Premium economy')).toEqual(['Class (flights and trains): Premium economy is not allowed. Allowed: Economy (Flights).']);
    expect(await fly()).toEqual(['"Class (flights and trains)" is empty. Allowed: Economy (Flights).']);
    await admin.agent.patch(`/users/${dev.id}`).send({ grade: '' }).expect(200);
  });

  it('keep the choices they use', async () => {
    const travel = cat('TRAVEL');
    const read = async () => ((await admin.agent.get('/categories').expect(200)).body as (Category & { updatedAt: string })[]).find((c) => c.id === travel.id)!;
    const rename = async (status: number) => {
      const { fields, updatedAt } = await read();
      const changed = fields.map((f) => (f.key === 'travelClass' ? { ...f, options: f.options!.map((o) => (o === 'Economy' ? 'Coach' : o === 'Coach' ? 'Economy' : o)) } : f));
      return admin.agent.patch(`/categories/${travel.id}`).send({ fields: changed, updatedAt }).expect(status);
    };
    const rule = await add({ kind: 'ALLOWED_ANSWERS', categoryId: travel.id, fieldKey: 'travelClass', answers: ['Economy'] });
    expect(message(await rename(409))).toMatch(/A spending rule uses the choice “Economy” of “Class \(flights and trains\)”/);
    await prisma.policyRule.update({ where: { id: rule.id }, data: { kind: 'CLAIM_LIMIT', limit: 1, fieldKey: null, answers: [], whenKey: 'travelClass', whenAnswers: ['Economy'] } });
    await rename(409);
    await prisma.policyRule.deleteMany({});
    await rename(200);
    await rename(200);
  });

  it('are not cut short by a page that does not know all of them', async () => {
    const travel = cat('TRAVEL');
    const [a, b] = travel.subcategories.map((s) => s.id);
    const body = { kind: 'CLAIM_LIMIT', effect: 'WARN', active: true, limit: 5, categoryId: travel.id, subcategoryId: a };
    const put = (id: string, sent: object, status: number) => admin.agent.put(`/policy-rules/${id}`).send(sent).expect(status);
    const conditional = await add({ ...body, whenKey: 'city', whenAnswers: ['Pune'] });
    expect(message(await put(conditional.id, body, 409))).toMatch(/Reload it/);
    expect((await put(conditional.id, { ...body, whenKey: null }, 200)).body).toMatchObject({ whenKey: null, whenAnswers: [] });
    const several = await add({ ...body, otherSubcategoryIds: [a, b] });
    expect(several).toMatchObject({ subcategoryId: a, otherSubcategoryIds: [b] });
    await put(several.id, body, 409);
    await put(several.id, { ...body, otherSubcategoryIds: [] }, 200);
  });

  it('add up a day for each person at the table', async () => {
    const food = cat('FOOD_TRANSPORT');
    await add({ kind: 'DAY_LIMIT', limit: 600, categoryId: food.id, fieldKey: 'people' });
    await add({ kind: 'DAY_LIMIT', limit: 5000 });
    await admin.agent.patch(`/categories/${food.id}`).send({ receiptRequiredAbove: 9000 }).expect(200);
    const team = await file('FOOD_TRANSPORT', { amount: 1600, details: { people: 4 } });
    expect(await check('FOOD_TRANSPORT', { amount: 250 })).toEqual([]);
    await submit(team.id);
    expect(await check('FOOD_TRANSPORT', { amount: 200 })).toEqual([]);
    expect(await check('FOOD_TRANSPORT', { amount: 200.01 })).toEqual(['With this claim, 11 November 2026 comes to ₹600.01 for each person. The limit is ₹600.00 a day (Office food and transportation).']);
    expect(await check('FOOD_TRANSPORT', { amount: 1600, details: { people: 4 }, id: team.id })).toEqual([]);
    // Another day, and someone else.
    expect(await check('FOOD_TRANSPORT', { amount: 600, expenseDate: '2026-11-12' })).toEqual([]);
    expect(await check('FOOD_TRANSPORT', { amount: 600 }, lead)).toEqual([]);
    expect(await check('TRAVEL', { amount: 3400.01 })).toEqual(['With this claim, 11 November 2026 comes to ₹5,000.01. The limit is ₹5,000.00 a day.']);
  });

  it('cap the meals of a day, with team and overtime meals together and cabs apart', async () => {
    const food = cat('FOOD_TRANSPORT');
    const [team, overtime, cab] = ['Team meals', 'Overtime meals', 'Cab'].map((name) => food.subcategories.find((s) => s.name === name)!.id);
    await add({ kind: 'DAY_LIMIT', limit: 500, effect: 'BLOCK', categoryId: food.id, subcategoryId: team, otherSubcategoryIds: [overtime], fieldKey: 'people' });
    const bill = (subcategoryId: string, amount = 500, people = 3) => ({ subcategoryId, amount, details: { people } });
    await submit((await file('FOOD_TRANSPORT', bill(cab, 400, 1))).id);
    for (const sub of [team, overtime]) await submit((await file('FOOD_TRANSPORT', bill(sub))).id);
    // Three thirds of 500 are 500, not a little more.
    expect(await check('FOOD_TRANSPORT', bill(team))).toEqual([]);
    const { id } = await file('FOOD_TRANSPORT', bill(overtime, 500.04));
    expect(message({ body: await submit(id, 400) })).toContain('comes to ₹500.02 for each person. The limit is ₹500.00 a day (Overtime meals, Team meals).');
    expect(await check('FOOD_TRANSPORT', bill(cab, 5000, 1))).toEqual([]);
    expect(await check('FOOD_TRANSPORT', { amount: 400 })).toEqual(['Choose a sub-category, because some have their own rules (Office food and transportation).']);
  });

  it('keep two colleagues from passing the limit for a client together', async () => {
    const clients = cat('CLIENT_MEETING');
    await add({ kind: 'YEAR_LIMIT', limit: 150, effect: 'BLOCK', categoryId: clients.id, fieldKey: 'clientName' });
    const gift = { details: { clientName: 'Acme', purpose: 'Diwali' } };
    const [mine, theirs] = [(await file('CLIENT_MEETING', gift)).id, (await file('CLIENT_MEETING', gift, lead)).id];
    const answers = await Promise.all([dev.agent.post(`/expenses/${mine}/submit`), lead.agent.post(`/expenses/${theirs}/submit`)]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  it('add up a fiscal year for each client, across colleagues, and for each person', async () => {
    const clients = cat('CLIENT_MEETING');
    const gifts = clients.subcategories.find((s) => s.name === 'Gifts')!.id;
    await add({ kind: 'YEAR_LIMIT', limit: 5000, categoryId: clients.id, subcategoryId: gifts, fieldKey: 'clientName' });
    await admin.agent.patch(`/categories/${clients.id}`).send({ receiptRequiredAbove: 9000 }).expect(200);
    const gift = (clientName: string, amount: number, expenseDate = '2026-11-11') => ({ subcategoryId: gifts, amount, expenseDate, details: { clientName, purpose: 'Diwali' } });
    await submit((await file('CLIENT_MEETING', gift('Acme Corp.', 3000, '2026-04-01'))).id);
    const over = ['With the claims already filed for the year from 1 April 2026, this goes over the limit of ₹5,000.00 a year for the same “Client” (Gifts).'];
    expect(await check('CLIENT_MEETING', gift('ACME corp', 2000), lead)).toEqual([]);
    expect(await check('CLIENT_MEETING', gift('ACME corp', 2000.01), lead)).toEqual(over);
    expect(await check('CLIENT_MEETING', gift('ACME corp', 2000.01, '2027-03-31'))).toEqual(over);
    expect(await check('CLIENT_MEETING', gift('ACME corp', 2000.01, '2027-04-01'))).toEqual([]);
    expect(await check('CLIENT_MEETING', gift('Globex', 5000))).toEqual([]);
    expect(await check('CLIENT_MEETING', gift('Globex', 5000.01))).toEqual(['₹5,000.01 is over the limit of ₹5,000.00 a year for the same “Client” (Gifts).']);
    expect(await check('CLIENT_MEETING', gift('', 1))).toEqual(['"Client" is empty. The limit is ₹5,000.00 a year for each (Gifts).']);

    await prisma.policyRule.deleteMany({});
    await add({ kind: 'YEAR_LIMIT', limit: 3500 });
    expect(await check('TRAVEL', { amount: 501 })).toEqual(['With this claim, the year from 1 April 2026 comes to ₹3,501.00. The limit is ₹3,500.00 a year.']);
    expect(await check('TRAVEL', { amount: 501 }, lead)).toEqual([]);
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

  it('find a bill that is much higher than the month before', async () => {
    const cloud = cat('CLOUD');
    await add({ kind: 'MONTH_JUMP', percent: 20, categoryId: cloud.id, fieldKey: 'accountId' });
    await admin.agent.patch(`/categories/${cloud.id}`).send({ receiptRequiredAbove: 9000 }).expect(200);
    const bill = (billingMonth: string, amount: number, accountId = '1234-5678') => ({ amount, details: { provider: 'AWS', accountId, billingMonth } });
    // Nothing to compare with yet. The bill is paid in November, like the next one.
    expect(await check('CLOUD', bill('2026-12', 5000))).toEqual([]);
    for (const amount of [600, 400]) await submit((await file('CLOUD', bill('2026-12', amount))).id);
    expect(await check('CLOUD', bill('2027-01', 1200))).toEqual([]);
    const jump = ['With this claim, January 2027 is more than 20% above December 2026 for the same “Account or subscription ID” (Cloud services (AWS, Azure, GCP)).'];
    expect(await check('CLOUD', bill('2027-01', 1200.01))).toEqual(jump);
    // What is filed for the month already counts too, also by a colleague and with the number written differently.
    const part = await file('CLOUD', bill('2027-01', 700));
    await submit(part.id);
    expect(await check('CLOUD', bill('2027-01', 500, '12345678'), lead)).toEqual([]);
    expect(await check('CLOUD', bill('2027-01', 501, '12345678'), lead)).toEqual(jump);
    expect(await check('CLOUD', { ...bill('2027-01', 1200), id: part.id })).toEqual([]);
    expect(await check('CLOUD', bill('2027-01', 5000, '999'))).toEqual([]);
    expect(await check('CLOUD', bill('2027-02', 841))).toEqual([expect.stringContaining('February 2027 is more than 20% above January 2027')]);
    expect(await check('CLOUD', bill('2027-01', 1, ''))).toEqual(['"Account or subscription ID" is empty. Each is compared with the month before (Cloud services (AWS, Azure, GCP)).']);

    // By date and person where the category asks for neither.
    await prisma.policyRule.deleteMany({});
    const food = cat('FOOD_TRANSPORT');
    await add({ kind: 'MONTH_JUMP', percent: 0, categoryId: food.id });
    await submit((await file('FOOD_TRANSPORT', { expenseDate: '2026-10-31' })).id);
    expect(await check('FOOD_TRANSPORT', { amount: 100, expenseDate: '2026-11-01' })).toEqual([]);
    expect(await check('FOOD_TRANSPORT', { amount: 101, expenseDate: '2026-11-30' })).toEqual(['With this claim, November 2026 is above October 2026 (Office food and transportation).']);
    expect(await check('FOOD_TRANSPORT', { amount: 101, expenseDate: '2026-11-30' }, lead)).toEqual([]);
  });

  it('compare a bill only with those that count', async () => {
    const cloud = cat('CLOUD');
    const [compute, storage] = ['Compute', 'Storage'].map((name) => cloud.subcategories.find((s) => s.name === name)!.id);
    await admin.agent.patch(`/categories/${cloud.id}`).send({ receiptRequiredAbove: 9000 }).expect(200);
    await add({ kind: 'MONTH_JUMP', percent: 20, effect: 'BLOCK', categoryId: cloud.id, subcategoryId: compute, fieldKey: 'accountId' });
    const bill = (billingMonth: string, amount: number, subcategoryId = compute) => ({ amount, subcategoryId, details: { provider: 'AWS', accountId: '1234', billingMonth } });
    const last = await file('CLOUD', bill('2026-12', 1000));
    expect(await check('CLOUD', bill('2027-01', 5000))).toEqual([]);
    await submit(last.id);
    await submit((await file('CLOUD', bill('2026-12', 9000, storage))).id);
    const jump = 'With this claim, January 2027 is more than 20% above December 2026 for the same “Account or subscription ID” (Compute).';
    expect(await check('CLOUD', bill('2027-01', 5000))).toEqual([jump]);
    expect(await check('CLOUD', bill('2027-01', 50000, storage))).toEqual([]);
    const next = await file('CLOUD', bill('2027-01', 5000));
    expect(message({ body: await submit(next.id, 400) })).toContain(jump);
    for (const [status, counts] of [['SENT_BACK', false], ['REJECTED', false], ['PAID', true]] as const) {
      await prisma.expense.update({ where: { id: last.id }, data: { status } });
      expect(await check('CLOUD', bill('2027-01', 5000))).toEqual(counts ? [jump] : []);
    }
  });

  it('see a jump between two bills in one report, whichever was written down first', async () => {
    const cloud = cat('CLOUD');
    await admin.agent.patch(`/categories/${cloud.id}`).send({ receiptRequiredAbove: 9000 }).expect(200);
    await add({ kind: 'MONTH_JUMP', percent: 20, categoryId: cloud.id, fieldKey: 'accountId' });
    const bill = (billingMonth: string, amount: number) => file('CLOUD', { amount, details: { provider: 'AWS', accountId: '1234', billingMonth } });
    const [january, december] = [await bill('2027-01', 5000), await bill('2026-12', 1000)];
    const { id } = (await dev.agent.post('/expense-reports').send({ title: 'Cloud' }).expect(201)).body as { id: string };
    await dev.agent.post(`/expense-reports/${id}/expenses`).send({ expenseIds: [january.id, december.id] }).expect(200);
    await dev.agent.post(`/expense-reports/${id}/submit`).expect(200);
    expect((await get(january.id, lead)).breaches).toMatchObject([{ kind: 'MONTH_JUMP', message: expect.stringContaining('January 2027 is more than 20% above December 2026') }]);
    expect((await get(december.id, lead)).breaches).toEqual([]);
  });

  it('keep what they found about the time, and a time can be required', async () => {
    const food = cat('FOOD_TRANSPORT');
    await add({ kind: 'TIME_OF_DAY', categoryId: food.id, fieldKey: 'time', fromTime: '21:00', toTime: '06:00' });
    const ride = await file('FOOD_TRANSPORT', { details: { time: '12:00' } });
    await submit(ride.id);
    expect((await get(ride.id, lead)).breaches).toMatchObject([{ kind: 'TIME_OF_DAY', message: 'Time (cab): 12:00 is not between 21:00 and 06:00 (Office food and transportation).' }]);
    const required = (on: boolean) => prisma.expenseCategory.update({ where: { id: food.id }, data: { fields: food.fields.map((f) => (f.key === 'time' ? { ...f, required: on } : f)) } });
    await required(true);
    const without = await file('FOOD_TRANSPORT');
    expect(message({ body: await submit(without.id, 400) })).toContain('Time (cab)');
    await dev.agent.patch(`/expenses/${without.id}`).send({ details: { time: '23:00' } }).expect(200);
    await submit(without.id);
    await required(false);
  });

  it('allow cabs only late at night', async () => {
    const food = cat('FOOD_TRANSPORT');
    const cab = food.subcategories.find((s) => s.name === 'Cab')!.id;
    const ride = (time?: string) => check('FOOD_TRANSPORT', { subcategoryId: cab, details: { time } });
    const rule = await add({ kind: 'TIME_OF_DAY', categoryId: food.id, subcategoryId: cab, fieldKey: 'time', fromTime: '21:00', toTime: '06:00' });
    for (const time of ['21:00', '23:59', '00:00', '06:00']) expect(await ride(time)).toEqual([]);
    for (const time of ['20:59', '06:01', '12:00']) expect(await ride(time)).toEqual([`Time (cab): ${time} is not between 21:00 and 06:00 (Cab).`]);
    expect(await ride()).toEqual(['"Time (cab)" is empty. Allowed: 21:00 to 06:00 (Cab).']);
    await prisma.policyRule.update({ where: { id: rule.id }, data: { fromTime: '09:00', toTime: '18:00' } });
    expect(await ride('12:00')).toEqual([]);
    expect(await ride('21:00')).toHaveLength(1);
    const bad = await dev.agent.post('/expenses').send(draft('FOOD_TRANSPORT', { details: { time: '25:00' } })).expect(400);
    expect(message(bad)).toBe('Time (cab): enter a time');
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

    const travel = cat('TRAVEL');
    const [a, b] = travel.subcategories;
    await add({ kind: 'ALLOWED_ANSWERS', categoryId: travel.id, subcategoryId: a.id, otherSubcategoryIds: [b.id], fieldKey: 'travelClass', answers: ['Economy'], whenKey: 'city', whenAnswers: ['Pune'], whenNot: true });
    const after = (await admin.agent.get('/audit?kind=settings').expect(200)).body as typeof items extends infer I ? { items: I } : never;
    const to = Object.fromEntries(after.items[0].lines[0].changes.map((c) => [c.field, c.to]));
    expect(to).toMatchObject({ otherSubcategoryIds: [b.name], answers: ['Economy'], whenKey: 'City (hotel)', whenAnswers: ['Pune'], whenNot: true });
  });
});
