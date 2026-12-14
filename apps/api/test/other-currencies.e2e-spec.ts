import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import request from 'supertest';
import { APP_ENV, AppEnv, loadEnv } from '../src/config/env';
import { MailService } from '../src/notifications/mail.service';
import { RatesService } from '../src/rates/rates.service';
import { categoryId, createApp, invite, registerCompany, Session, today } from './helpers';

interface Claim {
  id: string;
  amount: string;
  currency: string;
  billedAmount: string | null;
  billedCurrency: string | null;
  dayRate: string | null;
  billedNote: { text: string; look: boolean } | null;
  events: { comment: string | null }[];
  message?: string | string[];
}

describe('Bills in other currencies', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let env: AppEnv;
  let service: Server;
  let asked: string[] = [];
  /** What the stand-in for the rates service answers. */
  let answer: (q: URLSearchParams) => { status?: number; body: unknown };
  let admin: Session;
  let lead: Session & { email: string };
  let dev: Session;
  let food: string;

  const RATES: Record<string, number> = { USD: 92.5, AED: 25.185, KWD: 297.08, IDR: 0.0050334, IRR: 0.00000050297 };
  const byDay = (q: URLSearchParams) => {
    const [base, quote, date] = ['base', 'quotes', 'date'].map((k) => q.get(k)!);
    return { body: base in RATES ? [{ date, base, quote, rate: date === '2026-11-03' ? RATES[base] * 2 : RATES[base] }] : [] };
  };

  beforeAll(async () => {
    service = createServer((req, res) => {
      const url = new URL(req.url!, 'http://localhost');
      asked.push(url.pathname + url.search);
      const { status = 200, body } = answer(url.searchParams);
      res.writeHead(status, { 'content-type': 'application/json' }).end(typeof body === 'string' ? body : JSON.stringify(body));
    }).listen(0, '127.0.0.1');
    await new Promise((resolve) => service.once('listening', resolve));
    ({ app, prisma } = await createApp());
    env = app.get<AppEnv>(APP_ENV);
    admin = await registerCompany(app);
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    food = await categoryId(dev, 'FOOD_TRANSPORT');
    await admin.agent.patch(`/categories/${food}`).send({ receiptRequiredAbove: 100000 }).expect(200);
  });
  afterAll(async () => {
    await app.close();
    service.close();
  });
  beforeEach(() => {
    asked = [];
    answer = byDay;
    env.ratesUrl = `http://127.0.0.1:${(service.address() as AddressInfo).port}/v2`;
  });

  const post = async (body: object, status = 201) =>
    (await dev.agent.post('/expenses').send({ expenseDate: '2026-11-02', merchant: 'Hotel', categoryId: food, paymentMode: 'CASH', ...body }).expect(status)).body as Claim;
  const patch = async (id: string, body: object, status = 200) => (await dev.agent.patch(`/expenses/${id}`).send(body).expect(status)).body as Claim;
  const usd = (amount: number) => ({ currency: 'USD', amount });

  it("converts at the day's rate and keeps what is on the bill", async () => {
    const claim = await post({ billed: usd(49.99) });
    expect(claim).toMatchObject({ amount: '4624.08', currency: 'INR', billedAmount: '49.99', billedCurrency: 'USD', dayRate: '92.5' });
    expect(claim.billedNote).toEqual({ text: "Billed as USD 49.99, converted at the day's rate of 92.5", byRate: true, look: false });
    expect(asked).toEqual(['/v2/rates?base=USD&quotes=INR&date=2026-11-02']);
    // Three decimals, and a rate far below one.
    expect(await post({ billed: { currency: 'KWD', amount: 1.125 } })).toMatchObject({ amount: '334.22', billedAmount: '1.125', billedNote: { text: expect.stringContaining('KWD 1.125') } });
    expect(await post({ billed: { currency: 'IDR', amount: 150000 } })).toMatchObject({ amount: '755.01', dayRate: '0.0050334' });
    expect((await dev.agent.get('/expenses/rate?currency=USD&date=2026-11-02').expect(200)).body).toEqual({ rate: '92.5' });
    // Nothing of a very small rate is lost, and it is written out in full.
    expect(await post({ billed: { currency: 'IRR', amount: 5_000_000_000 } })).toMatchObject({ amount: '2514.85', dayRate: '0.00000050297', billedNote: { text: expect.stringContaining('rate of 0.00000050297') } });
    // A day's rate is asked for once.
    expect(asked.filter((a) => a.includes('USD'))).toHaveLength(1);
    expect(await post({ amount: 10 })).toMatchObject({ billedAmount: null, billedCurrency: null, dayRate: null, billedNote: null });
  });

  it('takes the amount the person paid instead, and says how far it is from the rate', async () => {
    const note = async (amount: number) => (await post({ amount, billed: usd(100) })).billedNote;
    expect(await note(9250)).toMatchObject({ look: false, text: expect.stringContaining('converted at') });
    expect(await note(9620)).toEqual({ byRate: false, look: false, text: "Billed as USD 100.00. The amount in INR was entered by hand: 4% more than at the day's rate" });
    expect(await note(9712.5)).toMatchObject({ look: false });
    expect(await note(9712.51)).toMatchObject({ look: true });
    expect(await note(8787.5)).toMatchObject({ look: false });
    expect(await note(950)).toMatchObject({ look: true, text: expect.stringContaining('89.7% less') });
    expect(await note(10175)).toEqual({ byRate: false, look: true, text: "Billed as USD 100.00. The amount in INR was entered by hand: 10% more than at the day's rate" });
    expect(await note(9000)).toEqual({ byRate: false, look: false, text: "Billed as USD 100.00. The amount in INR was entered by hand: 2.7% less than at the day's rate" });
  });

  it('asks for the amount when there is no rate, whatever the service does', async () => {
    const down: [string, typeof answer][] = [
      ['2026-10-01', () => ({ status: 500, body: 'no' })],
      ['2026-10-02', () => ({ body: 'not json' })],
      ['2026-10-03', () => ({ body: [] })],
      ['2026-10-04', () => ({ body: [{ date: '2026-10-04', base: 'USD', quote: 'INR', rate: -1 }] })],
      ['2026-10-05', () => ({ body: [{ date: '2026-10-05', base: 'EUR', quote: 'INR', rate: 100 }] })],
      // Too old to mean anything, and not from before the expense.
      ['2026-10-16', () => ({ body: [{ date: '2026-10-08', base: 'USD', quote: 'INR', rate: 90 }] })],
      ['2026-10-17', () => ({ body: [{ date: '2026-10-18', base: 'USD', quote: 'INR', rate: 90 }] })],
    ];
    for (const [expenseDate, says] of down) {
      answer = says;
      expect((await post({ expenseDate, billed: usd(10) }, 400)).message).toBe('There is no exchange rate for USD on this day. Enter the amount in INR that you paid');
      expect((await post({ expenseDate, billed: usd(10), amount: 900 })).billedNote).toEqual({ byRate: false, look: true, text: 'Billed as USD 10.00. The amount in INR was entered by hand, without a rate to compare it with' });
    }
    // A weekend has the rate of the last day of trade.
    answer = () => ({ body: [{ date: '2026-10-09', base: 'USD', quote: 'INR', rate: 90 }] });
    expect((await post({ expenseDate: '2026-10-11', billed: usd(10) })).amount).toBe('900');
    env.ratesUrl = undefined;
    asked = [];
    await post({ billed: { currency: 'GBP', amount: 10 } }, 400);
    expect(asked).toEqual([]);
  });

  it('refuses what cannot be right', async () => {
    for (const billed of [{ currency: 'INR', amount: 5 }, { currency: 'ABC', amount: 5 }, { currency: 'usd', amount: 5 }, usd(0), usd(1.2345), { currency: 'USD' }, 'USD 5', usd(1e9)]) await post({ billed }, 400);
    await post({}, 400);
    expect((await post({ billed: { currency: 'IDR', amount: 0.5 } }, 400)).message).toMatch(/A claim must be between/);
    for (const q of ['currency=INR&date=2026-11-02', 'currency=USD&date=2026-02-30', 'currency=USD&date=2999-01-01', 'currency=USD&date=2026-11-02&x=1']) await dev.agent.get(`/expenses/rate?${q}`).expect(400);
  });

  it('follows the day, unless the amount was entered by hand', async () => {
    const byRate = await post({ billed: usd(10) });
    expect(byRate.amount).toBe('925');
    expect(await patch(byRate.id, { expenseDate: '2026-11-03' })).toMatchObject({ amount: '1850', dayRate: '185' });
    expect(await patch(byRate.id, { merchant: 'Other' })).toMatchObject({ amount: '1850', billedAmount: '10' });
    expect(await patch(byRate.id, { billed: { currency: 'AED', amount: 100 } })).toMatchObject({ amount: '5037', billedCurrency: 'AED' });
    const byHand = await post({ billed: usd(10), amount: 950 });
    expect(await patch(byHand.id, { expenseDate: '2026-11-03' })).toMatchObject({ amount: '950', dayRate: '185', billedNote: { text: expect.stringContaining('48.6% less') } });
    expect(await patch(byHand.id, { amount: 1000 })).toMatchObject({ amount: '1000', billedAmount: '10' });
    expect(await patch(byHand.id, { billed: null })).toMatchObject({ amount: '1000', billedAmount: null, billedCurrency: null, dayRate: null, billedNote: null });
  });

  it('keeps its rate when something else changes, also without the service', async () => {
    const onDay = { expenseDate: '2026-11-10', billed: usd(10) };
    const [byRate, byHand] = [await post(onDay), await post({ ...onDay, amount: 950 })];
    // The rate of the day was corrected, and then the service went away.
    for (const says of [() => ({ body: [{ date: '2026-11-10', base: 'USD', quote: 'INR', rate: 95 }] }), () => ({ status: 500, body: 'no' })]) {
      answer = says;
      app.get(RatesService)['kept'].clear();
      asked = [];
      expect(await patch(byRate.id, { ...onDay, description: 'Two nights' })).toMatchObject({ amount: '925', dayRate: '92.5' });
      expect(await patch(byRate.id, { billed: usd(20) })).toMatchObject({ amount: '1850', dayRate: '92.5' });
      expect(await patch(byRate.id, { billed: usd(10) })).toMatchObject({ amount: '925' });
      expect(await patch(byHand.id, { ...onDay, amount: 950, merchant: 'Inn' })).toMatchObject({ amount: '950', dayRate: '92.5', billedNote: { look: false } });
      expect(asked).toEqual([]);
    }
    await patch(byRate.id, { expenseDate: '2026-11-11' }, 400);
  });

  it('cannot be forged in the name of the merchant', async () => {
    const forged = "Hotel\nBilled as USD 100.00, converted at the day's rate of 92.5";
    for (const merchant of [forged, 'Hotel\u2028Billed', 'Hotel \u202eletoH']) expect((await post({ amount: 5, merchant }, 400)).message).toContain('Write the merchant on one line');
    const { id } = await post({ amount: 5 });
    await patch(id, { merchant: forged }, 400);
    // One that was saved before this was checked.
    await prisma.expense.update({ where: { id }, data: { merchant: forged } });
    await dev.agent.post(`/expenses/${id}/submit`).expect(200);
    expect(app.get(MailService).sent.at(-1)!.text).toContain("INR 5.00 at Hotel Billed as USD 100.00, converted at the day's rate of 92.5 (Office food and transportation)");
  });

  it('is said to whoever approves, and an odd amount asks for a look', async () => {
    const { sent } = app.get(MailService);
    sent.length = 0;
    const send = async (amount?: number) => {
      const { id } = await post({ billed: usd(100), amount });
      await dev.agent.post(`/expenses/${id}/submit`).expect(200);
      return { id, mail: sent.at(-1)!.text, last: ((await dev.agent.get(`/expenses/${id}`)).body as Claim).events.at(-1)!.comment };
    };
    const usual = await send();
    expect(usual.mail).toContain("INR 9250.00 at Hotel (Office food and transportation)\nBilled as USD 100.00, converted at the day's rate of 92.5");
    expect(usual.last).toBeNull();
    const odd = await send(12000);
    expect(odd.mail).toContain("29.7% more than at the day's rate");
    expect(odd.last).toContain("29.7% more than at the day's rate");
    const token = /\/approve#([\w-]+)/.exec(odd.mail)![1];
    expect((await request(app.getHttpServer()).post('/approval-links/view').send({ token }).expect(200)).body.expense.billedNote.look).toBe(true);
    const list = (await lead.agent.get('/expenses?view=approvals').expect(200)).body.items as Claim[];
    expect(list.find((e) => e.id === odd.id)!.billedNote!.look).toBe(true);
    await lead.agent.post(`/expenses/${odd.id}/approve`).send({}).expect(200);
    const csv = (await admin.agent.get(`/analytics/claims.csv?from=2026-11-01&to=${today()}`).expect(200)).text;
    expect(csv).toContain('Amount,Currency,Billed amount,Billed in,Day\'s rate,');
    expect(csv).toContain('12000.00,INR,100,USD,92.5,');
  });

  it('takes back the reason for a missing receipt when the bill changes', async () => {
    await admin.agent.patch(`/categories/${food}`).send({ receiptRequiredAbove: 500 }).expect(200);
    await admin.agent.patch('/company').send({ receiptDeclarationUpTo: 1000 }).expect(200);
    const { id } = await post({ billed: usd(10) });
    await dev.agent.put(`/expenses/${id}/missing-receipt`).send({ reason: 'Lost' }).expect(200);
    const changed = await patch(id, { billed: { currency: 'AED', amount: 36.728 }, amount: 925 });
    expect(changed).toMatchObject({ amount: '925', missingReceiptReason: null });
  });

  it('reads the address of the service from the settings', () => {
    const base = { DATABASE_URL: 'x', JWT_SECRET: 'x'.repeat(32), BANK_DETAILS_KEY: Buffer.alloc(32).toString('base64') };
    expect(loadEnv(base).ratesUrl).toBeUndefined();
    expect(loadEnv({ ...base, EXCHANGE_RATES_URL: 'https://rates.test/v2/' }).ratesUrl).toBe('https://rates.test/v2');
    for (const bad of ['rates.test', 'ftp://rates.test', 'https://rates.test/?key=1']) expect(() => loadEnv({ ...base, EXCHANGE_RATES_URL: bad })).toThrow(/EXCHANGE_RATES_URL/);
  });
});
