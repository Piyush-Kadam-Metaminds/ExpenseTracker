import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { asSystem, asTenant } from '../src/prisma/tenant-context';
import { createApp, categoryId, invite, PNG, registerCompany, Session, today } from './helpers';

describe('Tenant isolation', () => {
  let app: INestApplication;
  let adminA: Session;
  let devA: Session;
  let adminB: Session;
  let expenseA: string;
  let receiptA: string;
  let travelA: string;
  let owner: PrismaClient;

  beforeAll(async () => {
    ({ app, prisma: owner } = await createApp());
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

  describe('row-level security in the database', () => {
    const db = () => app.get(PrismaService);
    const as = asTenant;
    const tenantOf = async (userId: string) => (await owner.user.findUniqueOrThrow({ where: { id: userId } })).tenantId;

    it('the API connects as a role that cannot bypass row-level security', async () => {
      const [row] = await db().$queryRaw<{ user: string; superuser: boolean; bypass: boolean }[]>`
        SELECT current_user AS "user", rolsuper AS superuser, rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user`;
      expect(row).toEqual({ user: 'expense_app', superuser: false, bypass: false });
    });

    it('every table with a tenantId has forced row-level security and a policy', async () => {
      const rows = await owner.$queryRaw<{ table: string; rls: boolean; forced: boolean; policies: bigint }[]>`
        SELECT c.relname AS "table", c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
               (SELECT count(*) FROM pg_policies p WHERE p.tablename = c.relname) AS policies
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r'
          AND (c.relname = 'Tenant' OR EXISTS (
            SELECT 1 FROM information_schema.columns col
            WHERE col.table_schema = 'public' AND col.table_name = c.relname AND col.column_name = 'tenantId'))`;
      expect(rows.length).toBeGreaterThanOrEqual(9);
      for (const r of rows) expect({ table: r.table, rls: r.rls, forced: r.forced, hasPolicy: r.policies > 0n }).toEqual({ table: r.table, rls: true, forced: true, hasPolicy: true });
    });

    it('returns no rows when no tenant is set: the database fails closed', async () => {
      expect(await db().user.count()).toBe(0);
      expect(await db().expense.findUnique({ where: { id: expenseA } })).toBeNull();
    });

    it("another tenant cannot read, change or delete company A's rows, even by id", async () => {
      const tenantB = await tenantOf(adminB.id);
      await as(tenantB, async () => {
        expect(await db().expense.findUnique({ where: { id: expenseA } })).toBeNull();
        expect(await db().receipt.count({ where: { id: receiptA } })).toBe(0);
        expect((await db().expense.updateMany({ where: { id: expenseA }, data: { merchant: 'hacked' } })).count).toBe(0);
        expect((await db().expenseEvent.deleteMany({ where: { expenseId: expenseA } })).count).toBe(0);
        expect(await db().user.count()).toBe(1);
      });
      const still = await owner.expense.findUniqueOrThrow({ where: { id: expenseA } });
      expect(still.merchant).toBe('A Cab');
      expect(await owner.expenseEvent.count({ where: { expenseId: expenseA } })).toBeGreaterThan(0);
    });

    it("refuses to write a row into another tenant", async () => {
      const tenantA = await tenantOf(adminA.id);
      const tenantB = await tenantOf(adminB.id);
      await expect(
        as(tenantB, () => db().department.create({ data: { tenantId: tenantA, name: 'Planted', code: 'PLANT' } })),
      ).rejects.toThrow(/row-level security/);
      // The same applies inside interactive transactions.
      await expect(
        as(tenantB, () =>
          db().$transaction(async (tx) => {
            await tx.department.create({ data: { tenantId: tenantA, name: 'Planted', code: 'PLANT' } });
          }),
        ),
      ).rejects.toThrow(/row-level security/);
      expect(await owner.department.count({ where: { name: 'Planted' } })).toBe(0);
    });

    it('applies the tenant at the start of every interactive transaction, whatever the callback style', async () => {
      const tenantB = await tenantOf(adminB.id);
      // Inside the transaction the tenant's own rows are visible (they would not be without the settings)
      // and company A's are not.
      const [mine, theirs] = await as(tenantB, () =>
        db().$transaction(async (tx) => Promise.all([tx.user.count(), tx.expense.count({ where: { id: expenseA } })])),
      );
      expect([mine, theirs]).toEqual([1, 0]);
      expect(await as(tenantB, () => db().$transaction((tx) => tx.user.count()))).toBe(1);
      // A transaction stays within the tenant even if system mode is requested inside it.
      expect(await as(tenantB, () => db().$transaction((tx) => asSystem(() => tx.tenant.count())))).toBe(1);
    });

    it('system mode, used only before sign-in, can see across tenants', async () => {
      expect(await asSystem(() => db().tenant.count())).toBe(2);
    });
  });
});
