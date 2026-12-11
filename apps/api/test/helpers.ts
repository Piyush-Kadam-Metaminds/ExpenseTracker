import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import TestAgent from 'supertest/lib/agent';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { setupApp } from '../src/setup-app';

export const PASSWORD = 'correct-horse-battery';
export const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('fake-png-body-for-tests'),
]);

export async function createApp(): Promise<{ app: INestApplication; prisma: PrismaService }> {
  // The tests wipe their database, so refuse anything that is not clearly a test database.
  const dbName = new URL(process.env.DATABASE_URL ?? '').pathname.slice(1);
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run e2e tests against "${dbName}": the database name must end in _test`);
  }
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication();
  setupApp(app);
  await app.init();
  const prisma = app.get(PrismaService);
  await prisma.$executeRawUnsafe('TRUNCATE "Tenant" CASCADE');
  return { app, prisma };
}

let seq = 0;
export const uniqueEmail = (who: string) => `${who}.${Date.now()}.${++seq}@example.test`;

export interface Session {
  agent: TestAgent;
  id: string;
}

export async function registerCompany(app: INestApplication, company = 'Acme IT'): Promise<Session> {
  const agent = request.agent(app.getHttpServer());
  const res = await agent
    .post('/auth/register-company')
    .send({ companyName: company, adminName: 'Asha Admin', email: uniqueEmail('admin'), password: PASSWORD })
    .expect(201);
  return { agent, id: res.body.userId };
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
  await agent.post('/auth/accept-invite').send({ token, password: PASSWORD }).expect(200);
  return { agent, id: created.body.user.id, email };
}

export async function categoryId(s: Session, code: string): Promise<string> {
  const res = await s.agent.get('/categories').expect(200);
  return (res.body as { id: string; code: string }[]).find((c) => c.code === code)!.id;
}

export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
}
