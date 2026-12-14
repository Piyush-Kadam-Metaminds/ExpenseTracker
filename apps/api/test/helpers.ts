import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import TestAgent from 'supertest/lib/agent';
import { AppModule } from '../src/app.module';
import { MailService } from '../src/notifications/mail.service';
import { setupApp } from '../src/setup-app';

export const PASSWORD = 'correct-horse-battery';
export const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png-body-for-tests'),
]);

/**
 * Starts the API against the test database. `prisma` is an owner connection for arranging and
 * checking data directly; it bypasses row-level security, unlike the API itself.
 */
export async function createApp(): Promise<{ app: INestApplication; prisma: PrismaClient }> {
  // The tests wipe their database, so refuse anything that is not clearly a test database.
  const dbName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1);
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run e2e tests against "${dbName}": the database name must end in _test`);
  }
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  setupApp(app);
  await app.init();
  const prisma = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL });
  await prisma.$executeRawUnsafe('TRUNCATE "Tenant" CASCADE');
  const close = app.close.bind(app);
  app.close = async () => {
    await prisma.$disconnect();
    await close();
  };
  return { app, prisma };
}

let seq = 0;
export const uniqueEmail = (who: string) => `${who}.${Date.now()}.${++seq}@example.test`;

export interface Session {
  agent: TestAgent;
  id: string;
}

/** Takes the newest sign-in code out of the mail to this address, so tests that count mails do not see it. */
export function takeCode(app: INestApplication, email: string): string {
  const { sent } = app.get(MailService);
  const at = sent.findLastIndex((m) => m.to === email && m.subject === 'Your sign-in code');
  if (at < 0) throw new Error(`No sign-in code was sent to ${email}`);
  return /code is (\d{6})\./.exec(sent.splice(at, 1)[0].text)![1];
}

/** Enters the emailed code. Fails if finance or an admin was let in without one, or anyone else was asked. */
export async function finishSignIn(app: INestApplication, agent: TestAgent, email: string, body: { step?: string }, roles: string[]): Promise<void> {
  const needed = roles.includes('FINANCE') || roles.includes('ADMIN');
  expect([email, body.step]).toEqual([email, needed ? 'EMAIL' : undefined]);
  if (needed) await agent.post('/auth/step').send({ code: takeCode(app, email) }).expect(200);
}

/** Signs in again in the same browser, as someone must after joining finance or becoming an admin. */
export async function signInAgain(app: INestApplication, s: Session & { email: string }, roles: string[]): Promise<void> {
  const res = await s.agent.post('/auth/login').send({ email: s.email, password: PASSWORD }).expect(200);
  await finishSignIn(app, s.agent, s.email, res.body, roles);
}

export async function registerCompany(app: INestApplication, company = 'Acme IT'): Promise<Session & { email: string }> {
  const agent = request.agent(app.getHttpServer());
  const email = uniqueEmail('admin');
  const res = await agent
    .post('/auth/register-company')
    .send({ companyName: company, adminName: 'Asha Admin', email, password: PASSWORD })
    .expect(201);
  await finishSignIn(app, agent, email, res.body, ['ADMIN']);
  return { agent, id: res.body.userId, email };
}

/** Admin invites someone; they accept with their own browser session. */
export async function invite(
  app: INestApplication,
  admin: Session,
  body: { name: string; roles?: string[]; managerId?: string },
): Promise<Session & { email: string }> {
  const email = uniqueEmail(body.name.toLowerCase().replace(/\s+/g, '.'));
  const created = await admin.agent.post('/users').send({ ...body, email }).expect(201);
  const token = new URL(created.body.inviteUrl as string).searchParams.get('token');
  const agent = request.agent(app.getHttpServer());
  const res = await agent.post('/auth/accept-invite').send({ token, password: PASSWORD }).expect(200);
  await finishSignIn(app, agent, email, res.body, body.roles ?? []);
  return { agent, id: created.body.user.id, email };
}

export async function categoryId(s: Session, code: string): Promise<string> {
  const res = await s.agent.get('/categories').expect(200);
  return (res.body as { id: string; code: string }[]).find((c) => c.code === code)!.id;
}

export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}
