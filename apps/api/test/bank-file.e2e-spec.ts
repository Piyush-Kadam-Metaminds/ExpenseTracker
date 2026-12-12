import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { loadEnv } from '../src/config/env';
import { DEFAULT_LAYOUT } from '../src/payments/bank-file';
import { categoryId, createApp, invite, PASSWORD, registerCompany, Session, today } from './helpers';

interface Batch {
  id: string;
  number: number;
  fileOutdated: boolean;
  files: { people: number; total: string; sha256: string; createdBy: { id: string } }[];
  payouts: { id: string; bankDetailsAt: string | null; user: { id: string } }[];
}

const DEV_ACCOUNT = { holderName: "Dev O'Patel", accountNumber: '001234567890', ifsc: 'HDFC0001234' };
const DANA_ACCOUNT = { holderName: 'Dana Roy', accountNumber: '998877665544', ifsc: 'ICIC0004321' };
const COMPANY = { accountNumber: '555000111222', ifsc: 'HDFC0000001' };

describe('Bank details and bank files', () => {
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
    await prisma.bankAccount.deleteMany({});
    await prisma.bankFileSetup.deleteMany({});
    await prisma.user.updateMany({ data: { failedLoginCount: 0, lockedUntil: null } });
  });

  const approved = async (s: Session, amount: number): Promise<string> => {
    const res = await s.agent.post('/expenses').send({ expenseDate: today(), merchant: 'Cafe', amount, categoryId: food, paymentMode: 'CASH' }).expect(201);
    const id = res.body.id as string;
    await s.agent.post(`/expenses/${id}/submit`).expect(200);
    await (s === lead ? admin : lead).agent.post(`/expenses/${id}/approve`).send({}).expect(200);
    return id;
  };
  const save = (s: Session, details: object, currentPassword = PASSWORD) => s.agent.put('/me/bank-details').send({ ...details, currentPassword });
  const mine = async (s: Session) => (await s.agent.get('/me/bank-details').expect(200)).body.account as Record<string, string> | null;
  const setUp = (body: object = {}) => admin.agent.put('/bank-file-setup').send({ layout: DEFAULT_LAYOUT, ...body });
  const batchOf = async (ids: string[], mode = 'NEFT', by = fin) =>
    (await by.agent.post('/payment-batches').send({ expenseIds: ids, mode, payDate: today() }).expect(201)).body as Batch;
  const file = (s: Session, b: Batch) => s.agent.post(`/payment-batches/${b.id}/bank-file`);
  const detail = async (b: Batch) => (await fin.agent.get(`/payment-batches/${b.id}`).expect(200)).body as Batch;

  describe('bank details', () => {
    it('are encrypted in the database and shown only as an ending', async () => {
      expect(await mine(dev)).toBeNull();
      const res = await save(dev, { ...DEV_ACCOUNT, accountNumber: ' 0012 3456 7890 ', ifsc: 'hdfc0001234' }).expect(200);
      expect(res.body.account).toMatchObject({ holderName: "Dev O'Patel", ending: '7890', ifsc: 'HDFC0001234' });
      expect(JSON.stringify(res.body)).not.toContain('001234567890');
      expect(res.headers['cache-control']).toBe('no-store');
      const row = JSON.stringify(await prisma.bankAccount.findFirstOrThrow({ where: { userId: dev.id } }));
      for (const secret of ['001234567890', 'Patel', 'HDFC']) expect(row).not.toContain(secret);
    });

    it('cannot be moved to another person in the database', async () => {
      await save(dev, DEV_ACCOUNT).expect(200);
      await save(dana, DANA_ACCOUNT).expect(200);
      const { sealed } = await prisma.bankAccount.findFirstOrThrow({ where: { userId: dana.id } });
      await prisma.bankAccount.update({ where: { userId: dev.id }, data: { sealed } });
      expect(await mine(dev)).toBeNull(); // reads as missing, so a file is refused instead of paying Dana
      await setUp().expect(200);
      const b = await batchOf([await approved(dev, 10)]);
      expect((await file(fin, b).expect(409)).body.message).toMatch(/No bank details yet: Dev/);
    });

    it('need the password, and wrong ones lock the account', async () => {
      for (let i = 0; i < 5; i++) await save(dev, DEV_ACCOUNT, 'wrong-password-here').expect(400);
      expect((await save(dev, DEV_ACCOUNT).expect(400)).body.message).toMatch(/Too many wrong attempts/);
      expect(await prisma.bankAccount.count()).toBe(0);
      await save(dana, DANA_ACCOUNT, 'wrong-password-here').expect(400);
      await save(dana, DANA_ACCOUNT).expect(200);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: dana.id } })).failedLoginCount).toBe(0);
    });

    it('tell their owner about every change', async () => {
      await save(dev, DEV_ACCOUNT).expect(200);
      await dev.agent.delete('/me/bank-details').expect(204);
      await dev.agent.delete('/me/bank-details').expect(204); // nothing left, so no second notice
      const sent = await prisma.notification.findMany({ orderBy: { createdAt: 'asc' } });
      expect(sent.map((n) => [n.userId, n.type, n.link])).toEqual([1, 2].map(() => [dev.id, 'BANK_DETAILS_CHANGED', '/account']));
      expect(sent[0].body).toMatch(/ending 7890 \(HDFC0001234\)/);
      expect(sent[0].body).not.toContain('001234567890');
    });

    it('refuse what a bank file cannot carry', async () => {
      const bad: object[] = [
        { accountNumber: '12345' },
        { accountNumber: '12345678X' },
        { accountNumber: 123456789 },
        { ifsc: 'HDFC1001234' },
        { ifsc: 'HDFC000123' },
        { holderName: '=HYPERLINK("x")' },
        { holderName: '-Dev' },
        { holderName: 'Dev, Patel' },
        { holderName: 'देव' },
        { holderName: '' },
        { holderName: null },
      ];
      for (const wrong of bad) await save(dev, { ...DEV_ACCOUNT, ...wrong }).expect(400);
      await auditor.agent.get('/me/bank-details').expect(403);
      await save(auditor, DEV_ACCOUNT).expect(403);
    });

    it('are asked for once the company uses bank files', async () => {
      const asked = async (s: Session) => (await s.agent.get('/auth/me').expect(200)).body.needsBankDetails as boolean;
      expect(await asked(dev)).toBe(false);
      await setUp().expect(200);
      expect([await asked(dev), await asked(auditor)]).toEqual([true, false]);
      await save(dev, DEV_ACCOUNT).expect(200);
      expect(await asked(dev)).toBe(false);
    });
  });

  describe('layout', () => {
    it('is set by admins; finance and auditors can look, others cannot', async () => {
      expect((await fin.agent.get('/bank-file-setup').expect(200)).body).toMatchObject({ saved: false, layout: DEFAULT_LAYOUT, account: null });
      await auditor.agent.get('/bank-file-setup').expect(200);
      await dev.agent.get('/bank-file-setup').expect(403);
      await fin.agent.put('/bank-file-setup').send({ layout: DEFAULT_LAYOUT }).expect(403);
      await fin.agent.post('/bank-file-setup/preview').send({ layout: DEFAULT_LAYOUT }).expect(403);
      expect((await setUp({ account: COMPANY }).expect(200)).body).toMatchObject({
        saved: true,
        account: { ending: '1222', ifsc: 'HDFC0000001' },
        updatedBy: { id: admin.id },
      });
      expect(JSON.stringify(await prisma.bankFileSetup.findFirst())).not.toContain(COMPANY.accountNumber);
    });

    it('keeps the company account until it is changed, and needs one when the layout uses it', async () => {
      const layout = { ...DEFAULT_LAYOUT, columns: [...DEFAULT_LAYOUT.columns, { field: 'DEBIT_ACCOUNT', heading: 'From' }] };
      await setUp({ layout }).expect(400);
      await setUp({ layout: { ...DEFAULT_LAYOUT, modeText: { NEFT: 'N', IMPS: 'I', sameBank: 'FT' } } }).expect(400);
      await setUp({ layout, account: COMPANY }).expect(200);
      expect((await setUp({ layout }).expect(200)).body.account).toMatchObject({ ending: '1222' });
      await setUp({ layout, account: null }).expect(400);
      expect((await setUp({ account: null }).expect(200)).body.account).toBeNull();
    });

    it('refuses layouts the bank could misread', async () => {
      const columns = DEFAULT_LAYOUT.columns;
      const bad: object[] = [
        { columns: columns.filter((c) => c.field !== 'AMOUNT') },
        { columns: [...columns, { field: 'TEXT', heading: 'A,B' }] },
        { columns: [...columns, { field: 'TEXT', heading: 'A', text: '=1+1' }] },
        { columns: [...columns, { field: 'TEXT', heading: 'A\nB' }] },
        { columns: [...columns, { field: 'TEXT', heading: 'A"B' }] },
        { columns: [...columns, { field: 'PASSWORD', heading: 'A' }] },
        { columns: [...columns, null] },
        { columns: [] },
        { delimiter: 'x' },
        { dateFormat: 'MM/DD/YYYY' },
        { modeText: { NEFT: '', IMPS: 'I', sameBank: '' } },
        { modeText: null },
      ];
      for (const wrong of bad) {
        await setUp({ layout: { ...DEFAULT_LAYOUT, ...wrong } }).expect(400);
        await admin.agent.post('/bank-file-setup/preview').send({ layout: { ...DEFAULT_LAYOUT, ...wrong } }).expect(400);
      }
      await admin.agent.put('/bank-file-setup').send({}).expect(400);
    });

    it('previews every kind of column without saving', async () => {
      const layout = {
        delimiter: '|',
        headingRow: false,
        dateFormat: 'DD-MMM-YYYY',
        modeText: { NEFT: 'N', IMPS: 'I', sameBank: 'FT' },
        columns: ['SERIAL', 'MODE', 'NAME', 'ACCOUNT_NUMBER', 'IFSC', 'AMOUNT', 'PAY_DATE', 'DEBIT_ACCOUNT', 'REFERENCE', 'NARRATION', 'EMPLOYEE_CODE', 'EMAIL']
          .map((field): object => ({ field, heading: '' }))
          .concat([{ field: 'TEXT', heading: '', text: 'INR' }, { field: 'TEXT', heading: '' }]),
      };
      const { body } = await admin.agent.post('/bank-file-setup/preview').send({ layout }).expect(200);
      expect(body.content).toBe(
        '1|N|Sample Person|001234567891|ABCD0123456|1250.50|09-Apr-2026|000111222333|EXP12X11111111|Expenses batch 12|E001|person1@example.com|INR|\r\n' +
          '2|FT|Same Bank Person|001234567892|DEMO0000001|480.00|09-Apr-2026|000111222333|EXP12X22222222|Expenses batch 12|E002|person2@example.com|INR|\r\n',
      );
      expect(await prisma.bankFileSetup.count()).toBe(0);
    });
  });

  describe('file', () => {
    it('lists each person once with their total, and records who took it', async () => {
      await save(dev, DEV_ACCOUNT).expect(200);
      await save(dana, DANA_ACCOUNT).expect(200);
      await setUp({ account: COMPANY }).expect(200);
      const ids = [await approved(dev, 100), await approved(dev, 50.5), await approved(dana, 70), await approved(lead, 5)];
      const queue = (await fin.agent.get('/payment-batches/queue').expect(200)).body;
      expect(queue.bankFiles).toBe(true);
      expect(queue.groups.map((g: { user: { name: string; hasBankDetails: boolean } }) => [g.user.name, g.user.hasBankDetails])).toEqual([['Dana', true], ['Dev', true], ['Lead', false]]);
      const b = await batchOf(ids.slice(0, 3));
      const res = await file(fin, b).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const [y, m, d] = today().split('-');
      const ref = (s: Session) => `EXP${b.number}X${b.payouts.find((p) => p.user.id === s.id)!.id.slice(0, 8).toUpperCase()}`;
      expect(res.body).toEqual({
        filename: `payment-batch-${b.number}.csv`,
        sha256: createHash('sha256').update(res.body.content as string).digest('hex'),
        content: [
          'Payment mode,Beneficiary name,Beneficiary account number,Beneficiary IFSC,Amount,Payment date,Reference,Narration',
          `NEFT,Dana Roy,998877665544,ICIC0004321,70.00,${d}/${m}/${y},${ref(dana)},Expenses batch ${b.number}`,
          `NEFT,Dev O'Patel,001234567890,HDFC0001234,150.50,${d}/${m}/${y},${ref(dev)},Expenses batch ${b.number}`,
          '',
        ].join('\r\n'),
      });
      const now = await detail(b);
      expect(now).toMatchObject({ fileOutdated: false, files: [{ people: 2, total: '220.5', sha256: res.body.sha256, createdBy: { id: fin.id } }] });
      // Finance and auditors see that details exist and when they changed, never the details.
      const seen = JSON.stringify([now, (await auditor.agent.get(`/payment-batches/${b.id}`).expect(200)).body, (await fin.agent.get('/payment-batches/queue').expect(200)).body]);
      for (const secret of ['001234567890', '7890', "O'Patel", 'HDFC']) expect(seen).not.toContain(secret);
      expect(now.payouts.every((p) => p.bankDetailsAt !== null)).toBe(true);
    });

    it('is only for finance and admins, of the same company, who are not paid by it', async () => {
      await save(dev, DEV_ACCOUNT).expect(200);
      await save(fin, { ...DANA_ACCOUNT, holderName: 'Fin' }).expect(200);
      await setUp().expect(200);
      const b = await batchOf([await approved(dev, 10)]);
      for (const s of [dev, lead, auditor]) await file(s, b).expect(403);
      await file(await registerCompany(app, 'Other Co'), b).expect(404);
      const withFin = await batchOf([await approved(fin, 10)], 'NEFT', admin);
      await file(fin, withFin).expect(403);
      await file(admin, withFin).expect(200);
    });

    it('says why it cannot be made', async () => {
      const ids = [await approved(dev, 10), await approved(dana, 20)];
      const b = await batchOf(ids);
      const why = async () => (await file(fin, b).expect((r) => { if (r.status !== 409 && r.status !== 400) throw new Error(String(r.status)); })).body.message as string;
      expect(await why()).toMatch(/An admin needs to set up/);
      await setUp().expect(200);
      expect(await why()).toBe('No bank details yet: Dana, Dev. Ask them to add their account, or take them out of the batch.');
      expect((await fin.agent.get('/payment-batches/queue').expect(200)).body.groups).toEqual([]);
      await save(dev, DEV_ACCOUNT).expect(200);
      await save(dana, DANA_ACCOUNT).expect(200);
      for (const mode of ['UPI', 'CHEQUE', 'PAYROLL']) {
        await fin.agent.patch(`/payment-batches/${b.id}`).send({ mode }).expect(200);
        expect(await why()).toMatch(/NEFT or IMPS/);
      }
      await fin.agent.patch(`/payment-batches/${b.id}`).send({ mode: 'IMPS' }).expect(200);
      await prisma.paymentBatch.update({ where: { id: b.id }, data: { payDate: new Date('2020-01-01') } });
      expect(await why()).toMatch(/date has passed/);
      await prisma.paymentBatch.update({ where: { id: b.id }, data: { payDate: new Date(today()), currency: 'USD' } });
      expect(await why()).toMatch(/INR only/);
      await prisma.paymentBatch.update({ where: { id: b.id }, data: { currency: 'INR' } });
      expect((await detail(b)).files).toEqual([]); // refused downloads are not recorded
      expect((await file(fin, b).expect(200)).body.content).toMatch(/IMPS,Dana Roy/);
      await fin.agent.post(`/payment-batches/${b.id}/pay`).send({ payoutIds: b.payouts.map((p) => p.id), reference: 'R' }).expect(200);
      expect(await why()).toMatch(/already paid/);
    });

    it('is marked out of date when anything in it changes, and only then', async () => {
      await save(dev, DEV_ACCOUNT).expect(200);
      await save(dana, DANA_ACCOUNT).expect(200);
      await setUp().expect(200);
      const b = await batchOf([await approved(dev, 10), await approved(dana, 20)]);
      const outdated = async () => (await detail(b)).fileOutdated;
      expect(await outdated()).toBe(false); // no file yet
      await file(fin, b).expect(200);
      await save(dev, DEV_ACCOUNT).expect(200); // saved again, but the same
      expect(await outdated()).toBe(false);
      await save(dev, { ...DEV_ACCOUNT, accountNumber: '111111111111' }).expect(200);
      expect(await outdated()).toBe(true);
      await file(fin, b).expect(200);
      expect(await outdated()).toBe(false);
      await dana.agent.delete('/me/bank-details').expect(204);
      expect(await outdated()).toBe(true);
      await fin.agent.delete(`/payment-batches/${b.id}/payouts/${b.payouts.find((p) => p.user.id === dana.id)!.id}`).expect(200);
      expect(await outdated()).toBe(true);
      await file(fin, b).expect(200);
      expect((await detail(b)).files).toHaveLength(3);
      await fin.agent.post(`/payment-batches/${b.id}/cancel`).expect(200);
      expect(await outdated()).toBe(false); // nothing left to upload
    });

    it('cannot be bent by odd employee codes or email addresses', async () => {
      await save(dev, DEV_ACCOUNT).expect(200);
      await prisma.user.update({ where: { id: dev.id }, data: { employeeCode: '=cmd|1,2\n"x"' } });
      const { email } = await prisma.user.findUniqueOrThrow({ where: { id: dev.id } });
      const columns = ['EMPLOYEE_CODE', 'EMAIL', 'NAME', 'ACCOUNT_NUMBER', 'IFSC', 'AMOUNT'].map((field) => ({ field, heading: field }));
      await setUp({ layout: { ...DEFAULT_LAYOUT, headingRow: false, columns } }).expect(200);
      const b = await batchOf([await approved(dev, 10)]);
      const line = async () => (await file(fin, b).expect(200)).body.content as string;
      expect(await line()).toBe(`cmd 1 2  x,${email},Dev O'Patel,001234567890,HDFC0001234,10.00\r\n`);
      await prisma.user.update({ where: { id: dev.id }, data: { email: "=a|b'c@example.test" } });
      expect(await line()).toMatch(/^cmd 1 2 {2}x,,Dev/);
      await prisma.user.update({ where: { id: dev.id }, data: { email, employeeCode: null } });
    });
  });

  it('needs a proper encryption key to start', () => {
    const env = { ...process.env };
    expect(() => loadEnv({ ...env, BANK_DETAILS_KEY: undefined })).toThrow(/BANK_DETAILS_KEY/);
    expect(() => loadEnv({ ...env, BANK_DETAILS_KEY: 'change-me' })).toThrow(/32 random bytes/);
  });
});
