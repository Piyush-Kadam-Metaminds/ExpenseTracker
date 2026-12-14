import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { categoryId, createApp, invite, registerCompany, Session, signInAgain, today } from './helpers';

const plus = (days: number) => {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

describe('Approval delegation', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session; // ADMIN + FINANCE
  let lead: Session & { email: string };
  let cover: Session & { email: string };
  let dev: Session;
  let food: string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    cover = await invite(app, admin, { name: 'Cover', managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());
  afterEach(async () => {
    await prisma.delegation.deleteMany({});
    await prisma.approvalRule.deleteMany({});
  });

  const submitted = async (s: Session) => {
    const res = await s.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant: 'Cafe', amount: 100, categoryId: food, paymentMode: 'CASH' })
      .expect(201);
    await s.agent.post(`/expenses/${res.body.id}/submit`).expect(200);
    return res.body.id as string;
  };
  const delegate = (from: Session, to: Session, startDate = today(), endDate = plus(5)) =>
    from.agent.post('/delegations').send({ delegateId: to.id, startDate, endDate });
  const inbox = async (s: Session) =>
    ((await s.agent.get('/expenses?view=approvals').expect(200)).body.items as { id: string }[]).map((e) => e.id);
  const rule = (steps: Record<string, unknown>[]) =>
    admin.agent.post('/approval-rules').send({ name: 'Chain', priority: 1, categoryId: food, steps }).expect(201);

  it('lets the delegate decide claims already waiting and new ones, and records who they acted for', async () => {
    const before = await submitted(dev);
    await cover.agent.get(`/expenses/${before}`).expect(404);
    expect((await cover.agent.get('/auth/me').expect(200)).body.approves).toBe(false);

    await delegate(lead, cover).expect(201);
    const after = await submitted(dev);
    expect((await cover.agent.get('/auth/me').expect(200)).body.approves).toBe(true);
    expect(await inbox(cover)).toEqual(expect.arrayContaining([before, after]));
    const seen = await cover.agent.get(`/expenses/${before}`).expect(200);
    expect(seen.body.permissions.canDecide).toBe(true);
    expect(seen.body.coveredBy).toEqual({ id: cover.id, name: 'Cover', until: plus(5) });
    const told = await cover.agent.get('/notifications').expect(200);
    const notice = told.body.items.find((n: { link: string }) => n.link === `/expenses/${after}`);
    expect(notice.body).toContain('You are covering approvals for Lead.');

    const done = await cover.agent.post(`/expenses/${before}/approve`).send({ comment: 'ok' }).expect(200);
    expect(done.body.status).toBe('APPROVED');
    expect(done.body.approvalSteps[0]).toMatchObject({ approver: { id: lead.id }, decidedBy: { id: cover.id }, status: 'APPROVED' });
    expect(done.body.events.at(-1)).toMatchObject({ actor: { id: cover.id }, comment: 'on behalf of Lead: ok' });
    // The person away can still act.
    await lead.agent.post(`/expenses/${after}/approve`).send({}).expect(200);
  });

  it('gives no access before it starts, after it ends or once cancelled', async () => {
    const id = await submitted(dev);
    const future = await delegate(lead, cover, plus(1), plus(3)).expect(201);
    await cover.agent.post(`/expenses/${id}/approve`).send({}).expect(404);
    await lead.agent.delete(`/delegations/${future.body.id}`).expect(204);

    const now = await delegate(lead, cover).expect(201);
    await cover.agent.get(`/expenses/${id}`).expect(200);
    await prisma.delegation.update({
      where: { id: now.body.id },
      data: { startDate: new Date(`${plus(-3)}T00:00:00Z`), endDate: new Date(`${plus(-1)}T00:00:00Z`) },
    });
    await cover.agent.get(`/expenses/${id}`).expect(404);
    expect(await inbox(cover)).not.toContain(id);

    const again = await delegate(lead, cover).expect(201);
    await cover.agent.delete(`/delegations/${again.body.id}`).expect(403);
    await lead.agent.delete(`/delegations/${again.body.id}`).expect(204);
    await cover.agent.post(`/expenses/${id}/approve`).send({}).expect(404);
    await lead.agent.delete(`/delegations/${again.body.id}`).expect(409);
  });

  it('never lets the delegate decide their own claim', async () => {
    await delegate(lead, dev).expect(201);
    const id = await submitted(dev);
    expect(await inbox(dev)).not.toContain(id);
    const own = await dev.agent.get(`/expenses/${id}`).expect(200);
    expect(own.body.permissions.canDecide).toBe(false);
    expect(own.body.coveredBy).toBeNull();
    await dev.agent.post(`/expenses/${id}/approve`).send({}).expect(403);
  });

  it('never lets one person approve two steps of a claim', async () => {
    // Cover is named at step 2, so cannot also stand in at step 1.
    await rule([{ kind: 'REPORTING_MANAGER' }, { kind: 'SPECIFIC_USER', userId: cover.id }]);
    await delegate(lead, cover).expect(201);
    const id = await submitted(dev);
    expect(await inbox(cover)).not.toContain(id);
    const refused = await cover.agent.post(`/expenses/${id}/approve`).send({}).expect(403);
    expect(refused.body.message).toMatch(/another step of this claim/);
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await cover.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
  });

  it('does not let the last eligible finance person use themselves up as a delegate', async () => {
    await rule([{ kind: 'REPORTING_MANAGER' }, { kind: 'FINANCE' }]);
    await delegate(lead, admin).expect(201);
    const id = await submitted(dev);
    const refused = await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(403);
    expect(refused.body.message).toMatch(/needed for a finance step/);
    // The later finance step also keeps the admin from dropping Finance.
    await admin.agent.patch(`/users/${admin.id}`).send({ roles: ['ADMIN', 'EMPLOYEE'] }).expect(409);
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
  });

  it('lets a finance delegate approve when the person away can take the finance step', async () => {
    await admin.agent.patch(`/users/${lead.id}`).send({ roles: ['MANAGER', 'FINANCE'] }).expect(200);
    await signInAgain(app, lead, ['FINANCE']);
    await rule([{ kind: 'REPORTING_MANAGER' }, { kind: 'FINANCE' }]);
    await delegate(lead, admin).expect(201);
    const id = await submitted(dev);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(403);
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await admin.agent.patch(`/users/${lead.id}`).send({ roles: ['MANAGER'] }).expect(200);
  });

  it('counts every finance step still to come, not just one', async () => {
    await admin.agent.patch(`/users/${cover.id}`).send({ roles: ['EMPLOYEE', 'FINANCE'] }).expect(200);
    await signInAgain(app, cover, ['FINANCE']);
    await rule([{ kind: 'REPORTING_MANAGER' }, { kind: 'FINANCE' }, { kind: 'FINANCE' }]);
    await delegate(lead, cover).expect(201);
    const id = await submitted(dev); // needs both Admin and Cover for finance
    await cover.agent.post(`/expenses/${id}/approve`).send({}).expect(403);
    await admin.agent.patch(`/users/${cover.id}`).send({ roles: ['EMPLOYEE'] }).expect(409);
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await admin.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await cover.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await admin.agent.patch(`/users/${cover.id}`).send({ roles: ['EMPLOYEE'] }).expect(200);
  });

  it('stops counting someone as cover once they become a read-only auditor', async () => {
    const temp = await invite(app, admin, { name: 'Temp Auditor', managerId: admin.id });
    await delegate(lead, temp).expect(201);
    const id = await submitted(dev);
    expect((await dev.agent.get(`/expenses/${id}`).expect(200)).body.coveredBy.id).toBe(temp.id);
    await admin.agent.patch(`/users/${temp.id}`).send({ roles: ['AUDITOR'] }).expect(200);
    expect((await dev.agent.get(`/expenses/${id}`).expect(200)).body.coveredBy).toBeNull();
    await temp.agent.post(`/expenses/${id}/approve`).send({}).expect(403);
  });

  it('warns the people someone covers when that person goes away too', async () => {
    await delegate(lead, cover).expect(201);
    await delegate(cover, dev, plus(1), plus(2)).expect(201);
    const told = await lead.agent.get('/notifications').expect(200);
    expect(told.body.items[0].title).toBe('Cover will also be away while covering your approvals');
  });

  it('is not passed on to the delegate of a delegate', async () => {
    const third = await invite(app, admin, { name: 'Third', managerId: admin.id });
    await delegate(cover, third, today(), today()).expect(201);
    const id = await submitted(dev);
    // Arranged directly: the API refuses a delegate who is away on the same days.
    await prisma.delegation.create({
      data: {
        tenantId: (await prisma.user.findUniqueOrThrow({ where: { id: lead.id } })).tenantId,
        delegatorId: lead.id,
        delegateId: cover.id,
        startDate: new Date(`${today()}T00:00:00Z`),
        endDate: new Date(`${today()}T00:00:00Z`),
      },
    });
    await cover.agent.get(`/expenses/${id}`).expect(200);
    await third.agent.get(`/expenses/${id}`).expect(404);
  });

  it('validates people and dates, and refuses overlaps', async () => {
    await delegate(lead, lead).expect(400);
    await delegate(lead, cover, plus(-1), plus(1)).expect(400);
    await delegate(lead, cover, plus(3), plus(2)).expect(400);
    await delegate(lead, cover, '2027-02-30', '2027-03-02').expect(400);
    const auditor = await invite(app, admin, { name: 'Audit', roles: ['AUDITOR'] });
    await delegate(lead, auditor).expect(400);
    await auditor.agent.post('/delegations').send({ delegateId: cover.id, startDate: today(), endDate: today() }).expect(403);

    await delegate(lead, cover, plus(2), plus(4)).expect(201);
    await delegate(lead, dev, plus(4), plus(6)).expect(409);
    const away = await delegate(dev, lead, plus(3), plus(3)).expect(409);
    expect(away.body.message).toMatch(/has delegated their own approvals/);
    await delegate(lead, cover, plus(5), plus(6)).expect(201);
  });

  it('lets an admin set it up for someone else, and nobody else', async () => {
    const body = { delegatorId: lead.id, delegateId: cover.id, startDate: today(), endDate: today() };
    await dev.agent.post('/delegations').send(body).expect(403);
    const made = await admin.agent.post('/delegations').send(body).expect(201);
    const told = await lead.agent.get('/notifications').expect(200);
    expect(told.body.items[0]).toMatchObject({ type: 'DELEGATION_CHANGED', title: 'Cover is covering your approvals' });
    expect((await lead.agent.get('/delegations').expect(200)).body).toHaveLength(1);
    expect((await dev.agent.get('/delegations').expect(200)).body).toHaveLength(0);
    await dev.agent.get('/delegations?scope=all').expect(403);
    expect((await admin.agent.get('/delegations?scope=all').expect(200)).body).toHaveLength(1);
    await dev.agent.delete(`/delegations/${made.body.id}`).expect(404);

    const other = await registerCompany(app, 'Other Co');
    await other.agent.delete(`/delegations/${made.body.id}`).expect(404);
    await other.agent.post('/delegations').send(body).expect(400);
  });

  it('tells the delegate when a deactivation moves claims to the person they cover', async () => {
    const boss = await invite(app, admin, { name: 'Boss', managerId: lead.id });
    const staff = await invite(app, admin, { name: 'Staff', managerId: boss.id });
    await submitted(staff);
    await delegate(lead, cover).expect(201);
    await admin.agent.post(`/users/${boss.id}/deactivate`).expect(200);
    const told = await cover.agent.get('/notifications').expect(200);
    expect(told.body.items[0].title).toBe('1 approval moved to Lead, whom you are covering');
  });

  it('ends when either person is deactivated, and tells the other', async () => {
    const temp = await invite(app, admin, { name: 'Temp', managerId: admin.id });
    await delegate(lead, temp).expect(201);
    await admin.agent.post(`/users/${temp.id}/deactivate`).expect(200);
    expect((await lead.agent.get('/delegations').expect(200)).body).toHaveLength(0);
    const told = await lead.agent.get('/notifications').expect(200);
    expect(told.body.items[0].title).toBe('Temp no longer covers your approvals');
  });
});
