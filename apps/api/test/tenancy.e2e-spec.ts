import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { createApp, categoryId, invite, PNG, registerCompany, Session, today } from './helpers';

describe('Tenant isolation', () => {
  let app: INestApplication;
  let adminA: Session;
  let devA: Session;
  let adminB: Session;
  let expenseA: string;
  let receiptA: string;
  let travelA: string;

  beforeAll(async () => {
    ({ app } = await createApp());
    adminA = await registerCompany(app, 'Company A');
    devA = await invite(app, adminA, { name: 'Dev A', managerId: adminA.id });
    adminB = await registerCompany(app, 'Company B');
    travelA = await categoryId(devA, 'TRAVEL');
    const exp = await devA.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant: 'A Cab', amount: 900, categoryId: travelA, paymentMode: 'CASH' })
      .expect(201);
    expenseA = exp.body.id;
    receiptA = (await devA.agent.post(`/expenses/${expenseA}/receipts`).attach('file', PNG, 'a.png').expect(201)).body.id;
    await devA.agent.post(`/expenses/${expenseA}/submit`).expect(200);
  });
  afterAll(() => app.close());

  it("company B's admin cannot read, list, act on or download company A's data", async () => {
    await adminB.agent.get(`/expenses/${expenseA}`).expect(404);
    await adminB.agent.post(`/expenses/${expenseA}/approve`).send({}).expect(404);
    await adminB.agent.get(`/receipts/${receiptA}/file`).expect(404);
    await adminB.agent.patch(`/users/${devA.id}`).send({ name: 'Hijacked' }).expect(404);
    await adminB.agent.post(`/users/${devA.id}/deactivate`).expect(404);

    const finance = await adminB.agent.get('/expenses?view=finance&status=SUBMITTED').expect(200);
    expect(finance.body.total).toBe(0);
    const users = await adminB.agent.get('/users').expect(200);
    expect(users.body.map((u: { id: string }) => u.id)).not.toContain(devA.id);
  });

  it("company B cannot use company A's categories or people as references", async () => {
    await adminB.agent
      .post('/expenses')
      .send({ expenseDate: today(), merchant: 'X', amount: 1, categoryId: travelA, paymentMode: 'CASH' })
      .expect(400);
    await adminB.agent.post('/users').send({ name: 'Y', email: `y.${Date.now()}@example.test`, managerId: adminA.id }).expect(400);
  });

  it('rejects forged tokens and tokens whose tenant does not match the user', async () => {
    const server = app.getHttpServer();
    const tenantB = (await adminB.agent.get('/auth/me').expect(200)).body.tenant.id as string;

    const forged = new JwtService({ secret: 'an-attacker-guess-an-attacker-guess-0000' }).sign({ sub: devA.id, tid: tenantB });
    await request(server).get('/auth/me').set('Authorization', `Bearer ${forged}`).expect(401);

    // Correctly signed, but claims devA belongs to company B: the user lookup is scoped by both.
    const mismatched = new JwtService({ secret: process.env.JWT_SECRET }).sign({ sub: devA.id, tid: tenantB });
    await request(server).get('/auth/me').set('Authorization', `Bearer ${mismatched}`).expect(401);

    const algNone = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(
      JSON.stringify({ sub: devA.id, tid: tenantB }),
    ).toString('base64url')}.`;
    await request(server).get('/auth/me').set('Authorization', `Bearer ${algNone}`).expect(401);
  });
});
