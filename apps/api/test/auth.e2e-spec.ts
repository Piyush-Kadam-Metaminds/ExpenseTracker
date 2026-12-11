import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createApp, invite, PASSWORD, registerCompany, uniqueEmail } from './helpers';

describe('Auth and employees', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  beforeAll(async () => ({ app, prisma } = await createApp()));
  afterAll(() => app.close());

  it('registers a company with the ten default categories and signs the admin in', async () => {
    const admin = await registerCompany(app);
    const me = await admin.agent.get('/auth/me').expect(200);
    expect(me.body.roles).toEqual(expect.arrayContaining(['ADMIN', 'FINANCE', 'EMPLOYEE']));
    expect(me.body.tenant.baseCurrency).toBe('INR');
    const cats = await admin.agent.get('/categories').expect(200);
    expect(cats.body).toHaveLength(10);
  });

  it('sets the session as an httpOnly, SameSite=Strict cookie and clears it on logout', async () => {
    const agent = request.agent(app.getHttpServer());
    const res = await agent
      .post('/auth/register-company')
      .send({ companyName: 'Cookie Co', adminName: 'C', email: uniqueEmail('c'), password: PASSWORD })
      .expect(201);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/et_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(res.body).not.toHaveProperty('token');
    await agent.post('/auth/logout').expect(204);
    await agent.get('/auth/me').expect(401);
  });

  it('rejects short passwords, unknown fields and duplicate emails', async () => {
    const server = app.getHttpServer();
    const email = uniqueEmail('dup');
    await request(server)
      .post('/auth/register-company')
      .send({ companyName: 'X', adminName: 'X', email, password: 'short' })
      .expect(400);
    await request(server)
      .post('/auth/register-company')
      .send({ companyName: 'X', adminName: 'X', email, password: PASSWORD, isSuperAdmin: true })
      .expect(400);
    await request(server).post('/auth/register-company').send({ companyName: 'X', adminName: 'X', email, password: PASSWORD }).expect(201);
    await request(server).post('/auth/register-company').send({ companyName: 'Y', adminName: 'Y', email, password: PASSWORD }).expect(409);
  });

  it('locks an account for 15 minutes after five wrong passwords', async () => {
    const server = app.getHttpServer();
    const email = uniqueEmail('lock');
    await request(server).post('/auth/register-company').send({ companyName: 'L', adminName: 'L', email, password: PASSWORD }).expect(201);
    for (let i = 0; i < 5; i++) {
      await request(server).post('/auth/login').send({ email, password: 'wrong-password-123' }).expect(401);
    }
    const locked = await request(server).post('/auth/login').send({ email, password: PASSWORD }).expect(401);
    expect(locked.body.message).toMatch(/Too many failed attempts/);
  });

  it('gives the same answer for an unknown email as for a wrong password', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: uniqueEmail('nobody'), password: PASSWORD })
      .expect(401);
    expect(res.body.message).toBe('Email or password is incorrect');
  });

  it('invites an employee; the invite link works once', async () => {
    const admin = await registerCompany(app);
    const created = await admin.agent.post('/users').send({ name: 'Ravi', email: uniqueEmail('ravi') }).expect(201);
    expect(created.body.user.status).toBe('INVITED');
    const token = new URL(created.body.inviteUrl as string).searchParams.get('token');

    const server = app.getHttpServer();
    await request(server).post('/auth/accept-invite').send({ token, password: PASSWORD }).expect(200);
    await request(server).post('/auth/accept-invite').send({ token, password: PASSWORD }).expect(400);

    const stored = await prisma.user.findUniqueOrThrow({ where: { id: created.body.user.id } });
    expect(stored.inviteTokenHash).toBeNull();
    expect(stored.passwordHash).not.toContain(PASSWORD);
  });

  it('only admins manage employees', async () => {
    const admin = await registerCompany(app);
    const emp = await invite(app, admin, { name: 'Emp' });
    await emp.agent.get('/users').expect(403);
    await emp.agent.post('/users').send({ name: 'X', email: uniqueEmail('x') }).expect(403);
    await emp.agent.post('/departments').send({ name: 'Eng', code: 'ENG' }).expect(403);
  });

  it('blocks self-management mistakes: own manager, own admin role, own deactivation', async () => {
    const admin = await registerCompany(app);
    await admin.agent.patch(`/users/${admin.id}`).send({ managerId: admin.id }).expect(400);
    await admin.agent.patch(`/users/${admin.id}`).send({ roles: ['EMPLOYEE'] }).expect(400);
    await admin.agent.post(`/users/${admin.id}/deactivate`).expect(400);
  });

  it('assigning someone as a manager gives them the MANAGER role', async () => {
    const admin = await registerCompany(app);
    const lead = await invite(app, admin, { name: 'Lead' });
    await invite(app, admin, { name: 'Dev', managerId: lead.id });
    const me = await lead.agent.get('/auth/me').expect(200);
    expect(me.body.roles).toContain('MANAGER');
  });

  it('a deactivated employee is signed out at once and cannot sign in', async () => {
    const admin = await registerCompany(app);
    const emp = await invite(app, admin, { name: 'Leaver' });
    await emp.agent.get('/auth/me').expect(200);
    await admin.agent.post(`/users/${emp.id}/deactivate`).expect(200);
    await emp.agent.get('/auth/me').expect(401);
    await request(app.getHttpServer()).post('/auth/login').send({ email: emp.email, password: PASSWORD }).expect(401);
  });
});
