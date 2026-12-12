import { INestApplication } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { inflateRawSync } from 'node:zlib';
import { PdfText, runs } from '../src/analytics/pdf-text';
import { toXlsx } from '../src/analytics/xlsx';
import { categoryId, createApp, invite, registerCompany, Session } from './helpers';

const RANGE = 'from=2026-04-01&to=2026-06-30';
const FILES = ['claims.xlsx', 'claims.pdf', 'summary.xlsx', 'summary.pdf'];

/** The files inside a zip, read by its table of contents. */
function unzip(zip: Buffer): Map<string, string> {
  const files = new Map<string, string>();
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const [size, name, extra, comment, local] = [zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)];
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    files.set(zip.toString('utf8', at + 46, at + 46 + name), inflateRawSync(zip.subarray(start, start + size)).toString('utf8'));
    at += 46 + name + extra + comment;
  }
  return files;
}

const plain = (xml: string) => xml.replace(/&#13;/g, '\r').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/_x005F_/g, '_');

/** Each sheet as rows of "kind:value", where the kind is t for text and n2, n3… for numbers with that style. */
function sheets(file: Buffer): Record<string, Record<string, string>[]> {
  const files = unzip(file);
  const names = [...files.get('xl/workbook.xml')!.matchAll(/<sheet name="([^"]*)"/g)].map((m) => plain(m[1]));
  return Object.fromEntries(
    names.map((name, i) => {
      const xml = files.get(`xl/worksheets/sheet${i + 1}.xml`)!;
      const rows = [...xml.matchAll(/<row r="\d+">(.*?)<\/row>/gs)].map((row) =>
        Object.fromEntries([...row[1].matchAll(/<c r="([A-Z]+)\d+" s="(\d)"(?: t="inlineStr")?>(?:<is><t xml:space="preserve">(.*?)<\/t><\/is>|<v>(.*?)<\/v>)<\/c>/gs)].map((c) => [c[1], c[3] !== undefined ? `t:${plain(c[3])}` : `n${c[2]}:${c[4]}`])),
      );
      const headings = rows[0];
      return [name, rows.slice(1).map((r) => Object.fromEntries(Object.entries(r).map(([column, value]) => [headings[column].slice(2), value])))];
    }),
  );
}

describe('Report files', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let fin: Session;
  let lead: Session;
  let dev: Session;
  let ops: Session;
  let tenantId: string;
  let food: string;
  let cloud: string;
  let project: string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app, 'Zenith & Sons <IT>');
    fin = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'], managerId: admin.id });
    lead = await invite(app, admin, { name: 'Lead', managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    ops = await invite(app, admin, { name: 'Omar', managerId: admin.id });
    tenantId = (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).tenantId;
    food = await categoryId(dev, 'FOOD_TRANSPORT');
    cloud = await categoryId(dev, 'CLOUD');
    project = (await admin.agent.post('/projects').send({ name: 'Web', code: 'WEB', client: 'Acme', billable: true }).expect(201)).body.id;
  });
  afterAll(() => app.close());
  afterEach(async () => {
    await prisma.expense.deleteMany({});
    await prisma.budget.deleteMany({});
  });

  const data = (s: Session, amount: number | string, extra: Partial<Prisma.ExpenseUncheckedCreateInput> = {}): Prisma.ExpenseCreateManyInput => ({
    tenantId,
    userId: s.id,
    expenseDate: new Date('2026-05-10'),
    merchant: 'Cafe',
    amount,
    currency: 'INR',
    categoryId: food,
    paymentMode: 'PERSONAL_CARD',
    status: 'APPROVED',
    submittedAt: new Date('2026-05-11T06:00:00Z'),
    decidedAt: new Date('2026-05-11T12:00:00Z'),
    ...extra,
  });
  const claim = (...args: Parameters<typeof data>) => prisma.expense.create({ data: data(...args) });
  const get = async (s: Session, file: string, query = RANGE, status = 200) => {
    const res = await s.agent
      .get(`/analytics/${file}?${query}`)
      .buffer(true)
      .parse((r, done) => {
        const parts: Buffer[] = [];
        r.on('data', (d: Buffer) => parts.push(d));
        r.on('end', () => done(null, Buffer.concat(parts)));
      })
      .expect(status);
    return { headers: res.headers, body: res.body as Buffer };
  };
  const workbook = async (s: Session, file: string, query = RANGE) => sheets((await get(s, file, query)).body);
  /** Everything a PDF says, in the order it was drawn. */
  const drawn = async (s: Session, file: string, query = RANGE) => {
    const line = jest.spyOn(PdfText.prototype, 'line');
    try {
      const { body } = await get(s, file, query);
      expect([body.toString('latin1', 0, 5), body.toString('latin1', body.length - 6).trim()]).toEqual(['%PDF-', '%%EOF']);
      return line.mock.calls.map((c) => c[0]);
    } finally {
      line.mockRestore();
    }
  };

  it('come as downloads that are never stored by a cache', async () => {
    await claim(dev, 5);
    for (const f of FILES) {
      const { headers, body } = await get(fin, f);
      expect(headers).toMatchObject({ 'content-disposition': 'attachment', 'cache-control': 'no-store', 'content-length': String(body.length) });
      expect(headers['content-type']).toBe(f.endsWith('pdf') ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }
  });

  it('write amounts and dates as numbers, and everything typed as text', async () => {
    const odd = '=HYPERLINK("http://evil.test") <b>&amp; _x0041_ 😀';
    const c = await claim(dev, '1234567.89', { merchant: odd, description: 'One\r\nTwo\u0001', projectId: project, billable: true, status: 'PAID', paidAt: new Date('2026-05-31T19:00:00Z'), paymentReference: '007' });
    await claim(dev, '0.1', { expenseDate: new Date('2026-04-01') });
    const book = await workbook(fin, 'claims.xlsx');
    expect(Object.keys(book)).toEqual(['Expense register', 'About this file']);
    const [first, second] = book['Expense register'];
    expect(first).toMatchObject({ Date: 'n2:46113', Amount: 'n3:0.10' });
    expect(second).toEqual({
      Date: 'n2:46152',
      Employee: 't:Dev',
      Category: expect.any(String),
      'Project code': 't:WEB',
      Project: 't:Web',
      Billable: 't:Yes',
      Client: 't:Acme',
      Merchant: `t:${odd}`,
      Description: 't:One\r\nTwo',
      Amount: 'n3:1234567.89',
      Currency: 't:INR',
      'Paid with': 't:Personal card',
      Status: 't:Paid',
      Submitted: 'n2:46153',
      Approved: 'n2:46153',
      // 1 June in India.
      'Paid on': 'n2:46174',
      'Payment reference': 't:007',
      'Claim ID': `t:${c.id}`,
    });
    const about = Object.fromEntries(book['About this file'].map((r) => [r.About, r['This file']]));
    expect(about).toMatchObject({ 't:Company': 't:Zenith & Sons <IT>', 't:Total': 't:₹12,34,567.99 in 2 claims', 't:Period': 't:1 Apr 2026 to 30 Jun 2026', 't:Covers': 't:The whole company' });
    expect(about['t:Made']).toMatch(/, by Fin$/);
  });

  it('hold the same claims as the CSV, whoever asks', async () => {
    await claim(dev, 10, { description: 'private', paymentReference: 'REF-1' });
    await claim(lead, 20);
    await claim(ops, 40);
    for (const [s, total] of [[fin, 70], [lead, 30], [dev, 10], [ops, 40]] as const) {
      const rows = (await workbook(s, 'claims.xlsx'))['Expense register'];
      expect(rows.reduce((sum, r) => sum + Number(r.Amount.slice(3)), 0)).toBe(total);
      expect(rows.some((r) => 'Description' in r || 'Payment reference' in r)).toBe(s === fin);
      const csv = (await get(s, 'claims.csv')).body.toString().trim().split('\r\n').slice(1);
      expect(csv).toHaveLength(rows.length);
      rows.forEach((r, i) => expect(csv[i]).toContain(r['Claim ID'].slice(2)));
      const summary = await workbook(s, 'summary.xlsx');
      expect(summary.Summary[0]).toEqual({ Figure: 't:Spend', Claims: `n4:${rows.length}`, 'Amount (INR)': `n3:${total}.00` });
      expect('Employees' in summary).toBe(s === fin || s === lead);
      const pages = [...(await drawn(s, 'claims.pdf')), ...(await drawn(s, 'summary.pdf'))].join('\n');
      expect(pages).toContain(`₹${total}.00`);
      expect(pages.includes('Omar')).toBe(s === fin || s === ops);
      expect(pages).not.toMatch(/private|REF-1/);
    }
    const other = await registerCompany(app, 'Other Co');
    const none = await drawn(other, 'claims.pdf');
    expect(none).toContain('No claims.');
    expect(Object.keys(await workbook(other, 'summary.xlsx'))).toEqual(['Summary', 'Per month', 'About this file']);
    await drawn(other, 'summary.pdf');
  });

  it('say what they were filtered by, and name nobody the reader may not see', async () => {
    await claim(ops, 10, { merchant: 'AWS', categoryId: cloud, projectId: project, billable: true });
    const query = `${RANGE}&userId=${ops.id}&categoryId=${cloud}&projectId=${project}&departmentId=none&merchant=aws&client=%3DAcme`;
    const pages = (await drawn(fin, 'claims.pdf', query)).join('\n');
    for (const text of ['Only category', 'Only department\nNo department', 'Only project\nWEB Web', 'Only employee\nOmar', 'Only merchant\naws', 'Only client\nAcme']) expect(pages).toContain(text);
    expect((await drawn(fin, 'summary.pdf', query)).join('\n')).toContain('Only employee\nOmar');
    for (const f of ['claims.pdf', 'summary.pdf']) {
      const hidden = (await drawn(dev, f, query)).join('\n');
      expect(hidden).toContain('Only employee\nOne person');
      expect(hidden).not.toContain('Omar');
    }
    for (const f of ['claims.xlsx', 'summary.xlsx']) expect(JSON.stringify(await workbook(dev, f, query))).not.toContain('Omar');
  });

  it('hold reimbursements by payment date, without corporate cards', async () => {
    const paid = (amount: number, paidAt: string, extra = {}) => claim(dev, amount, { status: 'PAID', expenseDate: new Date('2026-01-01'), paidAt: new Date(paidAt), paymentReference: `UTR-${amount}`, ...extra });
    await paid(1, '2026-06-30T18:00:00Z'); // 30 June in India
    await paid(2, '2026-06-30T19:00:00Z'); // 1 July in India
    await paid(4, '2026-05-01T06:00:00Z', { paymentMode: 'CORPORATE_CARD' });
    const query = `${RANGE}&report=reimbursements`;
    expect((await workbook(fin, 'claims.xlsx', query))['Reimbursement register'].map((r) => r['Payment reference'])).toEqual(['t:UTR-1']);
    const pages = await drawn(fin, 'claims.pdf', query);
    expect(pages).toEqual(expect.arrayContaining(['Reimbursement register', '30 Jun 2026', 'UTR-1', '₹1.00 in 1 claim']));
    expect(await drawn(dev, 'claims.pdf', query)).not.toContain('UTR-1');
  });

  it('list in the workbook what the page folds into the rest, with budgets', async () => {
    await prisma.expense.createMany({ data: Array.from({ length: 14 }, (_, i) => data(dev, 100 - i, { merchant: `M${i}`, categoryId: cloud })) });
    await admin.agent.post('/budgets').send({ categoryId: cloud, period: 'YEAR', date: '2026-05-01', allocated: 1000 }).expect(201);
    const book = await workbook(fin, 'summary.xlsx');
    expect(book.Merchants.map((r) => r.Merchant)).toEqual(Array.from({ length: 14 }, (_, i) => `t:M${i}`));
    expect(book['Cloud, by provider']).toHaveLength(14);
    expect(book.Merchants.reduce((sum, r) => sum + Number(r['Share of spend'].slice(3)), 0)).toBeCloseTo(1);
    expect(book['Budget and actual'][0]).toMatchObject({ Allocated: 'n3:1000.00', 'Approved, not paid': 'n3:1309.00', Left: 'n3:-309.00', Used: 'n5:1.309' });
    const pages = await drawn(fin, 'summary.pdf');
    expect(pages).toEqual(expect.arrayContaining(['4 others', '9 others', '131%', '-₹309.00']));
    expect(pages).not.toContain('M10');
    // Budgets are only for people who answer for one.
    expect('Budget and actual' in (await workbook(dev, 'summary.xlsx'))).toBe(false);
  });

  it('lose no letter of a long register, on any page', async () => {
    const long = `${'W'.repeat(60)} தமிழ் ${'ശ'.repeat(40)}`;
    await prisma.expense.createMany({ data: Array.from({ length: 60 }, () => data(dev, 1, { merchant: long })) });
    const pages = await drawn(fin, 'claims.pdf');
    const count = (pattern: RegExp) => pages.join('').match(pattern)?.length;
    expect([count(/W/g), count(/ശ/g)]).toEqual([60 * 60, 60 * 40]);
    const total = Number(/of (\d+)$/.exec(pages.at(-1)!)![1]);
    expect(total).toBeGreaterThan(3);
    // Headings on every page.
    expect(pages.filter((l) => l === 'Merchant')).toHaveLength(total);
  });

  it('draw Indian full stops, and keep a summary of very long names on its pages', async () => {
    const wide = (i: number) => `${i} ${'W'.repeat(115)}`;
    await prisma.expense.createMany({ data: Array.from({ length: 12 }, (_, i) => data(dev, 100 - i, { merchant: i === 0 ? 'शर्मा एंड संस। শর্মা॥' : wide(i) })) });
    const line = jest.spyOn(PdfText.prototype, 'line');
    const { body } = await get(fin, 'summary.pdf');
    const lowest = Math.max(...line.mock.calls.filter((c) => !/^Page |Spend summary$/.test(c[0])).map((c) => c[1].y));
    line.mockRestore();
    expect(lowest).toBeLessThan(842 - 34 - 8);
    // Noto Sans has no glyph for these two; the Devanagari font does.
    expect(body.toString('latin1')).toMatch(/NotoSansDevanagari/);
    expect(runs('।॥', { size: 8 }).map((r) => r.font)).toEqual(['NotoSansDevanagari-Regular']);
  });

  it('fail on their own when a sheet cannot be written, without stopping the API', async () => {
    const value = { toString: () => { throw new Error('broken cell'); } } as unknown as string;
    await expect(toXlsx([{ title: 'T', columns: [{ heading: 'A', kind: 'text', width: 9 }], rows: [[value]] }], [], 'INR')).rejects.toThrow('broken cell');
  });

  it('refuse a PDF of more than 5,000 claims but make the workbook', async () => {
    await prisma.expense.createMany({ data: Array.from({ length: 5_001 }, () => data(dev, 1)) });
    expect((await get(fin, 'claims.pdf', RANGE, 400)).body.toString()).toMatch(/more than 5,000 claims.*Excel/);
    expect((await workbook(fin, 'claims.xlsx'))['Expense register']).toHaveLength(5_001);
  }, 60_000);

  it('refuse bad questions and strangers', async () => {
    for (const f of FILES) {
      await get(fin, f, 'from=2026-02-30&to=2026-03-01', 400);
      await get(fin, f, `${RANGE}&nope=1`, 400);
    }
    await get(fin, 'summary.pdf', `${RANGE}&report=expenses`, 400);
    const { default: request } = await import('supertest');
    for (const f of FILES) await request(app.getHttpServer()).get(`/analytics/${f}?${RANGE}`).expect(401);
  });
});
