import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service';
import { createTransport } from 'nodemailer';
import { Mail, MailService, withSmtpDefaults } from '../src/notifications/mail.service';
import { PrismaClient } from '@prisma/client';
import { categoryId, createApp, invite, PASSWORD, registerCompany, Session, today, uniqueEmail } from './helpers';

const NEW_PASSWORD = 'a-brand-new-passphrase';

describe('Notifications, invite emails and password reset', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let mail: MailService;
  let admin: Session;
  let lead: Session & { email: string };
  let dev: Session & { email: string };
  let food: string;

  const mailTo = (email: string) => mail.sent.filter((m) => m.to === email);
  const resetDone = () => app.get(AuthService).lastReset;
  const tokenIn = (m: Mail) => /token=([^\s"&]+)/.exec(m.text)![1];

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    mail = app.get(MailService);
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());

  const newExpense = (s: Session, merchant = 'Swiggy') =>
    s.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant, amount: 300, categoryId: food, paymentMode: 'UPI' })
      .expect(201);

  it('gives the mail connection a pool and timeouts, unless the URL sets its own', () => {
    const transport = createTransport(withSmtpDefaults('smtp://user:p%40ss@mail.test:2525?maxConnections=2'));
    expect(transport.options).toMatchObject({
      host: 'mail.test',
      port: 2525,
      auth: { user: 'user', pass: 'p@ss' },
      pool: true,
      maxConnections: 2,
      connectionTimeout: 10_000,
      socketTimeout: 30_000,
    });
    transport.close();
  });

  it('emails the invite link, and the emailed link works', async () => {
    const email = uniqueEmail('newbie');
    const created = await admin.agent.post('/users').send({ name: 'Newbie', email }).expect(201);
    const [sent] = mailTo(email);
    expect(sent.subject).toMatch(/invited/);
    expect(sent.text).toContain(created.body.inviteUrl);
    await request(app.getHttpServer()).post('/auth/accept-invite').send({ token: decodeURIComponent(tokenIn(sent)), password: PASSWORD }).expect(200);
  });

  it('notifies the approver on submit and the owner on every decision, never the person who acted', async () => {
    const exp = await newExpense(dev, '<b>Swiggy</b>');
    const id = exp.body.id as string;
    mail.sent.length = 0;

    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    const forLead = await lead.agent.get('/notifications').expect(200);
    expect(forLead.body.items[0]).toMatchObject({ type: 'EXPENSE_SUBMITTED', link: `/expenses/${id}`, readAt: null });
    expect(forLead.body.unread).toBe(1);
    expect(mailTo(lead.email)).toHaveLength(1);
    // User text is escaped in the HTML email.
    expect(mailTo(lead.email)[0].html).toContain('&lt;b&gt;Swiggy&lt;/b&gt;');
    expect(mailTo(dev.email)).toHaveLength(0);

    await lead.agent.post(`/expenses/${id}/send-back`).send({ comment: 'Add the client name' }).expect(200);
    const sentBack = await dev.agent.get('/notifications').expect(200);
    expect(sentBack.body.items[0].type).toBe('EXPENSE_SENT_BACK');
    expect(sentBack.body.items[0].body).toContain('Add the client name');

    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    await admin.agent.post(`/expenses/${id}/pay`).send({ paymentReference: 'UTR-42' }).expect(200);

    const all = await dev.agent.get('/notifications').expect(200);
    expect(all.body.items.map((n: { type: string }) => n.type)).toEqual(['EXPENSE_PAID', 'EXPENSE_APPROVED', 'EXPENSE_SENT_BACK']);
    expect(all.body.items[0].body).toContain('UTR-42');
    // Lead acted on approve, so lead got only the two submit notices.
    const leadAll = await lead.agent.get('/notifications').expect(200);
    expect(leadAll.body.items.map((n: { type: string }) => n.type)).toEqual(['EXPENSE_SUBMITTED', 'EXPENSE_SUBMITTED']);
  });

  it('marks notifications read, one or all, and only your own', async () => {
    const list = await dev.agent.get('/notifications?unread=true').expect(200);
    expect(list.body.unread).toBeGreaterThan(1);
    const first = list.body.items[0].id as string;

    await lead.agent.post(`/notifications/${first}/read`).expect(404);
    await dev.agent.post(`/notifications/${first}/read`).expect(204);
    await dev.agent.post(`/notifications/${first}/read`).expect(204);
    const after = await dev.agent.get('/notifications/unread-count').expect(200);
    expect(after.body.unread).toBe(list.body.unread - 1);

    await dev.agent.post('/notifications/read-all').expect(204);
    expect((await dev.agent.get('/notifications/unread-count').expect(200)).body.unread).toBe(0);
  });

  it('does not notify the admin about approvals they moved to themselves', async () => {
    const mid = await invite(app, admin, { name: 'Mid2', managerId: admin.id });
    const junior = await invite(app, admin, { name: 'Junior2', managerId: mid.id });
    const exp = await newExpense(junior);
    await junior.agent.post(`/expenses/${exp.body.id}/submit`).expect(200);
    await admin.agent.post(`/users/${mid.id}/deactivate`).expect(200);
    const mine = await admin.agent.get('/notifications').expect(200);
    expect(mine.body.items.some((n: { type: string }) => n.type === 'APPROVALS_REASSIGNED')).toBe(false);
  });

  it('tells the new approver when approvals move to them', async () => {
    const mid = await invite(app, admin, { name: 'Mid', managerId: lead.id });
    const junior = await invite(app, admin, { name: 'Junior', managerId: mid.id });
    const exp = await newExpense(junior);
    await junior.agent.post(`/expenses/${exp.body.id}/submit`).expect(200);
    await admin.agent.post(`/users/${mid.id}/deactivate`).expect(200);
    const forLead = await lead.agent.get('/notifications').expect(200);
    expect(forLead.body.items[0]).toMatchObject({ type: 'APPROVALS_REASSIGNED', title: '1 approval moved to you' });
  });

  it('gives the same answer for unknown emails, and limits reset emails to one a minute', async () => {
    const server = app.getHttpServer();
    mail.sent.length = 0;
    const unknown = await request(server).post('/auth/forgot-password').send({ email: uniqueEmail('ghost') }).expect(202);
    await resetDone();
    const known = await request(server).post('/auth/forgot-password').send({ email: dev.email }).expect(202);
    expect(known.body).toEqual(unknown.body);
    await resetDone();
    await request(server).post('/auth/forgot-password').send({ email: dev.email }).expect(202);
    await resetDone();
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toBe(dev.email);
  });

  it('resets the password from the emailed link once, and ends older sessions', async () => {
    const server = app.getHttpServer();
    const token = decodeURIComponent(tokenIn(mailTo(dev.email).at(-1)!));
    // Sessions issued in an earlier second than the reset must stop working.
    await new Promise((r) => setTimeout(r, 1100));

    await request(server).post('/auth/reset-password').send({ token, password: 'short' }).expect(400);
    await request(server).post('/auth/reset-password').send({ token, password: NEW_PASSWORD }).expect(204);
    await request(server).post('/auth/reset-password').send({ token, password: NEW_PASSWORD }).expect(400);

    await dev.agent.get('/auth/me').expect(401);
    await request(server).post('/auth/login').send({ email: dev.email, password: PASSWORD }).expect(401);
    dev.agent = request.agent(server);
    await dev.agent.post('/auth/login').send({ email: dev.email, password: NEW_PASSWORD }).expect(200);
    await dev.agent.get('/auth/me').expect(200);
  });

  it('refuses an expired reset link', async () => {
    const server = app.getHttpServer();
    await prisma.user.update({ where: { email: lead.email }, data: { resetRequestedAt: null } });
    await request(server).post('/auth/forgot-password').send({ email: lead.email }).expect(202);
    await resetDone();
    const token = decodeURIComponent(tokenIn(mailTo(lead.email).at(-1)!));
    await prisma.user.update({ where: { email: lead.email }, data: { resetExpiresAt: new Date(Date.now() - 1000) } });
    await request(server).post('/auth/reset-password').send({ token, password: NEW_PASSWORD }).expect(400);
  });

  it('changes the password: needs the current one, keeps this session, ends the others', async () => {
    const server = app.getHttpServer();
    const other = request.agent(server);
    await other.post('/auth/login').send({ email: lead.email, password: PASSWORD }).expect(200);
    await new Promise((r) => setTimeout(r, 1100));

    await lead.agent.post('/auth/change-password').send({ currentPassword: 'wrong-password-xx', newPassword: NEW_PASSWORD }).expect(400);
    await lead.agent.post('/auth/change-password').send({ currentPassword: PASSWORD, newPassword: PASSWORD }).expect(400);
    await lead.agent.post('/auth/change-password').send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }).expect(200);

    await lead.agent.get('/auth/me').expect(200);
    await other.get('/auth/me').expect(401);
  });

  it('locks the account after five wrong current passwords on change', async () => {
    const victim = await invite(app, admin, { name: 'Victim', managerId: admin.id });
    for (let i = 0; i < 5; i++) {
      await victim.agent.post('/auth/change-password').send({ currentPassword: `guess-number-${i}x`, newPassword: NEW_PASSWORD }).expect(400);
    }
    const locked = await victim.agent.post('/auth/change-password').send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }).expect(400);
    expect(locked.body.message).toMatch(/Too many wrong attempts/);
    await request(app.getHttpServer()).post('/auth/login').send({ email: victim.email, password: PASSWORD }).expect(401);
  });
});
