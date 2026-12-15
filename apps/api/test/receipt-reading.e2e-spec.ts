import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { gstinCheck } from '../src/common/gst';
import { loadEnv } from '../src/config/env';
import { ReceiptReaderService } from '../src/receipts/receipt-reader.service';
import { createApp, invite, PNG, registerCompany, Session, today } from './helpers';

const PDF = Buffer.from('%PDF-1.4\nfake pdf for tests\n');
const HEIC = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(12)]);
const GSTIN = `29ABCDE1234F1Z${gstinCheck('29ABCDE1234F1Z')}`;

/** A full answer, as the schema asks for it. */
const answer = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    readable: true,
    merchant: 'Croma',
    date: '2026-12-01',
    currency: 'INR',
    total: 1180,
    cgst: 90,
    sgst: 90,
    igst: null,
    supplierGstin: GSTIN,
    invoiceNumber: 'cr/2026/0042',
    category: 'laptop and hardware purchases',
    description: 'USB-C dock',
    lineItems: [{ description: 'USB-C dock', amount: 1000 }, { description: 'GST', amount: 180 }],
    ...over,
  });

describe('Reading a receipt', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let reader: ReceiptReaderService;
  let admin: Session;
  let dev: Session;

  const read = (s: Session, file: Buffer, status: number, name = 'receipt.png') => s.agent.post('/receipts/read').attach('file', file, name).expect(status);

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    reader = app.get(ReceiptReaderService);
    admin = await registerCompany(app);
    dev = await invite(app, admin, { name: 'Dev' });
  });
  afterAll(() => app.close());
  beforeEach(() => {
    reader.replies.length = 0;
    reader.requests.length = 0;
  });

  it('fills in a claim from what the receipt says', async () => {
    expect((await dev.agent.get('/receipts/reading').expect(200)).body).toEqual({ enabled: true });
    reader.replies.push(answer());
    const laptop = await prisma.expenseCategory.findFirstOrThrow({ where: { code: 'HARDWARE' } });
    expect((await read(dev, PNG, 200)).body).toEqual({
      merchant: 'Croma',
      expenseDate: '2026-12-01',
      amount: '1180',
      currency: 'INR',
      categoryId: laptop.id,
      description: 'USB-C dock',
      supplierGstin: GSTIN,
      invoiceNumber: 'CR/2026/0042',
      cgst: '90',
      sgst: '90',
      igst: null,
      lineItems: [{ description: 'USB-C dock', amount: '1000' }, { description: 'GST', amount: '180' }],
    });
    // Nothing is stored.
    expect(await prisma.receipt.count()).toBe(0);
    expect(await prisma.expense.count()).toBe(0);
  });

  it('sends the image or PDF, the categories and the day, with a fixed schema', async () => {
    reader.replies.push(answer(), answer());
    await read(dev, PNG, 200);
    await read(dev, PDF, 200, 'bill.pdf');
    const [image, pdf] = reader.requests;
    expect(image).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', output_config: { effort: 'low', format: { type: 'json_schema' } } });
    const [file, text] = image.messages[0].content as { type: string; source?: { media_type: string; data: string }; text?: string }[];
    expect(file).toMatchObject({ type: 'image', source: { media_type: 'image/png', data: PNG.toString('base64') } });
    expect(text.text).toContain('Office food and transportation\n');
    expect(text.text).toContain(`Today is ${today()}.`);
    expect(text.text).toContain('in INR');
    expect((pdf.messages[0].content as { type: string }[])[0]).toMatchObject({ type: 'document', source: { media_type: 'application/pdf' } });
    // The same schema for every company, so it is compiled once.
    expect(JSON.stringify(pdf.output_config)).toBe(JSON.stringify(image.output_config));
  });

  it('leaves out what cannot be right', async () => {
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    reader.replies.push(
      answer({
        merchant: 'Croma\n‮evil  shop\u0000',
        date: tomorrow,
        total: -5,
        supplierGstin: '29ABCDE1234F1ZX',
        invoiceNumber: 'AN-INVOICE-NUMBER-TOO-LONG',
        category: 'Holidays',
        cgst: 'ninety',
        description: 'x'.repeat(400),
        lineItems: [{ description: '  ', amount: 3 }, { description: 'Cable', amount: 0 }],
      }),
    );
    const body = (await read(dev, PNG, 200)).body;
    expect(body).toMatchObject({ merchant: 'Croma evil shop', expenseDate: null, amount: null, currency: null, supplierGstin: null, invoiceNumber: null, categoryId: null, cgst: null, lineItems: [{ description: 'Cable', amount: null }] });
    expect(body.description).toHaveLength(300);
    for (const date of ['2026-02-30', '1999-12-31', '01/12/2026']) {
      reader.replies.push(answer({ date }));
      expect((await read(dev, PNG, 200)).body.expenseDate).toBeNull();
    }
  });

  it('keeps a bill in another currency, without GST', async () => {
    reader.replies.push(answer({ currency: 'usd', total: 20.1234, cgst: 1, supplierGstin: GSTIN }));
    expect((await read(dev, PNG, 200)).body).toMatchObject({ amount: '20.123', currency: 'USD', cgst: null, supplierGstin: null, invoiceNumber: null });
    // Without its currency, the total would be taken for rupees.
    for (const currency of ['XYZ', null]) {
      reader.replies.push(answer({ currency }));
      expect((await read(dev, PNG, 200)).body).toMatchObject({ amount: null, currency: null, cgst: null, supplierGstin: null });
    }
  });

  it('keeps GST only as the claim form accepts it', async () => {
    const gst = async (over: Record<string, unknown>) => {
      reader.replies.push(answer(over));
      const { cgst, sgst, igst, supplierGstin } = (await read(dev, PNG, 200)).body;
      return { cgst, sgst, igst, supplierGstin };
    };
    expect(await gst({ igst: 180, cgst: null, sgst: null })).toMatchObject({ cgst: null, sgst: null, igst: '180' });
    expect(await gst({ igst: 180 })).toMatchObject({ cgst: null, sgst: null, igst: null });
    expect(await gst({ cgst: 90, sgst: 60 })).toMatchObject({ cgst: null, sgst: null });
    expect(await gst({ cgst: 500, sgst: 500 })).toMatchObject({ cgst: null, sgst: null });
    await prisma.tenant.updateMany({ data: { gstin: GSTIN } });
    expect(await gst({})).toMatchObject({ cgst: '90', supplierGstin: null });
    await prisma.tenant.updateMany({ data: { gstin: null } });
  });

  it('says so when it cannot read the receipt, and the claim can still be filled in', async () => {
    reader.replies.push(answer({ readable: false }), 'not json', new Error('overloaded'));
    expect((await read(dev, PNG, 400)).body.message).toMatch(/could not be read.*still attached/);
    expect((await read(dev, PNG, 400)).body.message).toMatch(/could not be read/);
    expect((await read(dev, PNG, 503)).body.message).toMatch(/cannot be read just now/);
    expect((await read(dev, HEIC, 400, 'a.heic')).body.message).toMatch(/HEIC photos cannot be read yet/);
    expect((await read(dev, Buffer.from('hello'), 400)).body.message).toMatch(/JPG, PNG, HEIC or PDF/);
    const big = Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024)]);
    expect((await read(dev, big, 400)).body.message).toMatch(/too large to read/);
    const longPdf = Buffer.concat([PDF, Buffer.from('<< /Type /Page >>\n'.repeat(6)), Buffer.from('<< /Type /Pages >>')]);
    expect((await read(dev, longPdf, 400, 'a.pdf')).body.message).toMatch(/up to 5 pages and 2 MB/);
    expect((await read(dev, Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024)]), 400, 'a.pdf')).body.message).toMatch(/up to 5 pages/);
    await dev.agent.post('/receipts/read').expect(400);
    expect(reader.requests).toHaveLength(3);
  });

  it('makes a photo that is too large smaller before reading it', async () => {
    // A phone photo of 12 megapixels on its side, with noise so that it stays large.
    const photo = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#ffffff', noise: { type: 'gaussian', mean: 128, sigma: 40 } } })
      .jpeg({ quality: 80 })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect(photo.length).toBeGreaterThan(4 * 1024 * 1024);
    reader.replies.push(answer());
    await read(dev, photo, 200, 'photo.jpg');
    const [file] = reader.requests[0].messages[0].content as { source: { media_type: string; data: string } }[];
    expect(file.source.media_type).toBe('image/jpeg');
    const sent = Buffer.from(file.source.data, 'base64');
    expect(sent.length).toBeLessThanOrEqual((5 * 1024 * 1024 * 3) / 4);
    // Upright, at most 2,000 pixels a side, and without the camera's details.
    const meta = await sharp(sent).metadata();
    expect(meta).toMatchObject({ width: 1500, height: 2000, format: 'jpeg' });
    expect([meta.exif, meta.orientation]).toEqual([undefined, undefined]);

    // A see-through PNG comes out on white.
    const clear = await sharp({ create: { width: 1400, height: 1000, channels: 3, background: '#ffffff', noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).ensureAlpha(0).png().toBuffer();
    expect(clear.length).toBeGreaterThan(4 * 1024 * 1024);
    reader.replies.push(answer());
    await read(dev, clear, 200, 'clear.png');
    const [png] = reader.requests[1].messages[0].content as { source: { media_type: string; data: string } }[];
    const { channels } = await sharp(Buffer.from(png.source.data, 'base64')).stats();
    expect(channels.map((c) => Math.round(c.mean))).toEqual([255, 255, 255]);

    // One with more pixels than may be opened is refused.
    const huge = Buffer.concat([await sharp({ create: { width: 6000, height: 5000, channels: 3, background: '#888888' } }).png().toBuffer(), Buffer.alloc(4 * 1024 * 1024)]);
    expect((await read(dev, huge, 400, 'huge.png')).body.message).toMatch(/too large to read/);
    expect(reader.requests).toHaveLength(2);
  });

  it('is only for people who file claims', async () => {
    const auditor = await invite(app, admin, { name: 'Audra', roles: ['AUDITOR'] });
    await read(auditor, PNG, 403);
    expect(reader.requests).toHaveLength(0);
  });

  it('reads at most 30 receipts an hour for one person', async () => {
    const busy = await invite(app, admin, { name: 'Busy' });
    for (let i = 0; i < 30; i++) reader.replies.push(answer());
    for (let i = 0; i < 30; i++) await read(busy, PNG, 200);
    expect((await read(busy, PNG, 429)).body.message).toMatch(/30 receipts read in an hour/);
    reader.replies.push(answer());
    await read(admin, PNG, 200);
  });

  it('reads at most 300 receipts a day for one company', async () => {
    const other = await registerCompany(app, 'Other IT');
    const { tenantId } = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    // Kept in the database, so that every API server sees the same count. One from yesterday no longer counts.
    const before = await prisma.aiUse.count({ where: { tenantId } });
    await prisma.aiUse.createMany({ data: Array.from({ length: Math.max(0, 300 - before) }, () => ({ tenantId, feature: 'RECEIPT_READING' as const, outcome: 'READ' as const })) });
    await prisma.aiUse.create({ data: { tenantId, feature: 'RECEIPT_READING', createdAt: new Date(Date.now() - 25 * 3600_000) } });
    const fresh = await invite(app, admin, { name: 'Fresh' });
    expect((await read(fresh, PNG, 429)).body.message).toMatch(/Your company can have 300 receipts read in a day/);
    reader.replies.push(answer());
    await read(other, PNG, 200);
    await prisma.aiUse.deleteMany({ where: { tenantId, userId: null } });
  });

  it('counts each company\'s readings, with what they cost, for its admins', async () => {
    const company = await registerCompany(app, 'Counted IT');
    const filer = await invite(app, company, { name: 'Filer' });
    reader.replies.push(answer(), answer(), answer({ readable: false }), new Error('overloaded'));
    await read(filer, PNG, 200);
    await read(company, PNG, 200);
    await read(filer, PNG, 400);
    await read(filer, PNG, 503);
    // Refused before anything is counted.
    await read(filer, Buffer.from('hello'), 400);
    const use = (await company.agent.get('/receipts/reading/use').expect(200)).body as Record<string, unknown>;
    expect(use).toMatchObject({
      month: today().slice(0, 7),
      readings: 4,
      read: 2,
      unreadable: 1,
      failed: 1,
      started: 0,
      inputTokens: 3000,
      outputTokens: 300,
      people: [{ id: filer.id, name: 'Filer', readings: 3 }, { id: company.id, readings: 1 }],
      limits: { perPersonHour: 30, perCompanyDay: 300 },
    });
    expect((await company.agent.get('/receipts/reading/use?month=2020-01').expect(200)).body).toMatchObject({ readings: 0, people: [] });
    await company.agent.get('/receipts/reading/use?month=2020-13').expect(400);
    // Months begin at midnight in the company's time zone.
    const { tenantId } = await prisma.user.findUniqueOrThrow({ where: { id: company.id } });
    await company.agent.patch('/company').send({ timezone: 'Asia/Kolkata' }).expect(200);
    await prisma.aiUse.createMany({
      data: ['2025-12-31T18:29:00Z', '2025-12-31T18:31:00Z', '2026-01-31T18:29:00Z', '2026-01-31T18:31:00Z'].map((at) => ({ tenantId, feature: 'RECEIPT_READING' as const, outcome: 'READ' as const, createdAt: new Date(at) })),
    });
    const inMonth = async (m: string) => ((await company.agent.get(`/receipts/reading/use?month=${m}`).expect(200)).body as { readings: number }).readings;
    expect([await inMonth('2025-12'), await inMonth('2026-01'), await inMonth('2026-02')]).toEqual([1, 2, 1]);
    await filer.agent.get('/receipts/reading/use').expect(403);
    // Another company sees only its own.
    expect((await admin.agent.get('/receipts/reading/use').expect(200)).body.people).not.toContainEqual(expect.objectContaining({ id: filer.id }));
  });

  it('is off unless the installation turns it on', () => {
    const base = { DATABASE_URL: 'x', JWT_SECRET: 'x'.repeat(32), BANK_DETAILS_KEY: Buffer.alloc(32).toString('base64') };
    expect(loadEnv(base).receiptReading).toBeUndefined();
    expect(loadEnv({ ...base, RECEIPT_READING: 'off' }).receiptReading).toBeUndefined();
    expect(() => loadEnv({ ...base, RECEIPT_READING: 'anthropic' })).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => loadEnv({ ...base, RECEIPT_READING: 'yes' })).toThrow(/off, anthropic or memory/);
    expect(loadEnv({ ...base, RECEIPT_READING: 'anthropic', ANTHROPIC_API_KEY: 'k' }).receiptReading).toEqual({ model: 'claude-opus-5-5', transport: 'anthropic' });
    expect(loadEnv({ ...base, RECEIPT_READING: 'memory', RECEIPT_READING_MODEL: 'claude-sonnet-5-5' }).receiptReading).toEqual({ model: 'claude-sonnet-5-5', transport: 'memory' });
    expect(() => loadEnv({ ...base, RECEIPT_READING: 'memory', RECEIPT_READING_MODEL: 'a b' })).toThrow(/RECEIPT_READING_MODEL/);
  });
});
