import { INestApplication } from '@nestjs/common';
import { serializable } from '../src/common/serializable';
import { MailService } from '../src/notifications/mail.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { asTenant } from '../src/prisma/tenant-context';
import { categoryId, createApp, invite, registerCompany, Session, today } from './helpers';

interface Item { id: string; merchant: string; status: string; report: { id: string; title: string } | null }
interface Report {
  id: string;
  title: string;
  user: { id: string };
  count: number;
  total: string;
  statuses: Record<string, number>;
  firstDate: string | null;
  lastDate: string | null;
  items: Item[];
  complete: boolean;
  waitingForMe: number;
  permissions: { canEdit: boolean; canSubmit: boolean; canRename: boolean; canDelete: boolean };
  failed?: { id: string; merchant: string; reason: string }[];
  message?: string;
}

describe('Expense reports', () => {
  let app: INestApplication;
  let mail: MailService;
  let admin: Session;
  let lead: Session & { email: string };
  let head: Session & { email: string };
  let dev: Session & { email: string };
  let food: string;

  beforeAll(async () => {
    ({ app } = await createApp());
    mail = app.get(MailService);
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    head = await invite(app, admin, { name: 'Head', managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());

  const create = async (title: string, s: Session = dev) => (await s.agent.post('/expense-reports').send({ title }).expect(201)).body as Report;
  const read = async (id: string, s: Session = dev, status = 200) => (await s.agent.get(`/expense-reports/${id}`).expect(status)).body as Report;
  const file = async (amount: number, extra: object = {}, s: Session = dev) =>
    (await s.agent.post('/expenses').send({ expenseDate: today(), merchant: `M${amount}`, amount, categoryId: food, paymentMode: 'CASH', ...extra }).expect(201)).body as Item;
  const submit = async (id: string, status = 200, s: Session = dev) => (await s.agent.post(`/expense-reports/${id}/submit`).expect(status)).body as Report;
  const statuses = async (id: string) => (await read(id)).items.map((e) => e.status);

  it('groups claims, adds them up and lists the newest first', async () => {
    const trip = await create('  Trip to Pune  ');
    expect(trip).toMatchObject({ title: 'Trip to Pune', count: 0, total: '0', firstDate: null, items: [], permissions: { canEdit: true, canSubmit: false, canRename: true, canDelete: true } });
    const first = await file(100, { reportId: trip.id, expenseDate: '2026-11-02' });
    expect(first.report).toEqual({ id: trip.id, title: 'Trip to Pune' });
    const loose = [await file(20.5), await file(30)];
    const full = (await dev.agent.post(`/expense-reports/${trip.id}/expenses`).send({ expenseIds: loose.map((e) => e.id) }).expect(200)).body as Report;
    expect(full).toMatchObject({ count: 3, total: '150.5', statuses: { DRAFT: 3 }, firstDate: '2026-11-02', lastDate: today() });
    const later = await create('November');
    const list = (await dev.agent.get('/expense-reports').expect(200)).body as { items: Report[]; total: number };
    expect(list.total).toBe(2);
    expect(list.items.map((r) => [r.id, r.count, r.total])).toEqual([[later.id, 0, '0'], [trip.id, 3, '150.5']]);
    // Moved, and taken out again.
    await dev.agent.patch(`/expenses/${first.id}`).send({ reportId: later.id }).expect(200);
    expect([(await read(trip.id)).count, (await read(later.id)).count]).toEqual([2, 1]);
    const { body } = await dev.agent.patch(`/expenses/${first.id}`).send({ reportId: null }).expect(200);
    expect(body.report).toBeNull();
    expect(body.events.map((e: { comment: string | null }) => e.comment)).toEqual([null, 'Put in an expense report', 'Taken out of its expense report']);
    // An edit that does not mention it leaves it where it is.
    expect((await dev.agent.patch(`/expenses/${loose[0].id}`).send({ description: 'x' }).expect(200)).body.report.id).toBe(trip.id);
    const none = (await dev.agent.get('/expenses?view=mine&reportId=none').expect(200)).body as { items: Item[] };
    expect(none.items.map((e) => e.id)).toEqual([first.id]);
  });

  it('submits every claim or none, and says what is missing on which', async () => {
    const trip = await create('Trip');
    const [cheap, dear] = [await file(400, { reportId: trip.id }), await file(800, { reportId: trip.id })];
    mail.sent.length = 0;
    expect((await submit((await create('Empty')).id, 409)).message).toBe('There are no claims in this report yet');
    const refused = await submit(trip.id, 400);
    expect(refused.message).toBe('Nothing was submitted, because one claim is not ready');
    expect(refused.failed).toEqual([{ id: dear.id, merchant: 'M800', reason: expect.stringMatching(/^A receipt is required/) }]);
    expect(await statuses(trip.id)).toEqual(['DRAFT', 'DRAFT']);
    expect((await dev.agent.get(`/expenses/${cheap.id}`)).body.events).toHaveLength(1);
    expect(mail.sent).toEqual([]);
    await dev.agent.patch(`/expenses/${dear.id}`).send({ amount: 450 }).expect(200);
    expect(await submit(trip.id)).toMatchObject({ statuses: { SUBMITTED: 2 }, permissions: { canEdit: true, canSubmit: false, canRename: false, canDelete: false } });
    expect((await submit(trip.id, 409)).message).toMatch(/submitted already/);
    // One message for the approver, not one for each claim.
    expect(mail.sent.map((m) => [m.to, m.subject])).toEqual([[lead.email, 'Dev sent you 2 expenses to approve: Trip']]);
    expect(mail.sent[0].text).toContain('INR 850.00 in total');
    expect(mail.sent[0].text).toContain('INR 450.00 at M800');
    expect(mail.sent[0].text).toContain(`/expense-reports/${trip.id}`);
    expect(mail.sent[0].text).not.toContain('/approve#');
  });

  it('counts the claims before it towards a monthly limit', async () => {
    const eve = await invite(app, admin, { name: 'Eve', managerId: lead.id });
    const rule = (await admin.agent.post('/policy-rules').send({ kind: 'MONTH_LIMIT', effect: 'BLOCK', active: true, categoryId: food, limit: 500 }).expect(201)).body.id as string;
    const month = await create('Month', eve);
    const claims = [];
    for (const amount of [301, 302]) claims.push(await file(amount, { reportId: month.id }, eve));
    // Each is fine alone.
    const refused = await submit(month.id, 400, eve);
    expect(refused.failed).toEqual([{ id: claims[1].id, merchant: 'M302', reason: expect.stringMatching(/breaks a spending rule/) }]);
    expect((await read(month.id, eve)).statuses).toEqual({ DRAFT: 2 });
    await admin.agent.delete(`/policy-rules/${rule}`).expect(204);
    await submit(month.id, 200, eve);
  });

  it('shows others only the claims they may open', async () => {
    const trip = await create('Shared trip');
    const other = await create('Not submitted');
    await file(10, { reportId: other.id });
    const [one, two] = [await file(11, { reportId: trip.id }), await file(12, { reportId: trip.id })];
    await read(trip.id, lead, 404);
    await submit(trip.id);
    await file(13, { reportId: trip.id });
    // The draft is not the approver's to see, and is not in their total either.
    const seen = await read(trip.id, lead);
    expect(seen.items.map((e) => e.id).sort()).toEqual([one.id, two.id].sort());
    expect(seen).toMatchObject({ count: 2, total: '23', complete: false, waitingForMe: 2, statuses: { SUBMITTED: 2 }, permissions: { canEdit: false, canSubmit: false, canRename: false, canDelete: false } });
    const waiting = (await lead.agent.get(`/expenses?view=approvals&reportId=${trip.id}`).expect(200)).body as { items: (Item & { submittedAt: string })[]; total: number };
    expect(waiting.total).toBe(2);
    await lead.agent.post('/expenses/bulk-approve').send({ items: waiting.items.map(({ id, submittedAt }) => ({ id, submittedAt })) }).expect(200);
    // Still readable for who decided, and for admins with everything in it.
    expect(await read(trip.id, lead)).toMatchObject({ statuses: { APPROVED: 2 }, waitingForMe: 0 });
    expect(await read(trip.id, admin)).toMatchObject({ count: 3, complete: true, waitingForMe: 0 });
    await read(trip.id, head, 404);
    const stranger = await registerCompany(app, 'Other');
    for (const s of [head, stranger]) {
      await read(trip.id, s, 404);
      await submit(trip.id, 404, s);
      await s.agent.patch(`/expense-reports/${trip.id}`).send({ title: 'Mine' }).expect(404);
      await s.agent.delete(`/expense-reports/${trip.id}`).expect(404);
      await s.agent.post(`/expense-reports/${trip.id}/expenses`).send({ expenseIds: [one.id] }).expect(404);
    }
    // Not even an admin puts claims into someone else's report, or takes someone else's claims.
    await admin.agent.post('/expenses').send({ expenseDate: today(), merchant: 'A', amount: 1, categoryId: food, paymentMode: 'CASH', reportId: trip.id }).expect(400);
    const own = await create('Own', admin);
    await admin.agent.post(`/expense-reports/${own.id}/expenses`).send({ expenseIds: [one.id] }).expect(409);
  });

  it('goes on after a claim was sent back, and keeps submitted claims in place', async () => {
    const trip = await create('Back and forth');
    const [one, two] = [await file(21, { reportId: trip.id }), await file(22, { reportId: trip.id })];
    await submit(trip.id);
    await lead.agent.post(`/expenses/${one.id}/send-back`).send({ comment: 'Which client?' }).expect(200);
    expect((await read(trip.id)).statuses).toEqual({ SENT_BACK: 1, SUBMITTED: 1 });
    mail.sent.length = 0;
    expect((await submit(trip.id)).statuses).toEqual({ SUBMITTED: 2 });
    // A single claim gets the message it always gets, with its own way to approve.
    expect(mail.sent.map((m) => m.subject)).toEqual(['Dev sent you an expense to approve']);
    expect(mail.sent[0].text).toContain('/approve#');
    const other = await create('Elsewhere');
    for (const reportId of [null, other.id]) await dev.agent.patch(`/expenses/${two.id}`).send({ reportId }).expect(409);
    await dev.agent.post(`/expense-reports/${other.id}/expenses`).send({ expenseIds: [two.id] }).expect(409);
    await dev.agent.patch(`/expense-reports/${trip.id}`).send({ title: 'New' }).expect(409);
    await dev.agent.delete(`/expense-reports/${trip.id}`).expect(409);
    expect((await read(trip.id)).title).toBe('Back and forth');
  });

  it('tells each approver about theirs, with a link to approve only where it is a single claim', async () => {
    const travel = await categoryId(dev, 'TRAVEL');
    const cover = await invite(app, admin, { name: 'Cover', managerId: admin.id });
    await admin.agent.patch(`/categories/${travel}`).send({ receiptRequiredAbove: 10_000 }).expect(200);
    const fields = (await dev.agent.get('/categories').expect(200)).body.find((c: { id: string }) => c.id === travel).fields as { key: string; label: string; required: boolean }[];
    expect(fields.filter((f) => f.required)).toEqual([]);
    // Travel goes to Head and then to Lead, everything else to Lead.
    const rule = (await admin.agent.post('/approval-rules').send({ name: 'Travel', priority: 1, categoryId: travel, steps: [{ kind: 'SPECIFIC_USER', userId: head.id }, { kind: 'REPORTING_MANAGER' }] }).expect(201)).body.id as string;
    const handover = (await lead.agent.post('/delegations').send({ delegateId: cover.id, startDate: today(), endDate: today() }).expect(201)).body.id as string;
    const trip = await create('Mixed');
    for (const amount of [41, 42]) await file(amount, { reportId: trip.id });
    const flight = await file(43, { reportId: trip.id, categoryId: travel });
    mail.sent.length = 0;
    await submit(trip.id);
    const about = Object.fromEntries(mail.sent.map((m) => [m.to, m]));
    expect(mail.sent).toHaveLength(3);
    expect(about[lead.email].subject).toBe('Dev sent you 2 expenses to approve: Mixed');
    expect(about[lead.email].text).not.toContain('/approve#');
    expect(about[cover.email].text).toContain('You are covering approvals for Lead.');
    expect(about[head.email].subject).toBe('Dev sent you an expense to approve');
    expect(about[head.email].text).toContain('Part of the expense report “Mixed”.');
    expect(about[head.email].text).toContain('/approve#');
    expect((await read(trip.id, head)).items.map((e) => e.id)).toEqual([flight.id]);
    expect((await read(trip.id, cover)).waitingForMe).toBe(2);
    // The later step is told about its claim alone.
    mail.sent.length = 0;
    await head.agent.post(`/expenses/${flight.id}/approve`).send({}).expect(200);
    expect(mail.sent.map((m) => m.subject)).toEqual(["Dev's expense needs your approval", "Dev's expense needs your approval"]);
    await admin.agent.delete(`/approval-rules/${rule}`).expect(204);
    await lead.agent.delete(`/delegations/${handover}`).expect((r) => expect(r.status).toBeLessThan(300));
  });

  it('says in plain words when there was not enough time', async () => {
    const prisma = app.get(PrismaService);
    const tenantId = (await admin.agent.get('/auth/me').expect(200)).body.tenant.id as string;
    await expect(asTenant(tenantId, () => serializable(prisma, (tx) => tx.$queryRaw`SELECT pg_sleep(0.3)::text`.then(() => tx.tenant.count()), 100))).rejects.toThrow('This took too long, so nothing was saved');
  });

  it('is renamed and removed while nothing in it is submitted, and leaves the claims', async () => {
    const trip = await create('Tirp');
    const { id } = await file(5, { reportId: trip.id });
    expect((await dev.agent.patch(`/expense-reports/${trip.id}`).send({ title: 'Trip' }).expect(200)).body.title).toBe('Trip');
    for (const title of ['', '  ', '​', 'a\nb', 'x'.repeat(121)]) await dev.agent.post('/expense-reports').send({ title }).expect(400);
    await dev.agent.delete(`/expense-reports/${trip.id}`).expect(204);
    await read(trip.id, dev, 404);
    expect((await dev.agent.get(`/expenses/${id}`).expect(200)).body).toMatchObject({ status: 'DRAFT', report: null });
    const acts = (await admin.agent.get('/audit?kind=claims').expect(200)).body.items as { lines: { entity: string; action: string; label: string; changes: { field: string; from: unknown }[] }[] }[];
    expect(acts[0].lines).toEqual(expect.arrayContaining([expect.objectContaining({ entity: 'ExpenseReport', action: 'DELETED', label: 'Trip (Dev)' })]));
  });

  it('holds fifty claims, and submits them in one go', async () => {
    const big = await create('A busy month');
    const ids: string[] = [];
    for (let i = 0; i < 50; i++) ids.push((await file(1 + i)).id);
    await dev.agent.post(`/expense-reports/${big.id}/expenses`).send({ expenseIds: ids }).expect(200);
    await dev.agent.post('/expenses').send({ expenseDate: today(), merchant: 'One more', amount: 1, categoryId: food, paymentMode: 'CASH', reportId: big.id }).expect(400);
    const extra = await file(1);
    await dev.agent.post(`/expense-reports/${big.id}/expenses`).send({ expenseIds: [extra.id] }).expect(400);
    // Those already in it take no extra room.
    await dev.agent.post(`/expense-reports/${big.id}/expenses`).send({ expenseIds: ids }).expect(200);
    mail.sent.length = 0;
    expect((await submit(big.id)).statuses).toEqual({ SUBMITTED: 50 });
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].text).toContain('and 40 more');
  });

  it('ends in one clear state when two things happen at once', async () => {
    for (let i = 0; i < 4; i++) {
      const trip = await create(`Race ${i}`);
      const claims = [await file(31, { reportId: trip.id }), await file(32, { reportId: trip.id })];
      const loose = await file(33);
      const answers = await Promise.all([
        dev.agent.post(`/expense-reports/${trip.id}/submit`),
        dev.agent.post(`/expense-reports/${trip.id}/submit`),
        dev.agent.delete(`/expense-reports/${trip.id}`),
        dev.agent.patch(`/expenses/${loose.id}`).send({ reportId: trip.id }),
        dev.agent.post('/expenses').send({ expenseDate: today(), merchant: 'New', amount: 1, categoryId: food, paymentMode: 'CASH', reportId: trip.id }),
      ]);
      expect(answers.filter((r) => r.status >= 500).map((r) => r.body as unknown)).toEqual([]);
      const after = await Promise.all(claims.map(async (c) => (await dev.agent.get(`/expenses/${c.id}`).expect(200)).body as Item & { events: { action: string }[] }));
      const times = after.map((e) => e.events.filter((x) => x.action === 'SUBMITTED').length);
      expect([times, after.map((e) => !!e.report)]).toEqual(after[0].status === 'SUBMITTED' ? [[1, 1], [true, true]] : [[0, 0], [false, false]]);
    }
  });
});
