import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { categoryId, createApp, invite, registerCompany, Session, today } from './helpers';

interface Batch {
  id: string;
  number: number;
  status: string;
  total: string;
  payouts: { id: string; amount: string; reference: string | null; user: { id: string }; expenses: { id: string }[] }[];
}

describe('Payment batches', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let lead: Session;
  let dev: Session;
  let dana: Session;
  let fin: Session;
  let auditor: Session;
  let food: string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    dana = await invite(app, admin, { name: 'Dana', managerId: lead.id });
    fin = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'], managerId: lead.id });
    auditor = await invite(app, admin, { name: 'Audra', roles: ['AUDITOR'] });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());
  afterEach(async () => {
    await prisma.expense.deleteMany({});
    await prisma.paymentBatch.deleteMany({});
    await prisma.notification.deleteMany({});
  });

  const approved = async (s: Session, amount: number, extra: Record<string, unknown> = {}): Promise<string> => {
    const res = await s.agent.post('/expenses').send({ expenseDate: today(), merchant: 'Cafe', amount, categoryId: food, paymentMode: 'CASH', ...extra }).expect(201);
    const id = res.body.id as string;
    await s.agent.post(`/expenses/${id}/submit`).expect(200);
    await lead.agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    return id;
  };
  const make = (s: Session, expenseIds: string[], extra: Record<string, unknown> = {}) =>
    s.agent.post('/payment-batches').send({ expenseIds, mode: 'NEFT', payDate: today(), ...extra });
  const batchOf = async (...ids: string[]) => (await make(fin, ids).expect(201)).body as Batch;
  const pay = (s: Session, b: Batch, body: Record<string, unknown> = {}) =>
    s.agent.post(`/payment-batches/${b.id}/pay`).send({ payoutIds: b.payouts.map((p) => p.id), reference: 'UTR-1', ...body });
  const claim = async (id: string) =>
    (await admin.agent.get(`/expenses/${id}`).expect(200)).body as { status: string; batch: unknown; events: Record<string, unknown>[] };
  const payout = (b: Batch, s: Session) => b.payouts.find((p) => p.user.id === s.id)!;

  it('queues approved claims by employee, without corporate card ones', async () => {
    const a = await approved(dev, 100);
    const b = await approved(dev, 50.25);
    await approved(dana, 70);
    await approved(dev, 400, { paymentMode: 'CORPORATE_CARD' });
    await approved(fin, 30);
    await fin.agent.post(`/expenses/${b}/schedule`).send({}).expect(200); // scheduled on its own still waits for money
    const { body } = await fin.agent.get('/payment-batches/queue').expect(200);
    expect(body).toMatchObject({ shown: 4, total: 4, corporateCard: 1 });
    expect(body.groups.map((g: { user: { name: string }; total: string; own: boolean }) => [g.user.name, g.total, g.own])).toEqual([
      ['Dana', '70', false],
      ['Dev', '150.25', false],
      ['Fin', '30', true],
    ]);
    expect(body.groups[1].claims.map((c: { id: string }) => c.id)).toEqual([a, b]);
  });

  it('schedules the claims, shows the expected date, and pays everyone with one notification each', async () => {
    const [a, b, c] = [await approved(dev, 100), await approved(dev, 50), await approved(dana, 70)];
    const batch = await batchOf(a, b, c);
    expect(batch).toMatchObject({ status: 'OPEN', total: '220', mode: 'NEFT', payDate: today(), paysYou: false });
    expect(payout(batch, dev)).toMatchObject({ amount: '150', expenses: [{ id: a }, { id: b }] });

    const mine = (await dev.agent.get('/expenses?view=mine').expect(200)).body.items;
    expect(mine.map((e: { status: string; expectedPayDate: string }) => [e.status, e.expectedPayDate])).toEqual([['SCHEDULED', today()], ['SCHEDULED', today()]]);
    const seen = (await dev.agent.get(`/expenses/${a}`).expect(200)).body;
    expect(seen.batch).toMatchObject({ number: batch.number, mode: 'NEFT', payDate: today() });
    expect(seen.events.at(-1)).toMatchObject({ action: 'SCHEDULED', comment: `Payment batch ${batch.number}, by NEFT, expected ${today()}` });

    const paid = (await pay(fin, batch, { reference: 'FILE-9', references: [{ payoutId: payout(batch, dana).id, reference: 'UTR-DANA' }] }).expect(200)).body;
    expect(paid).toMatchObject({ status: 'PAID', reference: 'FILE-9', paidBy: { id: fin.id } });
    expect(await claim(a)).toMatchObject({ status: 'PAID', paymentReference: 'FILE-9' });
    expect(await claim(c)).toMatchObject({ status: 'PAID', paymentReference: 'UTR-DANA' });
    expect((await claim(c)).events.at(-1)).toMatchObject({ action: 'PAID', comment: `Payment batch ${batch.number}, reference: UTR-DANA` });

    const notices = () => prisma.notification.findMany({ where: { type: 'EXPENSE_PAID' }, orderBy: { title: 'asc' } });
    expect((await notices()).map((n) => [n.userId, n.title, n.link])).toEqual([
      [dev.id, '2 of your expenses have been paid', '/expenses'],
      [dana.id, 'Your expense has been paid', `/expenses/${c}`],
    ]);
    expect((await notices())[0].body).toMatch(/^INR 150\.00 in total\. Payment reference: FILE-9/);
    await pay(fin, batch).expect(409);
    await fin.agent.post(`/payment-batches/${batch.id}/cancel`).expect(409);
  });

  it('is for finance and admins; auditors can look, others cannot', async () => {
    const a = await approved(dev, 100);
    for (const s of [dev, lead]) {
      await s.agent.get('/payment-batches').expect(403);
      await s.agent.get('/payment-batches/queue').expect(403);
      await make(s, [a]).expect(403);
    }
    const batch = await batchOf(a);
    await auditor.agent.get('/payment-batches/queue').expect(200);
    await auditor.agent.get(`/payment-batches/${batch.id}`).expect(200);
    expect((await auditor.agent.get('/payment-batches?status=OPEN').expect(200)).body).toMatchObject({ total: 1, items: [{ number: batch.number, people: 1 }] });
    await make(auditor, [a]).expect(403);
    await pay(auditor, batch).expect(403);
    await auditor.agent.post(`/payment-batches/${batch.id}/cancel`).expect(403);
    await auditor.agent.patch(`/payment-batches/${batch.id}`).send({ mode: 'UPI' }).expect(403);
    await auditor.agent.delete(`/payment-batches/${batch.id}/payouts/${batch.payouts[0].id}`).expect(403);
  });

  it('nobody pays themselves', async () => {
    const own = await approved(fin, 30);
    const other = await approved(dev, 40);
    await make(fin, [own, other]).expect(403);
    const batch = (await make(admin, [own, other]).expect(201)).body as Batch;
    expect((await fin.agent.get(`/payment-batches/${batch.id}`).expect(200)).body.paysYou).toBe(true);
    await pay(fin, batch).expect(403);
    expect((await claim(other)).status).toBe('SCHEDULED');
    await pay(admin, batch).expect(200);
  });

  it('refuses claims that cannot be paid this way, and takes none of them', async () => {
    const good = await approved(dev, 100);
    const card = await approved(dev, 100, { paymentMode: 'CORPORATE_CARD' });
    const draft = (await dev.agent.post('/expenses').send({ expenseDate: today(), merchant: 'X', amount: 1, categoryId: food, paymentMode: 'CASH' }).expect(201)).body.id as string;
    const other = await registerCompany(app, 'Other Co');
    const taken = await approved(dana, 10);
    const first = await batchOf(taken);

    await make(fin, [good, card]).expect(400);
    await make(fin, [good, draft]).expect(409);
    await make(fin, [good, taken]).expect(409);
    await make(other, [good]).expect(409);
    await make(fin, [good], { payDate: '2020-01-01' }).expect(400);
    await make(fin, [good], { payDate: '2099-02-30' }).expect(400);
    await make(fin, [good], { mode: 'CASH' }).expect(400);
    await make(fin, []).expect(400);
    await make(fin, [good, good.toUpperCase()]).expect(400);
    expect((await claim(good)).status).toBe('APPROVED');

    await other.agent.get(`/payment-batches/${first.id}`).expect(404);
    await pay(other, first).expect(404);
    await other.agent.post(`/payment-batches/${first.id}/cancel`).expect(404);
    expect((await make(fin, [good]).expect(201)).body.number).toBe(first.number + 1);
  });

  it('a claim in a batch cannot also be paid or scheduled on its own', async () => {
    const a = await approved(dev, 100);
    const batch = await batchOf(a);
    expect((await fin.agent.get(`/expenses/${a}`).expect(200)).body.permissions).toMatchObject({ canPay: false, canSchedule: false });
    const res = await fin.agent.post(`/expenses/${a}/pay`).send({ paymentReference: 'X' }).expect(409);
    expect(res.body.message).toBe(`This expense is in payment batch ${batch.number}`);
    await fin.agent.post(`/expenses/${a}/schedule`).send({}).expect(409);
  });

  it('puts claims back in the queue when a batch is cancelled or someone is taken out', async () => {
    const [a, b] = [await approved(dev, 100), await approved(dana, 70)];
    const batch = await batchOf(a, b);
    const after = (await fin.agent.delete(`/payment-batches/${batch.id}/payouts/${payout(batch, dana).id}`).expect(200)).body as Batch;
    expect(after).toMatchObject({ total: '100', payouts: [{ user: { id: dev.id } }] });
    expect(await claim(b)).toMatchObject({ status: 'APPROVED', batch: null });
    expect((await claim(b)).events.at(-1)).toMatchObject({ action: 'UNSCHEDULED', fromStatus: 'SCHEDULED', toStatus: 'APPROVED' });
    await fin.agent.delete(`/payment-batches/${batch.id}/payouts/${payout(batch, dev).id}`).expect(409); // the last one

    const second = await batchOf(b);
    const cancelled = (await fin.agent.post(`/payment-batches/${second.id}/cancel`).expect(200)).body as Batch;
    expect(cancelled).toMatchObject({ status: 'CANCELLED', payouts: [{ amount: '70', expenses: [] }] });
    await batchOf(b);
  });

  it('refuses to record a payment for a batch that changed after it was opened', async () => {
    const [a, b] = [await approved(dev, 100), await approved(dana, 70)];
    const seen = await batchOf(a, b);
    const now = (await admin.agent.delete(`/payment-batches/${seen.id}/payouts/${payout(seen, dana).id}`).expect(200)).body as Batch;
    await pay(fin, seen).expect(409);
    await pay(fin, seen, { payoutIds: undefined }).expect(400);
    expect((await claim(a)).status).toBe('SCHEDULED');
    await pay(fin, now).expect(200);
  });

  it('lets finance change the date and mode until it is paid', async () => {
    const a = await approved(dev, 100);
    const batch = await batchOf(a);
    const changed = await fin.agent.patch(`/payment-batches/${batch.id}`).send({ payDate: '2099-01-31', mode: 'UPI' }).expect(200);
    expect(changed.body).toMatchObject({ payDate: '2099-01-31', mode: 'UPI' });
    expect((await claim(a)).events.at(-1)).toMatchObject({ actor: { name: 'Fin' }, comment: `Payment batch ${batch.number} changed: by UPI, expected 2099-01-31` });
    const events = (await claim(a)).events.length;
    await fin.agent.patch(`/payment-batches/${batch.id}`).send({ mode: 'UPI' }).expect(200); // nothing new to record
    expect((await claim(a)).events).toHaveLength(events);
    expect((await dev.agent.get(`/expenses/${a}`).expect(200)).body.batch.payDate).toBe('2099-01-31');
    await pay(fin, batch, { reference: 'R', references: [{ payoutId: a, reference: 'X' }] }).expect(400);
    await pay(fin, batch).expect(200);
    await fin.agent.patch(`/payment-batches/${batch.id}`).send({ mode: 'NEFT' }).expect(409);
  });

  it('never pays a claim twice when people act at the same moment', async () => {
    const ids = [await approved(dev, 10), await approved(dev, 20), await approved(dana, 30)];
    // Two batches of the same claims, and one of them paid on its own.
    const results = await Promise.all([
      make(fin, ids).then((r) => r.status),
      make(admin, ids).then((r) => r.status),
      fin.agent.post(`/expenses/${ids[0]}/pay`).send({ paymentReference: 'ALONE' }).then((r) => r.status),
    ]);
    expect(results.filter((s) => s === 200 || s === 201)).toHaveLength(1);
    const rest = await prisma.expense.findMany({ where: { id: { in: ids } }, include: { payout: true } });
    expect(new Set(rest.filter((e) => e.payoutId).map((e) => e.payout!.batchId)).size).toBeLessThanOrEqual(1);
    for (const e of rest) expect(e.status === 'PAID' && e.payoutId !== null).toBe(false);
  });

  it('paying and changing one batch at the same moment lets one through', async () => {
    for (let i = 0; i < 5; i++) {
      const [a, b] = [await approved(dev, 10), await approved(dana, 20)];
      const batch = await batchOf(a, b);
      const [paid, changed] = await Promise.all([
        pay(fin, batch).then((r) => r.status),
        i % 2
          ? admin.agent.post(`/payment-batches/${batch.id}/cancel`).then((r) => r.status)
          : admin.agent.delete(`/payment-batches/${batch.id}/payouts/${payout(batch, dana).id}`).then((r) => r.status),
      ]);
      const statuses = [(await claim(a)).status, (await claim(b)).status];
      if (paid === 200 && changed === 200) expect(statuses).toEqual(['PAID', 'APPROVED']); // taken out first, then paid
      else if (paid === 200) expect(statuses).toEqual(['PAID', 'PAID']);
      else expect(statuses).toEqual(['APPROVED', 'APPROVED']);
    }
  });

  it('gives batches made at the same moment their own numbers', async () => {
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push(await approved(dev, 10));
    const made = await Promise.all(ids.map((id) => batchOf(id)));
    expect(new Set(made.map((b) => b.number)).size).toBe(4);
  });

  it('handles a full batch of 500 claims', async () => {
    const seed = await prisma.expense.findUniqueOrThrow({ where: { id: await approved(dev, 1) } });
    const owners = [dev.id, dana.id, lead.id];
    await prisma.expense.createMany({ data: Array.from({ length: 499 }, (_, i) => ({ ...seed, id: undefined, userId: owners[i % 3] })) });
    const ids = (await prisma.expense.findMany({ select: { id: true } })).map((e) => e.id);
    const batch = await batchOf(...ids);
    expect(batch).toMatchObject({ total: '500' });
    await pay(fin, batch).expect(200);
    expect(await prisma.expense.count({ where: { status: 'PAID', paymentReference: 'UTR-1' } })).toBe(500);
  }, 60_000);
});
