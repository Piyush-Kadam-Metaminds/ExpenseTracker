import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { MailService } from '../src/notifications/mail.service';
import { categoryId, createApp, invite, PNG, registerCompany, Session, today } from './helpers';

interface Claim { id: string; status: string; missingReceiptReason: string | null; permissions: { canDeclareReceipt: boolean }; events: { comment: string | null }[] }

describe('A missing receipt', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let lead: Session;
  let dev: Session;
  let food: string;

  const limit = (amount: unknown, status = 200, s = admin) => s.agent.patch('/company').send({ receiptDeclarationUpTo: amount }).expect(status);
  const file = async (amount: number) => (await dev.agent.post('/expenses').send({ expenseDate: today(), merchant: 'Cab', amount, categoryId: food, paymentMode: 'CASH' }).expect(201)).body as Claim;
  const declare = async (id: string, reason: unknown, status = 200, s = dev) => (await s.agent.put(`/expenses/${id}/missing-receipt`).send({ reason }).expect(status)).body as Claim & { message: string | string[] };
  const submit = async (id: string, status = 200) => (await dev.agent.post(`/expenses/${id}/submit`).expect(status)).body as Claim & { message: string };
  const refused = async (id: string, reason: unknown) => [(await declare(id, reason, 400)).message].flat().join(' ');

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', roles: ['MANAGER', 'EMPLOYEE'], managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());
  beforeEach(() => limit(1000));

  it('cannot be declared until the company allows it, and only up to its amount', async () => {
    await limit(0);
    const { id, permissions } = await file(800);
    expect(permissions.canDeclareReceipt).toBe(false);
    expect(await refused(id, 'Lost it')).toBe('Your company does not accept claims without their receipt');
    expect((await submit(id, 400)).message).toBe('A receipt is required for Office food and transportation expenses above 500.00');
    await limit(1000, 403, dev);
    for (const bad of [null, -1, 1.234, '5']) await limit(bad, 400);
    await limit(799.99);
    expect(await refused(id, 'Lost it')).toBe('Without its receipt, a claim can be at most ₹799.99');
    await limit(800);
    expect((await submit(id, 400)).message).toMatch(/If it is lost, say why on the claim$/);
    expect(await declare(id, 'Lost it')).toMatchObject({ missingReceiptReason: 'Lost it', permissions: { canDeclareReceipt: true } });
    await submit(id);
  });

  it('is shown with its reason to whoever approves, and in the history and the register', async () => {
    const { id } = await file(800);
    await declare(id, '  The driver had no printer.  ');
    const sent = await submit(id);
    const says = 'No receipt: The driver had no printer.';
    expect(sent.events.at(-1)!.comment).toBe(says);
    const seen = (await lead.agent.get(`/expenses/${id}`).expect(200)).body as Claim;
    expect(seen).toMatchObject({ missingReceiptReason: 'The driver had no printer.', permissions: { canDeclareReceipt: false } });
    expect((await lead.agent.get('/expenses?view=approvals').expect(200)).body.items[0]).toMatchObject({ id, missingReceiptReason: 'The driver had no printer.', _count: { receipts: 0 } });
    expect((await prisma.notification.findFirstOrThrow({ where: { userId: lead.id }, orderBy: { createdAt: 'desc' } })).body).toContain(says);
    const { sent: mails } = app.get(MailService);
    const token = /\/approve#([\w-]+)/.exec(mails.findLast((m) => m.subject.includes('sent you an expense'))!.text)![1];
    expect((await request(app.getHttpServer()).post('/approval-links/view').send({ token }).expect(200)).body.expense).toMatchObject({ receipts: 0, missingReceiptReason: 'The driver had no printer.' });
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    const register = async (s: Session) => (await s.agent.get(`/analytics/claims.csv?from=${today()}&to=${today()}`).expect(200)).text;
    expect(await register(admin)).toMatch(/Why there is no receipt[\s\S]*The driver had no printer/);
    expect(await register(dev)).not.toContain('printer');
  });

  it('is checked again on submitting', async () => {
    const { id } = await file(800);
    await declare(id, 'Lost');
    await limit(700);
    expect((await submit(id, 400)).message).toBe('Without its receipt, a claim can be at most ₹700.00');
    await limit(0);
    expect((await submit(id, 400)).message).toBe('Your company does not accept claims without their receipt');
    // The category asks for no receipt at this amount any more, so there is also no reason to show.
    await admin.agent.patch(`/categories/${food}`).send({ receiptRequiredAbove: 800 }).expect(200);
    expect((await submit(id)).missingReceiptReason).toBeNull();
    await admin.agent.patch(`/categories/${food}`).send({ receiptRequiredAbove: 500 }).expect(200);
  });

  it('is declared for one purchase, and not for what the claim is changed into', async () => {
    const travel = await categoryId(dev, 'TRAVEL');
    const edit = async (id: string, body: object) => (await dev.agent.patch(`/expenses/${id}`).send(body).expect(200)).body as Claim;
    for (const change of [{ amount: 900 }, { merchant: 'Electronics shop' }, { expenseDate: '2026-11-02' }, { categoryId: travel }]) {
      const { id } = await file(800);
      await declare(id, 'The driver had no printer');
      // The form sends everything, also what stayed the same.
      expect((await edit(id, { amount: 800, merchant: 'Cab', expenseDate: today(), categoryId: food, description: 'To the client' })).missingReceiptReason).toBe('The driver had no printer');
      const changed = await edit(id, change);
      expect(changed.missingReceiptReason).toBeNull();
      expect(changed.events.at(-1)!.comment).toMatch(/no longer applies/);
      await submit(id, 400);
    }
  });

  it('goes with a claim that is sent back and submitted again', async () => {
    const { id } = await file(800);
    await declare(id, 'Lost');
    await submit(id);
    await lead.agent.post(`/expenses/${id}/send-back`).send({ comment: 'Which client?' }).expect(200);
    await dev.agent.patch(`/expenses/${id}`).send({ description: 'Acme' }).expect(200);
    expect((await submit(id)).missingReceiptReason).toBe('Lost');
  });

  it('never ends in a submitted claim with neither receipt nor reason', async () => {
    for (let i = 0; i < 5; i++) {
      const { id } = await file(800);
      await declare(id, 'Lost');
      await Promise.all([dev.agent.post(`/expenses/${id}/submit`), dev.agent.put(`/expenses/${id}/missing-receipt`).send({ reason: null })]);
      const { status, missingReceiptReason } = (await dev.agent.get(`/expenses/${id}`).expect(200)).body as Claim;
      expect([status, missingReceiptReason]).toEqual(status === 'SUBMITTED' ? ['SUBMITTED', 'Lost'] : ['DRAFT', null]);
    }
  });

  it('is no longer declared once the receipt is there, or when it is taken back', async () => {
    const { id } = await file(800);
    await declare(id, 'Lost');
    const { id: receipt } = (await dev.agent.post(`/expenses/${id}/receipts`).attach('file', PNG, 'cab.png').expect(201)).body as { id: string };
    expect(((await dev.agent.get(`/expenses/${id}`).expect(200)).body as Claim).missingReceiptReason).toBeNull();
    expect(await refused(id, 'Lost')).toMatch(/does not need a reason/);
    await dev.agent.delete(`/receipts/${receipt}`).expect(204);
    await submit(id, 400);
    await declare(id, 'Lost again');
    expect((await declare(id, null)).missingReceiptReason).toBeNull();
    await submit(id, 400);
  });

  it('is declared only by the person who filed the claim, while they can change it', async () => {
    const { id } = await file(800);
    for (const bad of ['', ' ', undefined, 5, 'a\nb', 'x'.repeat(301), '\u200b', '--', 'Lost\u202eti']) await declare(id, bad, 400);
    await declare(id, 'Lost', 404, lead);
    await declare(id, 'Lost', 403, admin);
    await declare(id, 'Lost', 404, await registerCompany(app, 'Other'));
    const small = await file(500);
    expect(await refused(small.id, 'Lost')).toMatch(/small enough/);
    await declare(id, 'Lost');
    await submit(id);
    await declare(id, 'Changed my mind', 409);
    await declare(id, null, 409);
  });
});
