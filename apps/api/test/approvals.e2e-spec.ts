import { INestApplication } from '@nestjs/common';
import { categoryId, createApp, invite, PNG, registerCompany, Session, today } from './helpers';

type Step = { position: number; kind: string; label: string; status: string; note: string | null; approver: { id: string } | null; awaitingRole: string | null };

describe('Multi-level approval routing', () => {
  let app: INestApplication;
  let admin: Session; // ADMIN + FINANCE
  let lead: Session;
  let head: Session;
  let itHead: Session;
  let fin: Session;
  let dev: Session;
  let hardware: string;
  let food: string;
  let engineering: string;

  beforeAll(async () => {
    ({ app } = await createApp());
    admin = await registerCompany(app);
    head = await invite(app, admin, { name: 'Head', managerId: admin.id });
    lead = await invite(app, admin, { name: 'Lead', managerId: head.id });
    itHead = await invite(app, admin, { name: 'IT Head', managerId: admin.id });
    fin = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'], managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    hardware = await categoryId(dev, 'HARDWARE');
    food = await categoryId(dev, 'FOOD_TRANSPORT');
    engineering = (await admin.agent.post('/departments').send({ name: 'Engineering', code: 'ENG' }).expect(201)).body.id;
    await admin.agent.patch(`/departments/${engineering}`).send({ headId: head.id }).expect(200);
    await admin.agent.patch(`/users/${dev.id}`).send({ departmentId: engineering }).expect(200);
  });
  afterAll(() => app.close());

  const claim = async (s: Session, amount: number, category: string, extra: Record<string, unknown> = {}) => {
    const res = await s.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant: 'Croma', amount, categoryId: category, paymentMode: 'CORPORATE_CARD', ...extra })
      .expect(201);
    const id = res.body.id as string;
    if (amount > 500) await s.agent.post(`/expenses/${id}/receipts`).attach('file', PNG, 'r.png').expect(201);
    return id;
  };
  const steps = async (s: Session, id: string) => (await s.agent.get(`/expenses/${id}`).expect(200)).body.approvalSteps as Step[];
  const rule = (body: Record<string, unknown>) => admin.agent.post('/approval-rules').send(body);
  const clearRules = async () => {
    const all = await admin.agent.get('/approval-rules').expect(200);
    for (const r of all.body as { id: string }[]) await admin.agent.delete(`/approval-rules/${r.id}`).expect(204);
  };
  afterEach(clearRules);

  it('with no matching rule, the reporting manager alone approves', async () => {
    const id = await claim(dev, 300, food);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    const chain = await steps(dev, id);
    expect(chain.map((s) => [s.kind, s.status, s.approver?.id])).toEqual([['REPORTING_MANAGER', 'PENDING', lead.id]]);
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    expect((await dev.agent.get(`/expenses/${id}`)).body.status).toBe('APPROVED');
  });

  it('routes hardware over 50,000 through manager, department head, IT head and finance, in order', async () => {
    await rule({
      name: 'Big hardware',
      priority: 10,
      minAmount: 50000,
      categoryId: hardware,
      steps: [{ kind: 'REPORTING_MANAGER' }, { kind: 'DEPARTMENT_HEAD' }, { kind: 'SPECIFIC_USER', userId: itHead.id }, { kind: 'FINANCE' }],
    }).expect(201);
    const id = await claim(dev, 60000, hardware);
    const submitted = await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    expect(submitted.body.events.at(-1).comment).toBe('Routed by the "Big hardware" rule: Reporting manager → Department head → IT Head → Finance\nBreaks a spending rule: ₹60,000.00 is over the limit of ₹25,000.00 for one claim (Laptop and hardware purchases). Ask for approval before you buy.');
    expect((await steps(dev, id)).map((s) => s.status)).toEqual(['PENDING', 'WAITING', 'WAITING', 'WAITING']);

    // Only the current step's approver can act; to anyone else the claim is not visible (404).
    await head.agent.post(`/expenses/${id}/approve`).send({}).expect(404);
    await lead.agent.post(`/expenses/${id}/approve`).send({ comment: 'Needed for the new hire' }).expect(200);
    let now = await dev.agent.get(`/expenses/${id}`).expect(200);
    expect(now.body).toMatchObject({ status: 'SUBMITTED', approver: { id: head.id } });
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(404);
    const headInbox = await head.agent.get('/expenses?view=approvals').expect(200);
    expect(headInbox.body.items.map((e: { id: string }) => e.id)).toContain(id);
    const headNotes = await head.agent.get('/notifications').expect(200);
    expect(headNotes.body.items[0].title).toBe("Dev's expense needs your approval");

    await head.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await itHead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);

    // Finance step: anyone in finance except the filer, shown in their approvals list.
    now = await dev.agent.get(`/expenses/${id}`).expect(200);
    expect(now.body).toMatchObject({ status: 'SUBMITTED', approver: null, awaitingRole: 'FINANCE' });
    const finInbox = await fin.agent.get('/expenses?view=approvals').expect(200);
    expect(finInbox.body.items.map((e: { id: string }) => e.id)).toContain(id);
    expect((await fin.agent.get(`/expenses/${id}`).expect(200)).body.permissions.canDecide).toBe(true);
    await fin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);

    now = await dev.agent.get(`/expenses/${id}`).expect(200);
    expect(now.body.status).toBe('APPROVED');
    expect(now.body.approvalSteps.map((s: Step) => s.status)).toEqual(['APPROVED', 'APPROVED', 'APPROVED', 'APPROVED']);
    const approvals = now.body.events.filter((e: { action: string }) => e.action === 'APPROVED');
    expect(approvals.map((e: { comment: string }) => e.comment)).toEqual([
      'Reporting manager, step 1 of 4: Needed for the new hire',
      'Department head, step 2 of 4',
      'IT Head, step 3 of 4',
      'Finance, step 4 of 4',
    ]);
    // The owner hears once, at the end.
    const devNotes = await dev.agent.get('/notifications').expect(200);
    expect(devNotes.body.items.filter((n: { type: string; link: string }) => n.type === 'EXPENSE_APPROVED' && n.link === `/expenses/${id}`)).toHaveLength(1);
  });

  it('does not apply a rule below its amount, and the lowest priority number wins among matches', async () => {
    await rule({ name: 'Big hardware', priority: 10, minAmount: 50000, categoryId: hardware, steps: [{ kind: 'DEPARTMENT_HEAD' }] }).expect(201);
    const small = await claim(dev, 400, hardware);
    await dev.agent.post(`/expenses/${small}/submit`).expect(200);
    expect((await steps(dev, small)).map((s) => s.kind)).toEqual(['REPORTING_MANAGER']);

    await rule({ name: 'Engineering', priority: 5, departmentId: engineering, steps: [{ kind: 'SPECIFIC_USER', userId: itHead.id }] }).expect(201);
    await rule({ name: 'Off', priority: 1, active: false, steps: [{ kind: 'FINANCE' }] }).expect(201);
    const big = await claim(dev, 70000, hardware);
    await dev.agent.post(`/expenses/${big}/submit`).expect(200);
    expect((await steps(dev, big)).map((s) => s.label)).toEqual(['IT Head']);
  });

  it('skips steps nobody fills, the filer, and repeats, and says why', async () => {
    const project = (await admin.agent.post('/projects').send({ code: 'NOPM', name: 'No PM' }).expect(201)).body.id;
    await rule({
      name: 'Projects',
      priority: 1,
      projectId: project,
      steps: [{ kind: 'PROJECT_MANAGER' }, { kind: 'REPORTING_MANAGER' }, { kind: 'SPECIFIC_USER', userId: lead.id }, { kind: 'SPECIFIC_USER', userId: dev.id }],
    }).expect(201);
    const id = await claim(dev, 200, food, { projectId: project });
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    const chain = await steps(dev, id);
    expect(chain.map((s) => [s.status, s.note])).toEqual([
      ['SKIPPED', 'Project NOPM has no manager'],
      ['PENDING', null],
      ['SKIPPED', 'Lead already approves an earlier step'],
      ['SKIPPED', 'Dev filed this claim'],
    ]);
    // One real step, so the history does not number it.
    const done = await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    expect(done.body.status).toBe('APPROVED');
    expect(done.body.events.at(-1).comment).toBeNull();
  });

  it('refuses to submit when every step of the matching rule is skipped', async () => {
    await rule({ name: 'Head only', priority: 1, categoryId: food, steps: [{ kind: 'PROJECT_MANAGER' }] }).expect(201);
    const id = await claim(dev, 100, food);
    const res = await dev.agent.post(`/expenses/${id}/submit`).expect(400);
    expect(res.body.message).toContain('"Head only" rule: The claim has no project');
  });

  it('sending back at a later step ends the chain; resubmitting starts a fresh one', async () => {
    await rule({ name: 'Two step', priority: 1, categoryId: food, steps: [{ kind: 'REPORTING_MANAGER' }, { kind: 'DEPARTMENT_HEAD' }] }).expect(201);
    const id = await claim(dev, 100, food);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await head.agent.post(`/expenses/${id}/send-back`).send({ comment: 'Wrong department' }).expect(200);
    const back = await dev.agent.get(`/expenses/${id}`).expect(200);
    expect(back.body.status).toBe('SENT_BACK');
    expect(back.body.approvalSteps.map((s: Step) => s.status)).toEqual(['APPROVED', 'SENT_BACK']);

    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    expect((await steps(dev, id)).map((s) => s.status)).toEqual(['PENDING', 'WAITING']);
    await head.agent.post(`/expenses/${id}/approve`).send({}).expect(404);
  });

  it('deactivating someone moves their later steps, not only their current ones', async () => {
    const deputy = await invite(app, admin, { name: 'Deputy', managerId: admin.id });
    await rule({
      name: 'Deputy check',
      priority: 1,
      categoryId: food,
      steps: [{ kind: 'REPORTING_MANAGER' }, { kind: 'SPECIFIC_USER', userId: deputy.id }],
    }).expect(201);
    const id = await claim(dev, 100, food);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    await admin.agent.post(`/users/${deputy.id}/deactivate`).expect(200);
    const chain = await steps(dev, id);
    expect(chain[1]).toMatchObject({ status: 'WAITING', approver: { id: admin.id }, note: 'Moved from Deputy, who was deactivated' });
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
  });

  it('nobody approves a claim twice: an earlier approver cannot take the finance step', async () => {
    // Admin holds Finance and is also named at step 2.
    await rule({
      name: 'Admin then finance',
      priority: 1,
      categoryId: food,
      steps: [{ kind: 'REPORTING_MANAGER' }, { kind: 'SPECIFIC_USER', userId: admin.id }, { kind: 'FINANCE' }],
    }).expect(201);
    const id = await claim(dev, 100, food);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    expect((await admin.agent.get(`/expenses/${id}`).expect(200)).body.permissions.canDecide).toBe(false);
    const inbox = await admin.agent.get('/expenses?view=approvals').expect(200);
    expect(inbox.body.items.map((e: { id: string }) => e.id)).not.toContain(id);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(403);
    await fin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
  });

  it('refuses to leave a claim at a finance step with nobody in finance able to decide it', async () => {
    await rule({ name: 'Finance only', priority: 1, categoryId: food, steps: [{ kind: 'FINANCE' }] }).expect(201);
    // Fin files; admin is then the only other finance user.
    await admin.agent.patch(`/users/${fin.id}`).send({ managerId: admin.id }).expect(200);
    const id = await claim(fin, 100, food);
    await fin.agent.post(`/expenses/${id}/submit`).expect(200);
    const spare = await invite(app, admin, { name: 'Spare', roles: ['FINANCE'], managerId: admin.id });
    // With Spare and admin able to decide, Spare may leave finance.
    await admin.agent.patch(`/users/${spare.id}`).send({ roles: ['EMPLOYEE'] }).expect(200);
    // Admin is now the only one: admin cannot drop Finance.
    const refused = await admin.agent.patch(`/users/${admin.id}`).send({ roles: ['ADMIN', 'EMPLOYEE'] }).expect(409);
    expect(refused.body.message).toMatch(/need finance approval/);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
  });

  it('nobody takes a finance step when a later step is theirs by name', async () => {
    await rule({ name: 'Finance then admin', priority: 1, categoryId: food, steps: [{ kind: 'FINANCE' }, { kind: 'SPECIFIC_USER', userId: admin.id }] }).expect(201);
    const id = await claim(dev, 100, food);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(403);
    await fin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
  });

  it('skips a finance step it cannot fill with a different person', async () => {
    await rule({ name: 'Three finance', priority: 1, categoryId: food, steps: [{ kind: 'FINANCE' }, { kind: 'FINANCE' }, { kind: 'FINANCE' }] }).expect(201);
    const id = await claim(dev, 100, food);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    // Only Admin and Fin hold Finance.
    expect((await steps(dev, id)).map((s) => s.status)).toEqual(['PENDING', 'WAITING', 'SKIPPED']);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await fin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    expect((await dev.agent.get(`/expenses/${id}`).expect(200)).body.status).toBe('APPROVED');
  });

  it('refuses a deactivation that would move a step to the person a later finance step needs', async () => {
    const solo = await registerCompany(app, 'Solo Finance');
    const boss = await invite(app, solo, { name: 'Boss', managerId: solo.id });
    const staff = await invite(app, solo, { name: 'Staff', managerId: boss.id });
    const cat = await categoryId(staff, 'FOOD_TRANSPORT');
    await solo.agent
      .post('/approval-rules')
      .send({ name: 'Manager then finance', priority: 1, steps: [{ kind: 'REPORTING_MANAGER' }, { kind: 'FINANCE' }] })
      .expect(201);
    const id = await claim(staff, 100, cat);
    await staff.agent.post(`/expenses/${id}/submit`).expect(200);
    const refused = await solo.agent.post(`/users/${boss.id}/deactivate`).expect(409);
    expect(refused.body.message).toMatch(/need finance approval/);
    expect((await steps(staff, id))[0].approver?.id).toBe(boss.id);
  });

  it('refuses a deactivation that would give one person two steps of the same chain', async () => {
    const reviewer = await invite(app, admin, { name: 'Reviewer', managerId: lead.id });
    await rule({
      name: 'Lead then reviewer',
      priority: 1,
      categoryId: food,
      steps: [{ kind: 'REPORTING_MANAGER' }, { kind: 'SPECIFIC_USER', userId: reviewer.id }],
    }).expect(201);
    const id = await claim(dev, 100, food);
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    const refused = await admin.agent.post(`/users/${reviewer.id}/deactivate`).expect(409);
    expect(refused.body.message).toMatch(/would skip a level of review/);
  });

  it('only admins manage rules, and rules are validated', async () => {
    await dev.agent.post('/approval-rules').send({ name: 'x', priority: 1, steps: [{ kind: 'FINANCE' }] }).expect(403);
    await dev.agent.get('/approval-rules').expect(403);
    await rule({ name: 'x', priority: 1, steps: [] }).expect(400);
    await rule({ name: 'x', priority: 1, steps: [{ kind: 'SPECIFIC_USER' }] }).expect(400);
    await rule({ name: 'x', priority: 1, steps: [{ kind: 'FINANCE', userId: lead.id }] }).expect(400);
    await rule({ name: 'x', priority: 1, categoryId: '00000000-0000-4000-8000-000000000000', steps: [{ kind: 'FINANCE' }] }).expect(400);
    const created = await rule({ name: 'Edit me', priority: 3, steps: [{ kind: 'FINANCE' }] }).expect(201);
    const edited = await admin.agent
      .patch(`/approval-rules/${created.body.id}`)
      .send({ priority: 4, steps: [{ kind: 'DEPARTMENT_HEAD' }, { kind: 'FINANCE' }] })
      .expect(200);
    expect(edited.body.priority).toBe(4);
    expect(edited.body.steps.map((s: { kind: string }) => s.kind)).toEqual(['DEPARTMENT_HEAD', 'FINANCE']);
  });
});
