import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createApp, invite, registerCompany, Session, today } from './helpers';

interface Field { key?: string; label: string; type: string; required: boolean; options?: string[]; active: boolean }
interface Category { id: string; code: string; name: string; glCode: string | null; billable: boolean; active: boolean; fields: Field[]; subcategories: { id: string; name: string; glCode: string | null; active: boolean }[] }

describe('Category settings and fields', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let dev: Session;

  const list = async (s: Session = admin, all = false) => (await s.agent.get(`/categories${all ? '?includeInactive=true' : ''}`).expect(200)).body as Category[];
  const get = async (code: string) => (await list(admin, true)).find((c) => c.code === code)!;
  const save = (id: string, body: object, status = 200, s = admin) => s.agent.patch(`/categories/${id}`).send(body).expect(status);
  const create = (body: object, status = 201, s = dev) => s.agent.post('/expenses').send({ expenseDate: today(), merchant: 'AWS', amount: 100, paymentMode: 'CASH', ...body }).expect(status);
  const message = (r: { body: { message: string | string[] } }) => [r.body.message].flat().join(' ');
  const CLOUD = { provider: 'AWS', accountId: '1234-5678', billingMonth: '2026-11' };

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    const lead = await invite(app, admin, { name: 'Lead', roles: ['MANAGER', 'EMPLOYEE'] });
    dev = await invite(app, admin, { name: 'Dev', roles: ['EMPLOYEE'], managerId: lead.id });
  });
  afterAll(() => app.close());

  it("asks for a category's own fields, and needs the required ones to submit", async () => {
    const cloud = await get('CLOUD');
    expect(cloud.subcategories.map((s) => s.name)).toEqual(['Compute', 'Database', 'Marketplace', 'Networking', 'Storage']);
    // A draft may be incomplete.
    const draft = (await create({ categoryId: cloud.id, details: { provider: 'AWS', environment: '' } })).body as { id: string; details: object; missingDetails: string[] };
    expect(draft.details).toEqual({ provider: 'AWS' });
    expect(draft.missingDetails).toEqual(['Account or subscription ID', 'Billing month']);
    expect(message(await dev.agent.post(`/expenses/${draft.id}/submit`).expect(400))).toBe('Fill in before submitting: Account or subscription ID, Billing month');

    const compute = cloud.subcategories.find((s) => s.name === 'Compute')!;
    const full = (await dev.agent.patch(`/expenses/${draft.id}`).send({ details: CLOUD, subcategoryId: compute.id }).expect(200)).body as { missingDetails: string[]; subcategory: { name: string } };
    expect([full.missingDetails, full.subcategory.name]).toEqual([[], 'Compute']);
    await dev.agent.post(`/expenses/${draft.id}/submit`).expect(200);
  });

  it('refuses answers that do not fit the field', async () => {
    const [cloud, software, food] = await Promise.all(['CLOUD', 'SOFTWARE', 'FOOD_TRANSPORT'].map(get));
    const bad = async (c: Category, details: unknown, says: RegExp) => expect(message(await create({ categoryId: c.id, details }, 400))).toMatch(says);
    await bad(cloud, { provider: 'Oracle' }, /Provider: choose one/);
    await bad(cloud, { billingMonth: '2026-13' }, /Billing month: enter a month/);
    await bad(cloud, { accountId: 'x'.repeat(201) }, /at most 200/);
    await bad(cloud, { accountId: 'a\u0000b' }, /on one line/);
    await bad(cloud, { accountId: 'a\ud800' }, /on one line/);
    await bad(cloud, { accountId: { $ne: 1 } }, /enter text/);
    await bad(cloud, { seats: 1 }, /have changed/);
    await bad(software, { seats: -1 }, /Seats: enter a number/);
    await bad(software, { seats: '5' }, /Seats: enter a number/);
    await bad(software, { renewalDate: '2026-02-30' }, /Renewal date: enter a date/);
    await bad(software, ['x'], /object/);
    await create({ categoryId: food.id, subcategoryId: cloud.subcategories[0].id }, 400);
    await create({ categoryId: software.id, details: { seats: 12.5, renewalDate: '2027-03-01' } });
  });

  it('starts over when the claim moves to another category, and keeps what was not sent', async () => {
    const [cloud, software] = await Promise.all(['CLOUD', 'SOFTWARE'].map(get));
    const { id } = (await create({ categoryId: cloud.id, details: CLOUD, subcategoryId: cloud.subcategories[0].id })).body as { id: string };
    const patch = async (body: object) => (await dev.agent.patch(`/expenses/${id}`).send(body).expect(200)).body as { details: object; subcategory: object | null };
    expect(await patch({ amount: 120 })).toMatchObject({ details: CLOUD, subcategory: { id: cloud.subcategories[0].id } });
    expect(await patch({ categoryId: cloud.id })).toMatchObject({ details: CLOUD, subcategory: { id: cloud.subcategories[0].id } });
    expect(await patch({ categoryId: software.id })).toMatchObject({ details: {}, subcategory: null });
    expect(await patch({ categoryId: cloud.id, details: { provider: 'GCP' }, subcategoryId: cloud.subcategories[1].id })).toMatchObject({ details: { provider: 'GCP' }, subcategory: { id: cloud.subcategories[1].id } });
    expect(await patch({ subcategoryId: null })).toMatchObject({ details: { provider: 'GCP' }, subcategory: null });
  });

  it('lets admins change everything about a category, without losing earlier answers', async () => {
    const c = (await admin.agent.post('/categories').send({ name: 'Office rent', code: 'rent' }).expect(201)).body as Category;
    expect(c).toMatchObject({ code: 'RENT', name: 'Office rent', fields: [], subcategories: [], active: true });
    await admin.agent.post('/categories').send({ name: 'Again', code: 'RENT' }).expect(409);

    const one = (await save(c.id, { name: 'Rent', glCode: '5100', billable: true, receiptRequiredAbove: 0, fields: [{ label: 'Landlord', type: 'TEXT', required: true, active: true }, { label: 'Floor', type: 'CHOICE', options: ['1', '2'], required: false, active: true }], subcategories: [{ name: 'Delhi', glCode: '5101', active: true }, { name: 'Pune', active: true }] })).body as Category;
    expect(one).toMatchObject({ name: 'Rent', glCode: '5100', billable: true, receiptRequiredAbove: '0', subcategories: [{ name: 'Delhi', glCode: '5101' }, { name: 'Pune', glCode: null }] });
    const [landlord, floor] = one.fields;
    expect(landlord.key).toMatch(/^f_[0-9a-f]{10}$/);

    const claim = (await create({ categoryId: c.id, subcategoryId: one.subcategories[0].id, details: { [landlord.key!]: 'Mr Rao', [floor.key!]: '2' } })).body as { id: string };
    // Renamed, no longer asked for, and out of use. The claim keeps its answers.
    await save(c.id, { fields: [{ ...landlord, label: 'Owner' }], subcategories: [{ ...one.subcategories[0], active: false }] });
    const two = await get('RENT');
    expect(two.fields).toEqual([{ ...landlord, label: 'Owner' }, { ...floor, active: false }]);
    const kept = (await dev.agent.patch(`/expenses/${claim.id}`).send({ details: { [landlord.key!]: 'Ms Rao' }, subcategoryId: one.subcategories[0].id }).expect(200)).body as { details: object };
    expect(kept.details).toEqual({ [landlord.key!]: 'Ms Rao', [floor.key!]: '2' });
    await create({ categoryId: c.id, subcategoryId: one.subcategories[0].id }, 400);

    expect(((await save(c.id, { subcategories: [{ name: 'Goa', active: true }] })).body as Category).subcategories.map((s) => s.name)).toEqual(['Delhi', 'Goa', 'Pune']);

    await save(c.id, { active: false });
    expect((await list(dev)).map((x) => x.code)).not.toContain('RENT');
    expect((await list(dev, true)).map((x) => x.code)).toContain('RENT');
    await create({ categoryId: c.id }, 400);
    await dev.agent.patch(`/expenses/${claim.id}`).send({ categoryId: c.id, amount: 99 }).expect(200);
  });

  it('refuses settings that make no sense, and changes nothing then', async () => {
    const c = await get('TRAINING');
    const f = c.fields[0];
    const bad = async (body: object, says: RegExp, status = 400) => expect(message(await save(c.id, body, status))).toMatch(says);
    await bad({ fields: [{ ...f, type: 'NUMBER' }] }, /kind of a field cannot change/);
    await bad({ fields: [{ ...f, key: 'nope' }] }, /no longer exists/);
    await bad({ fields: [f, f] }, /twice/);
    await bad({ fields: [f, { label: f.label.toUpperCase(), type: 'TEXT', required: false, active: true }] }, /same name/);
    await bad({ fields: [{ label: 'Level', type: 'CHOICE', options: ['one'], required: false, active: true }] }, /at least 2 choices/);
    await bad({ fields: [{ label: ' ', type: 'TEXT', required: false, active: true }] }, /name of a field is needed/);
    await bad({ name: 'New name', subcategories: [{ name: 'Books', active: true }] }, /already has a sub-category/, 409);
    await bad({ subcategories: [{ id: (await get('CLOUD')).subcategories[0].id, name: 'Mine', active: true }] }, /Sub-category not found/);
    await bad({ subcategories: [{ name: 'BOOKS', active: true }] }, /already has a sub-category/, 409);
    await bad({ subcategories: [{ name: 5, active: true }] }, /name of a sub-category/);
    await bad({ glCode: 'a;b' }, /GL code/);
    await bad({ active: null }, /active/);
    expect(await get('TRAINING')).toEqual(c);
  });

  it('keeps an answer whose choice has left the list, and skips a field retired while the form was open', async () => {
    const tools = await get('DEV_TOOLS');
    const { id } = (await create({ categoryId: tools.id, details: { billingCycle: 'Yearly', seats: 3 } })).body as { id: string };
    const change = (key: string, to: object) => tools.fields.map((f) => (f.key === key ? { ...f, ...to } : f));
    await save(tools.id, { fields: change('billingCycle', { options: ['Monthly', 'Annually'] }) });
    const patch = (details: object, status = 200) => dev.agent.patch(`/expenses/${id}`).send({ details }).expect(status);
    expect((await patch({ billingCycle: 'Yearly', seats: 4 })).body.details).toEqual({ billingCycle: 'Yearly', seats: 4 });
    await patch({ billingCycle: 'Quarterly' }, 400);
    await create({ categoryId: tools.id, details: { billingCycle: 'Yearly' } }, 400);
    const [act] = ((await admin.agent.get('/audit?kind=settings').expect(200)).body as { items: { lines: { changes: { field: string; from: string[]; to: string[] }[] }[] }[] }).items;
    expect([act.lines[0].changes[0].from[1], act.lines[0].changes[0].to[1]]).toEqual(['Billed (one of: Monthly / Quarterly / Yearly / One-time)', 'Billed (one of: Monthly / Annually)']);
    await save(tools.id, { fields: change('seats', { active: false }) });
    expect((await patch({ billingCycle: 'Yearly', seats: 9 })).body.details).toEqual({ billingCycle: 'Yearly', seats: 4 });
  });

  it('does not let a page opened earlier undo what someone else changed since', async () => {
    const opened = (await get('TRAVEL')) as Category & { updatedAt: string };
    const later = (await save(opened.id, { name: 'Trips', updatedAt: opened.updatedAt })).body as { updatedAt: string };
    expect(message(await save(opened.id, { name: opened.name, updatedAt: opened.updatedAt }, 409))).toMatch(/Someone else/);
    await save(opened.id, { subcategories: [{ name: 'Ferry', active: true }], updatedAt: later.updatedAt });
    await save(opened.id, { glCode: '1', updatedAt: later.updatedAt }, 409);
    expect(await get('TRAVEL')).toMatchObject({ name: 'Trips', glCode: null });
  });

  it('keeps one category in use', async () => {
    const other = await registerCompany(app, 'Tiny');
    const all = await list(other);
    for (const c of all.slice(2)) await save(c.id, { active: false }, 200, other);
    // Two admins at once, each retiring one of the last two.
    const both = await Promise.all(all.slice(0, 2).map((c) => other.agent.patch(`/categories/${c.id}`).send({ active: false })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    expect(message(both.find((r) => r.status === 400)!)).toMatch(/at least one/);
  });

  it('is for admins of the same company', async () => {
    const cloud = await get('CLOUD');
    const finance = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'] });
    for (const s of [dev, finance]) {
      await save(cloud.id, { name: 'Mine' }, 403, s);
      await s.agent.post('/categories').send({ name: 'X', code: 'X' }).expect(403);
    }
    const other = await registerCompany(app, 'Other');
    await save(cloud.id, { name: 'Mine' }, 404, other);
    const theirs = (await list(other)).find((c) => c.code === 'CLOUD')!;
    await create({ categoryId: cloud.id, subcategoryId: theirs.subcategories[0].id }, 400);
  });

  it('puts sub-category, GL code and details in the register, and answers by name in the audit log', async () => {
    const software = await get('SOFTWARE');
    const seats = software.subcategories.find((s) => s.name === 'SaaS seats')!;
    await save(software.id, { glCode: '6200', subcategories: [{ ...seats, glCode: '6210' }] });
    const figma = (await create({ merchant: 'Figma', categoryId: software.id, subcategoryId: seats.id, details: { seats: 5, renewalDate: '2027-03-01' } })).body as { id: string };
    const jira = (await create({ merchant: 'Jira', categoryId: software.id })).body as { id: string };
    await prisma.expense.updateMany({ where: { id: { in: [figma.id, jira.id] } }, data: { status: 'APPROVED', decidedAt: new Date() } });
    const csv = (await admin.agent.get(`/analytics/claims.csv?from=${today()}&to=${today()}&categoryId=${software.id}`).expect(200)).text.split('\r\n');
    const cells = (line: string) => Object.fromEntries(line.split(',').map((v, i) => [csv[0].split(',')[i], v]));
    expect(cells(csv.find((l) => l.includes('Figma'))!)).toMatchObject({ 'Sub-category': 'SaaS seats', 'GL code': '6210', Details: 'Seats: 5; Renewal date: 2027-03-01' });
    expect(cells(csv.find((l) => l.includes('Jira'))!)).toMatchObject({ 'Sub-category': '', 'GL code': '6200', Details: '' });
    // A phone number or a colleague's name can be in the details.
    expect((await dev.agent.get(`/analytics/claims.csv?from=${today()}&to=${today()}`).expect(200)).text).not.toContain('Details');

    const draft = (await create({ categoryId: software.id, details: { seats: 5 } })).body as { id: string };
    await dev.agent.patch(`/expenses/${draft.id}`).send({ details: { seats: 8, plan: 'Team' }, subcategoryId: seats.id }).expect(200);
    const lines = async () => ((await admin.agent.get('/audit').expect(200)).body as { items: { lines: { label: string; changes: object[] }[] }[] }).items[0].lines;
    expect((await lines())[0].changes).toEqual(expect.arrayContaining([
      { field: 'subcategoryId', from: null, to: 'SaaS seats' },
      { field: 'details', label: 'Seats', from: 5, to: 8 },
      { field: 'details', label: 'Plan', from: null, to: 'Team' },
    ]));
    const pm = await get('PROJECT');
    await save(pm.id, { fields: [{ label: 'Courier', type: 'TEXT', required: true, active: true }] });
    expect(await lines()).toEqual([expect.objectContaining({ entity: 'ExpenseCategory', changes: [{ field: 'fields', from: [], to: ['Courier (text; required)'] }] })]);
  });
});
