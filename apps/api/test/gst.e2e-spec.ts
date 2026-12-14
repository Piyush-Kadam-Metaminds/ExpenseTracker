import { INestApplication } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import request from 'supertest';
import { PdfText } from '../src/analytics/pdf-text';
import { gstinCheck, isGstin } from '../src/common/gst';
import { categoryId, createApp, invite, PNG, registerCompany, Session, today } from './helpers';
import { sheets } from './workbook';

const RANGE = 'from=2026-04-01&to=2026-06-30';
/** A made-up number that passes the check. */
const gstin = (state: string, pan = 'ABCDE1234F') => {
  const first = `${state}${pan}1Z`;
  return first + gstinCheck(first);
};
const OWN = gstin('27', 'ZZZZZ9999Z');
const LOCAL = gstin('27');
const KARNATAKA = gstin('29');

describe('GST', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let fin: Session;
  let dev: Session;
  let tenantId: string;
  let cloud: string;
  let food: string;
  let invoices = 0;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app, 'Acme IT');
    fin = await invite(app, admin, { name: 'Fin', roles: ['FINANCE', 'EMPLOYEE'], managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: admin.id });
    tenantId = (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).tenantId;
    cloud = await categoryId(dev, 'CLOUD');
    food = await categoryId(dev, 'FOOD_TRANSPORT');
    await admin.agent.patch('/company').send({ gstin: OWN.toLowerCase() }).expect(200);
  });
  afterAll(() => app.close());
  afterEach(async () => {
    await prisma.expense.deleteMany({});
  });

  const draft = (gst?: unknown, extra = {}) => ({ expenseDate: today(), merchant: 'AWS', amount: 118, categoryId: cloud, paymentMode: 'CASH', gst, ...extra });
  const file = async (gst?: unknown, extra = {}) => (await dev.agent.post('/expenses').send(draft(gst, extra)).expect(201)).body as Record<string, unknown> & { id: string };
  /** An approved claim of ₹118 with ₹18 GST and a receipt, unless told otherwise. */
  const approved = async (extra: Partial<Prisma.ExpenseUncheckedCreateInput> = {}, receipt = true, who = dev, tenant = tenantId) => {
    const e = await prisma.expense.create({
      data: {
        tenantId: tenant, userId: who.id, expenseDate: new Date('2026-05-10'), merchant: 'AWS', amount: 118, currency: 'INR', categoryId: cloud, paymentMode: 'CASH',
        status: 'APPROVED', submittedAt: new Date(), decidedAt: new Date(), supplierGstin: LOCAL, invoiceNumber: `A/${++invoices}`, cgst: 9, sgst: 9, ...extra,
      },
    });
    if (receipt) await prisma.receipt.create({ data: { tenantId: tenant, expenseId: e.id, fileName: 'a.png', mimeType: 'image/png', sizeBytes: 1, sha256: '0'.repeat(64), storageKey: e.id } });
    return e.id;
  };
  type Report = { company: { gstin: string | null }; totals: Record<string, string | number>[]; items: { id: string; credit: string; issues: string[]; merchant: string }[] };
  const report = async (s: Session, query = RANGE) => (await s.agent.get(`/analytics/gst?${query}`).expect(200)).body as Report;
  const download = async (s: Session, file: string, query = RANGE, status = 200) =>
    (await s.agent.get(`/analytics/gst.${file}?${query}`).buffer(true).parse((r, done) => {
      const parts: Buffer[] = [];
      r.on('data', (d: Buffer) => parts.push(d));
      r.on('end', () => done(null, Buffer.concat(parts)));
    }).expect(status)).body as Buffer;

  it('knows a GSTIN from a typing mistake', () => {
    // Two published examples, so the check is not only compared with itself.
    for (const good of ['27AAPFU0939F1ZV', '09AAACT2727Q1ZU', LOCAL, KARNATAKA, gstin('38'), gstin('97'), gstin('99')]) expect([good, isGstin(good)]).toEqual([good, true]);
    for (const bad of ['27AAPFU0939F1ZW', '27AAPFU0993F1ZV', '72AAPFU0939F1ZV', '27aapfu0939f1zv', '27AAPFU0939F1Z', gstin('00'), gstin('39'), '', null, 27]) expect([bad, isGstin(bad)]).toEqual([bad, false]);
  });

  it('keeps what the bill says on a claim', async () => {
    const e = await file({ supplierGstin: ` ${LOCAL.toLowerCase()} `, invoiceNumber: ' inv/26-1 ', cgst: 9, sgst: 9 });
    expect(e).toMatchObject({ supplierGstin: LOCAL, invoiceNumber: 'INV/26-1', cgst: '9', sgst: '9', igst: '0' });
    const edit = async (body: object, status = 200) => (await dev.agent.patch(`/expenses/${e.id}`).send(body).expect(status)).body as object;
    // Left out means unchanged; sent means as a whole.
    expect(await edit({ merchant: 'Amazon' })).toMatchObject({ supplierGstin: LOCAL, cgst: '9' });
    expect(await edit({ gst: { igst: 18, supplierGstin: '' } })).toMatchObject({ supplierGstin: null, invoiceNumber: null, cgst: '0', igst: '18' });
    // The GST is part of the amount, so a lower amount has to fit it.
    expect(await edit({ amount: 20 }, 400)).toMatchObject({ message: expect.stringMatching(/GST is too high/) });
    expect(await edit({ gst: null, amount: 20 })).toMatchObject({ igst: '0', amount: '20' });
    expect(await file()).toMatchObject({ supplierGstin: null, cgst: '0' });
  });

  it('refuses what cannot be on a bill', async () => {
    const whole = await dev.agent.post('/expenses').send(draft({ supplierGstin: 'x', cgst: -1 })).expect(400);
    // Our own sentences as they are, the standard ones with the field they are about.
    expect(whole.body.message).toEqual([expect.stringMatching(/^That is not a valid GSTIN\./), 'gst.cgst must not be less than 0']);
    const refused = async (gst: unknown, message: RegExp) => {
      const res = await dev.agent.post('/expenses').send(draft(gst)).expect(400);
      expect([res.body.message].flat().join('. ')).toMatch(message);
    };
    await refused({ supplierGstin: LOCAL.slice(0, 14) + (LOCAL.endsWith('A') ? 'B' : 'A') }, /not a valid GSTIN/);
    await refused({ supplierGstin: OWN }, /your own company's GSTIN/);
    await refused({ invoiceNumber: '12345678901234567' }, /at most 16/);
    await refused({ invoiceNumber: 'A\u0000B' }, /cannot be used/);
    await refused({ cgst: 9, sgst: 9, igst: 18 }, /not both/);
    await refused({ cgst: 9 }, /same amount/);
    await refused({ igst: 36 }, /too high/);
    for (const bad of [{ igst: -1 }, { igst: 1.005 }, { igst: '18' }, { cess: 1 }, 'x', [1]]) await dev.agent.post('/expenses').send(draft(bad)).expect(400);
    await file({ igst: 33.7 }); // 40% of 84.30

    const dollars = await registerCompany(app, 'US Co');
    const { tenantId: t } = await prisma.user.findUniqueOrThrow({ where: { id: dollars.id } });
    await prisma.tenant.update({ where: { id: t }, data: { baseCurrency: 'USD' } });
    const theirs = { ...draft({ igst: 18 }), categoryId: await categoryId(dollars, 'CLOUD') };
    await dollars.agent.post('/expenses').send(theirs).expect(400);
    await dollars.agent.post('/expenses').send({ ...theirs, gst: undefined }).expect(201);
  });

  it('keeps the GST within the amount when both change at once', async () => {
    for (let i = 0; i < 10; i++) {
      const e = await file();
      const tries = await Promise.all([{ amount: 10 }, { gst: { igst: 18 } }].map((body) => dev.agent.patch(`/expenses/${e.id}`).send(body)));
      expect(tries.map((t) => t.status).filter((s) => ![200, 400, 409].includes(s))).toEqual([]);
      const { amount, igst } = await prisma.expense.findUniqueOrThrow({ where: { id: e.id } });
      expect([amount.toString(), igst.toString()]).not.toEqual(['10', '18']);
    }
  });

  it('lets finance complete an approved claim, and only that', async () => {
    const id = await approved({ supplierGstin: null, invoiceNumber: null, cgst: 0, sgst: 0, status: 'PAID' });
    const gst = { supplierGstin: LOCAL, invoiceNumber: 'A-1', cgst: 9, sgst: 9 };
    expect((await dev.agent.get(`/expenses/${id}`).expect(200)).body.permissions.canEditGst).toBe(false);
    await dev.agent.put(`/expenses/${id}/gst`).send(gst).expect(403);
    const other = await registerCompany(app, 'Other Co');
    await other.agent.put(`/expenses/${id}/gst`).send(gst).expect(404);
    await request(app.getHttpServer()).put(`/expenses/${id}/gst`).send(gst).expect(401);
    await fin.agent.put(`/expenses/${id}/gst`).send({ igst: 100 }).expect(400);
    await fin.agent.put(`/expenses/${id}/gst`).send({ ...gst, amount: 1 }).expect(400);

    expect((await fin.agent.get(`/expenses/${id}`).expect(200)).body.permissions.canEditGst).toBe(true);
    const saved = (await fin.agent.put(`/expenses/${id}/gst`).send(gst).expect(200)).body;
    expect(saved).toMatchObject({ ...gst, cgst: '9', sgst: '9', amount: '118', status: 'PAID' });
    // Saved again without a change, it leaves no trace.
    await fin.agent.put(`/expenses/${id}/gst`).send(gst).expect(200);
    const events = (await dev.agent.get(`/expenses/${id}`).expect(200)).body.events;
    expect(events).toEqual([expect.objectContaining({ action: 'UPDATED', actor: { id: fin.id, name: 'Fin' }, fromStatus: 'PAID', toStatus: 'PAID', comment: `GST details: supplier ${LOCAL}, invoice A-1, CGST 9.00, SGST 9.00. Before: none.` })]);

    // Not their own claim, nor one that is still being decided.
    const own = await approved({}, true, fin);
    await fin.agent.put(`/expenses/${own}/gst`).send(gst).expect(403);
    for (const status of ['DRAFT', 'SUBMITTED', 'SENT_BACK', 'REJECTED'] as const) await fin.agent.put(`/expenses/${await approved({ status })}/gst`).send(gst).expect(409);
  });

  it('sorts approved claims by what stands in the way of the credit', async () => {
    const made: Record<string, string> = {
      ready: await approved({ igst: 18, cgst: 0, sgst: 0, supplierGstin: KARNATAKA }),
      paid: await approved({ status: 'PAID', expenseDate: new Date('2026-06-30') }),
      noGstin: await approved({ supplierGstin: null }),
      noInvoice: await approved({ invoiceNumber: null }),
      noTax: await approved({ cgst: 0, sgst: 0 }),
      noReceipt: await approved({}, false),
      otherState: await approved({ supplierGstin: KARNATAKA }),
      own: await approved({ supplierGstin: OWN }),
      twice: await approved({ invoiceNumber: 'INV/26-1' }),
      lastYear: await approved({ invoiceNumber: 'INV/7' }),
      meal: await approved({ categoryId: food, invoiceNumber: null }),
      bare: await approved({ supplierGstin: null, invoiceNumber: null, cgst: 0, sgst: 0 }),
    };
    await approved({ invoiceNumber: 'INV 26-1', expenseDate: new Date('2027-03-31') }); // outside the period, same year
    await approved({ invoiceNumber: 'INV/7', expenseDate: new Date('2026-03-31') }); // numbers start again in April
    await approved({ invoiceNumber: 'INV/7', status: 'DRAFT' });
    await approved({ invoiceNumber: 'INV/7', supplierGstin: KARNATAKA, expenseDate: new Date('2026-07-01') });
    await approved({ expenseDate: new Date('2026-07-01') });
    await approved({ categoryId: food, supplierGstin: null, invoiceNumber: null, cgst: 0, sgst: 0 }); // nothing to look for
    await approved({ expenseDate: new Date('2026-03-31') });
    await approved({ status: 'SUBMITTED' });

    const all = await report(fin);
    const found = Object.fromEntries(Object.entries(made).map(([name, id]) => [name, all.items.find((i) => i.id === id)]).map(([name, i]) => [name, i && typeof i === 'object' ? [i.credit, ...i.issues] : null]));
    expect(found).toEqual({
      ready: ['READY'],
      paid: ['READY'],
      noGstin: ['CHECK', 'GSTIN'],
      noInvoice: ['CHECK', 'INVOICE'],
      noTax: ['CHECK', 'TAX'],
      noReceipt: ['CHECK', 'RECEIPT'],
      otherState: ['CHECK', 'OTHER_STATE'],
      own: ['CHECK', 'OWN_GSTIN'],
      twice: ['CHECK', 'REPEATED'],
      lastYear: ['READY'],
      meal: ['NO_CREDIT', 'CATEGORY', 'INVOICE'],
      bare: null,
    });
    expect(all.items).toHaveLength(11);
    expect(all.company.gstin).toBe(OWN);
    expect(all.totals).toEqual([
      { credit: 'READY', count: 3, amount: '354', cgst: '18', sgst: '18', igst: '18' },
      { credit: 'CHECK', count: 7, amount: '826', cgst: '54', sgst: '54', igst: '0' },
      { credit: 'NO_CREDIT', count: 1, amount: '118', cgst: '9', sgst: '9', igst: '0' },
      { credit: 'NO_DETAILS', count: 1, amount: '118', cgst: '0', sgst: '0', igst: '0' },
    ]);
    expect((await report(fin, `${RANGE}&credit=NO_DETAILS`)).items.map((i) => i.id)).toEqual([made.bare]);
    const pages = [await report(fin, `${RANGE}&credit=CHECK&limit=4`), await report(fin, `${RANGE}&credit=CHECK&limit=4&offset=4`)].flatMap((r) => r.items.map((i) => i.id));
    expect(new Set(pages)).toEqual(new Set([made.noGstin, made.noInvoice, made.noTax, made.noReceipt, made.otherState, made.own, made.twice]));

    // The admin decides which categories carry credit; without a GSTIN no state is foreign.
    await admin.agent.patch(`/categories/${food}`).send({ gstCredit: true }).expect(200);
    await admin.agent.patch('/company').send({ gstin: '' }).expect(200);
    const after = await report(fin);
    expect(after.items.find((i) => i.id === made.meal)).toMatchObject({ credit: 'CHECK', issues: ['INVOICE'] });
    expect(after.items.find((i) => i.id === made.otherState)).toMatchObject({ credit: 'READY' });
    await admin.agent.patch(`/categories/${food}`).send({ gstCredit: false }).expect(200);
    await admin.agent.patch('/company').send({ gstin: OWN }).expect(200);
  });

  it('shows the report and the settings only to those they are for', async () => {
    const other = await registerCompany(app, 'Other Co');
    await approved();
    for (const path of ['gst', 'gst.csv', 'gst.xlsx', 'gst.pdf']) {
      await dev.agent.get(`/analytics/${path}?${RANGE}`).expect(403);
      await request(app.getHttpServer()).get(`/analytics/${path}?${RANGE}`).expect(401);
      for (const bad of ['from=2026-02-30&to=2026-03-01', 'from=2026-05-02&to=2026-05-01', `${RANGE}&nope=1`]) await fin.agent.get(`/analytics/${path}?${bad}`).expect(400);
    }
    expect(await report(other)).toMatchObject({ company: { gstin: null }, items: [] });
    for (const s of [fin, dev]) {
      await s.agent.patch(`/categories/${food}`).send({ gstCredit: true }).expect(403);
      await s.agent.patch('/company').send({ gstin: LOCAL }).expect(403);
    }
    await other.agent.patch(`/categories/${food}`).send({ gstCredit: true }).expect(404);
    await admin.agent.patch(`/categories/${food}`).send({ gstCredit: null }).expect(400);
    await admin.agent.patch(`/categories/${food}`).send({ code: 'X', gstCredit: true }).expect(400);
    await admin.agent.patch('/company').send({ gstin: '27AAPFU0939F1ZW' }).expect(400);
    // Other settings leave it alone.
    expect((await admin.agent.patch('/company').send({ approvalSlaHours: 48 }).expect(200)).body.gstin).toBe(OWN);
    const start = (await other.agent.get('/categories').expect(200)).body as { code: string; gstCredit: boolean }[];
    expect(start.filter((c) => !c.gstCredit).map((c) => c.code).sort()).toEqual(['CLIENT_MEETING', 'FOOD_TRANSPORT']);
  });

  it('makes files with the same figures', async () => {
    await approved({ merchant: '=1+1 <b>', invoiceNumber: '-12' });
    await approved({ supplierGstin: KARNATAKA, expenseDate: new Date('2026-05-11') });
    await approved({ supplierGstin: null, invoiceNumber: null, cgst: 0, sgst: 0 });

    const book = sheets(await download(fin, 'xlsx'));
    expect(Object.keys(book)).toEqual(['GST input report', 'Totals', 'About this file']);
    expect(book['GST input report'][0]).toMatchObject({
      Date: 'n2:46152', Supplier: 't:=1+1 <b>', 'Supplier GSTIN': `t:${LOCAL}`, 'Invoice number': 't:-12', Amount: 'n3:118.00', 'Before GST': 'n3:100.00',
      CGST: 'n3:9.00', 'SGST or UTGST': 'n3:9.00', IGST: 'n3:0.00', 'Total GST': 'n3:18.00', 'GST credit': 't:Complete', Status: 't:Approved',
    });
    expect(book['GST input report'][1]).toMatchObject({ 'GST credit': 't:To check', 'To check': 't:State tax of another state' });
    expect(book.Totals.map((r) => [r['GST credit'], r.Claims, r['Total GST']])).toEqual([
      ['t:Complete', 'n4:1', 'n3:18.00'],
      ['t:To check', 'n4:1', 'n3:18.00'],
      ['t:No credit', 'n4:0', 'n3:0.00'],
      ['t:No GST details, not in this report', 'n4:1', 'n3:0.00'],
    ]);

    const csv = (await download(fin, 'csv')).toString().trim().split('\r\n');
    expect(csv).toHaveLength(3);
    expect(csv[1]).toContain(`2026-05-10,'=1+1 <b>,${LOCAL},'-12,Dev,`);
    expect(csv[2]).toContain(',118.00,100.00,9.00,9.00,0.00,18.00,CHECK,OTHER_STATE,APPROVED,');

    const line = jest.spyOn(PdfText.prototype, 'line');
    const pdf = await download(fin, 'pdf');
    const drawn = line.mock.calls.map((c) => c[0]);
    line.mockRestore();
    expect(pdf.toString('latin1', 0, 5)).toBe('%PDF-');
    expect(drawn).toEqual(expect.arrayContaining(['GST input report', LOCAL, KARNATAKA, '₹18.00 GST in 1 claim', '1 claim of ₹118.00 without any GST details, in categories with GST credit', 'Client meeting expenses; Office food and transportation', OWN]));
    for (const f of ['xlsx', 'pdf', 'csv']) await download(fin, f, 'from=2020-01-01&to=2020-01-31');
  });

  it('follows a claim from the form to the report', async () => {
    const e = await file({ supplierGstin: LOCAL, invoiceNumber: 'E2E-1', cgst: 9, sgst: 9 }, { details: { provider: 'AWS', accountId: '1', billingMonth: '2026-11' } });
    await dev.agent.post(`/expenses/${e.id}/receipts`).attach('file', PNG, 'a.png').expect(201);
    await dev.agent.post(`/expenses/${e.id}/submit`).expect(200);
    const month = `from=${today()}&to=${today()}`;
    expect((await report(fin, month)).items).toEqual([]);
    await admin.agent.post(`/expenses/${e.id}/approve`).send({}).expect(200);
    expect((await report(fin, month)).items).toMatchObject([{ id: e.id, credit: 'READY', invoiceNumber: 'E2E-1' }]);
  });
});
