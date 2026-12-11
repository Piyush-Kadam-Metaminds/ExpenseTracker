import { INestApplication } from '@nestjs/common';
import { createApp, categoryId, invite, PNG, registerCompany, Session, today } from './helpers';

describe('Expense loop: draft → submit → approve → pay', () => {
  let app: INestApplication;
  let admin: Session; // ADMIN + FINANCE
  let lead: Session;
  let dev: Session;
  let peer: Session;
  let travel: string;
  let food: string;

  beforeAll(async () => {
    ({ app } = await createApp());
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    peer = await invite(app, admin, { name: 'Peer', managerId: lead.id });
    travel = await categoryId(dev, 'TRAVEL');
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());

  const newExpense = (s: Session, overrides: Record<string, unknown> = {}) =>
    s.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant: 'IndiGo', amount: 1200.5, categoryId: travel, paymentMode: 'UPI', ...overrides });

  it('runs the full loop and records every step in the history', async () => {
    const created = await newExpense(dev).expect(201);
    const id = created.body.id as string;
    expect(created.body).toMatchObject({ status: 'DRAFT', amount: '1200.5', currency: 'INR' });
    expect(created.body.permissions.canEdit).toBe(true);

    // Over the category's receipt limit (500): a receipt is required.
    const noReceipt = await dev.agent.post(`/expenses/${id}/submit`).expect(400);
    expect(noReceipt.body.message).toMatch(/receipt is required/);

    await dev.agent.post(`/expenses/${id}/receipts`).attach('file', Buffer.from('just text'), 'notes.png').expect(400);
    const receipt = await dev.agent.post(`/expenses/${id}/receipts`).attach('file', PNG, '..\\..\\ev<i>l.png').expect(201);
    expect(receipt.body).toMatchObject({ mimeType: 'image/png', fileName: 'evil.png' });

    const submitted = await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    expect(submitted.body).toMatchObject({ status: 'SUBMITTED', approver: { id: lead.id } });

    // Locked once submitted.
    await dev.agent.patch(`/expenses/${id}`).send({ amount: 10 }).expect(409);
    await dev.agent.post(`/expenses/${id}/receipts`).attach('file', PNG, 'more.png').expect(409);
    await dev.agent.delete(`/expenses/${id}`).expect(409);

    const queue = await lead.agent.get('/expenses?view=approvals').expect(200);
    expect(queue.body.items.map((e: { id: string }) => e.id)).toContain(id);

    // The approver can open the receipt; a colleague cannot even see the expense.
    const file = await lead.agent.get(`/receipts/${receipt.body.id}/file`).expect(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    await peer.agent.get(`/expenses/${id}`).expect(404);
    await peer.agent.get(`/receipts/${receipt.body.id}/file`).expect(404);
    await peer.agent.post(`/expenses/${id}/approve`).send({}).expect(404);

    // Send back needs a comment; the owner fixes and resubmits.
    await lead.agent.post(`/expenses/${id}/send-back`).send({}).expect(400);
    await lead.agent.post(`/expenses/${id}/send-back`).send({ comment: 'Add the trip purpose' }).expect(200);
    // Reviewed claims keep their history: a sent-back expense cannot be deleted.
    await dev.agent.delete(`/expenses/${id}`).expect(409);
    await dev.agent.patch(`/expenses/${id}`).send({ description: 'Client visit, Pune' }).expect(200);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);

    const approved = await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    expect(approved.body.status).toBe('APPROVED');
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(409);

    // Finance: approver cannot pay; finance pays with a reference.
    await lead.agent.post(`/expenses/${id}/pay`).send({ paymentReference: 'X' }).expect(403);
    const financeQueue = await admin.agent.get('/expenses?view=finance').expect(200);
    expect(financeQueue.body.items.map((e: { id: string }) => e.id)).toContain(id);
    await admin.agent.post(`/expenses/${id}/pay`).send({}).expect(400);
    await admin.agent.post(`/expenses/${id}/schedule`).send({}).expect(200);
    const paid = await admin.agent.post(`/expenses/${id}/pay`).send({ paymentReference: 'NEFT-123' }).expect(200);
    expect(paid.body).toMatchObject({ status: 'PAID', paymentReference: 'NEFT-123' });

    expect(paid.body.events.map((e: { action: string }) => e.action)).toEqual([
      'CREATED',
      'RECEIPT_ADDED',
      'SUBMITTED',
      'SENT_BACK',
      'UPDATED',
      'SUBMITTED',
      'APPROVED',
      'SCHEDULED',
      'PAID',
    ]);
    expect(paid.body.events[3].comment).toBe('Add the trip purpose');
  });

  it('nobody approves or pays their own expense', async () => {
    // Lead reports to admin, so admin is the approver; admin then cannot pay their own claim.
    const mine = await newExpense(admin, { amount: 100, categoryId: food }).expect(201);
    await admin.agent.post(`/expenses/${mine.body.id}/submit`).expect(400); // admin has no manager

    const leadExp = await newExpense(lead, { amount: 100, categoryId: food }).expect(201);
    await lead.agent.post(`/expenses/${leadExp.body.id}/submit`).expect(200);
    await lead.agent.post(`/expenses/${leadExp.body.id}/approve`).send({}).expect(403);
    await admin.agent.post(`/expenses/${leadExp.body.id}/approve`).send({}).expect(200);
    await lead.agent.post(`/expenses/${leadExp.body.id}/pay`).send({ paymentReference: 'R' }).expect(403);
  });

  it('rejects with a mandatory comment, and a rejected expense is closed', async () => {
    const exp = await newExpense(dev, { amount: 300, categoryId: food }).expect(201);
    await dev.agent.post(`/expenses/${exp.body.id}/submit`).expect(200);
    await lead.agent.post(`/expenses/${exp.body.id}/reject`).send({ comment: '  ' }).expect(400);
    await lead.agent.post(`/expenses/${exp.body.id}/reject`).send({ comment: 'Personal expense' }).expect(200);
    await dev.agent.patch(`/expenses/${exp.body.id}`).send({ amount: 1 }).expect(409);
    await dev.agent.post(`/expenses/${exp.body.id}/submit`).expect(409);
  });

  it('validates amounts and dates', async () => {
    await newExpense(dev, { amount: 0 }).expect(400);
    await newExpense(dev, { amount: 10.123 }).expect(400);
    await newExpense(dev, { amount: '100' }).expect(400);
    await newExpense(dev, { expenseDate: '2026-02-30' }).expect(400);
    await newExpense(dev, { expenseDate: '2999-01-01' }).expect(400);
  });

  it('lets the owner delete a draft and its receipts', async () => {
    const exp = await newExpense(dev, { amount: 50, categoryId: food }).expect(201);
    const r = await dev.agent.post(`/expenses/${exp.body.id}/receipts`).attach('file', PNG, 'r.png').expect(201);
    await dev.agent.delete(`/expenses/${exp.body.id}`).expect(204);
    await dev.agent.get(`/expenses/${exp.body.id}`).expect(404);
    await dev.agent.get(`/receipts/${r.body.id}/file`).expect(404);
  });

  it('an auditor-only user can read every expense but cannot file or change one', async () => {
    // Starts as an employee with a draft, then is moved to Auditor only.
    const auditor = await invite(app, admin, { name: 'Auditor', roles: ['EMPLOYEE'], managerId: lead.id });
    const own = await newExpense(auditor, { amount: 10, categoryId: food }).expect(201);
    const receipt = await auditor.agent.post(`/expenses/${own.body.id}/receipts`).attach('file', PNG, 'r.png').expect(201);
    await admin.agent.patch(`/users/${auditor.id}`).send({ roles: ['AUDITOR'] }).expect(200);

    await newExpense(auditor, { amount: 10, categoryId: food }).expect(403);
    await auditor.agent.patch(`/expenses/${own.body.id}`).send({ merchant: 'x' }).expect(403);
    await auditor.agent.post(`/expenses/${own.body.id}/receipts`).attach('file', PNG, 'r.png').expect(403);
    await auditor.agent.delete(`/receipts/${receipt.body.id}`).expect(403);
    await auditor.agent.post(`/expenses/${own.body.id}/submit`).expect(403);
    await auditor.agent.delete(`/expenses/${own.body.id}`).expect(403);
    const mine = await auditor.agent.get(`/expenses/${own.body.id}`).expect(200);
    expect(mine.body.permissions.canEdit).toBe(false);

    // Reads someone else's expense in any status.
    const other = await newExpense(peer, { amount: 15, categoryId: food }).expect(201);
    await auditor.agent.get(`/expenses/${other.body.id}`).expect(200);
  });

  it('pages long lists with limit and offset and reports the total', async () => {
    for (const amount of [11, 12, 13]) await newExpense(peer, { amount, categoryId: food }).expect(201);
    const first = await peer.agent.get('/expenses?view=mine&limit=2&offset=0').expect(200);
    const second = await peer.agent.get('/expenses?view=mine&limit=2&offset=2').expect(200);
    const all = await peer.agent.get('/expenses?view=mine&limit=100&offset=0').expect(200);
    expect(first.body.items).toHaveLength(2);
    expect(first.body.total).toBe(all.body.items.length);
    // Pages are disjoint and line up with the full list in order.
    const paged = [...first.body.items, ...second.body.items].map((e: { id: string }) => e.id);
    expect(new Set(paged).size).toBe(paged.length);
    expect(paged).toEqual(all.body.items.slice(0, paged.length).map((e: { id: string }) => e.id));
  });

  it('employees cannot open the finance queue', async () => {
    await dev.agent.get('/expenses?view=finance').expect(403);
  });

  it('editing keeps a project that was closed after the expense was filed', async () => {
    const proj = await admin.agent.post('/projects').send({ code: 'OLD', name: 'Old project' }).expect(201);
    const exp = await newExpense(dev, { amount: 40, categoryId: food, projectId: proj.body.id }).expect(201);
    await admin.agent.patch(`/projects/${proj.body.id}`).send({ active: false }).expect(200);
    await dev.agent.patch(`/expenses/${exp.body.id}`).send({ merchant: 'Renamed', projectId: proj.body.id }).expect(200);
    await newExpense(dev, { amount: 40, categoryId: food, projectId: proj.body.id }).expect(400);
  });

  it('deactivation never strands an expense without an approver', async () => {
    // Cycle: boss reports to mid, mid reports to boss. Mid's pending item from boss cannot go back to boss.
    const boss = await invite(app, admin, { name: 'Boss' });
    const mid = await invite(app, admin, { name: 'Mid', managerId: boss.id });
    await admin.agent.patch(`/users/${boss.id}`).send({ managerId: mid.id }).expect(200);
    const exp = await newExpense(boss, { amount: 70, categoryId: food }).expect(201);
    await boss.agent.post(`/expenses/${exp.body.id}/submit`).expect(200);
    const refused = await admin.agent.post(`/users/${mid.id}/deactivate`).expect(409);
    expect(refused.body.message).toMatch(/cannot approve their own claim/);

    // Mid's manager is already deactivated: refuse rather than hand approvals to them.
    await admin.agent.patch(`/users/${boss.id}`).send({ managerId: null }).expect(200);
    await admin.agent.post(`/expenses/${exp.body.id}/approve`).send({}).expect(403); // still waits on mid
    const helper = await invite(app, admin, { name: 'Helper' });
    const x = await invite(app, admin, { name: 'X', managerId: helper.id });
    await admin.agent.patch(`/users/${helper.id}`).send({ managerId: mid.id }).expect(200);
    const xExp = await newExpense(x, { amount: 10, categoryId: food }).expect(201);
    await x.agent.post(`/expenses/${xExp.body.id}/submit`).expect(200);
    await mid.agent.post(`/expenses/${exp.body.id}/approve`).send({}).expect(200);
    await admin.agent.post(`/users/${mid.id}/deactivate`).expect(200);
    await admin.agent.post(`/users/${helper.id}/deactivate`).expect(409);
  });

  it('deactivating an approver moves their pending approvals to their own manager', async () => {
    const exp = await newExpense(peer, { amount: 80, categoryId: food }).expect(201);
    await peer.agent.post(`/expenses/${exp.body.id}/submit`).expect(200);
    await admin.agent.post(`/users/${lead.id}/deactivate`).expect(200);
    const after = await admin.agent.get(`/expenses/${exp.body.id}`).expect(200);
    expect(after.body.approver.id).toBe(admin.id);
    await admin.agent.post(`/expenses/${exp.body.id}/approve`).send({}).expect(200);
  });
});
