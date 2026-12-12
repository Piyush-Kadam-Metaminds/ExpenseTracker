import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { ReportMailerService } from '../src/analytics/report-mailer.service';
import { ReportsService } from '../src/analytics/reports.service';
import { latestSending, nextSending, periodBefore } from '../src/analytics/schedule-dates';
import { PdfText } from '../src/analytics/pdf-text';
import { MailService } from '../src/notifications/mail.service';
import { categoryId, createApp, invite, registerCompany, Session, today } from './helpers';

type Shown = Record<'id' | 'nextOn', string>;

const DAY = 24 * 60 * 60 * 1000;
const plus = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

describe('Reports by email', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let mailer: ReportMailerService;
  let mail: MailService;
  let admin: Session;
  let fin: Session & { email: string };
  let dev: Session & { email: string };
  let tenantId: string;
  let food: string;
  /** The Monday the first weekly report goes out, and that morning at 7 in India. */
  const monday = nextSending('WEEKLY', today());
  const at = (date: string, time = '07:00') => new Date(`${date}T${time}:00+05:30`);

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    mailer = app.get(ReportMailerService);
    mail = app.get(MailService);
    admin = await registerCompany(app, 'Acme <IT>');
    fin = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'], managerId: admin.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: admin.id });
    tenantId = (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).tenantId;
    food = await categoryId(dev, 'FOOD_TRANSPORT');
  });
  afterAll(() => app.close());
  beforeEach(() => (mail.sent.length = 0));
  afterEach(async () => {
    jest.restoreAllMocks();
    await prisma.reportSchedule.deleteMany({});
    await prisma.expense.deleteMany({});
  });

  const claim = (s: Session, amount: number, expenseDate: string) =>
    prisma.expense.create({
      data: { tenantId, userId: s.id, expenseDate: new Date(expenseDate), merchant: 'Cafe', amount, currency: 'INR', categoryId: food, paymentMode: 'CASH', status: 'APPROVED', submittedAt: new Date(), decidedAt: new Date() },
    });
  const ask = async (s: Session, body = {}) => (await s.agent.post('/report-schedules').send({ report: 'EXPENSES', format: 'PDF', frequency: 'WEEKLY', ...body }).expect(201)).body as Shown;
  const reports = () => mail.sent.filter((m) => m.subject.startsWith('Your '));
  const listed = async (s: Session) => (await s.agent.get('/report-schedules').expect(200)).body as Shown[];

  it('works out sending dates and the period before them', () => {
    expect(['2026-12-13', '2026-12-14', '2026-12-20'].map((d) => latestSending('WEEKLY', d))).toEqual(['2026-12-07', '2026-12-14', '2026-12-14']);
    expect(['2026-12-13', '2026-12-14'].map((d) => nextSending('WEEKLY', d))).toEqual(['2026-12-14', '2026-12-21']);
    expect(['2026-12-01', '2026-12-31'].map((d) => nextSending('MONTHLY', d))).toEqual(['2027-01-01', '2027-01-01']);
    expect(periodBefore('WEEKLY', '2027-01-04')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
    expect(periodBefore('MONTHLY', '2027-01-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(periodBefore('MONTHLY', '2028-03-01')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  it('lets people choose reports only for themselves', async () => {
    const mine = await ask(dev);
    expect(mine).toEqual({ id: expect.any(String), report: 'EXPENSES', format: 'PDF', frequency: 'WEEKLY', nextOn: monday, sentAt: null, missed: null });
    expect((await ask(dev, { frequency: 'MONTHLY' })).nextOn).toBe(nextSending('MONTHLY', today()));
    await dev.agent.post('/report-schedules').send({ report: 'EXPENSES', format: 'PDF', frequency: 'WEEKLY' }).expect(409);
    for (const bad of [{ report: 'ALL' }, { format: 'CSV' }, { frequency: 'DAILY' }, { userId: fin.id }]) {
      await dev.agent.post('/report-schedules').send({ report: 'SUMMARY', format: 'PDF', frequency: 'WEEKLY', ...bad }).expect(400);
    }
    const other = await registerCompany(app, 'Other Co');
    for (const s of [admin, other]) {
      expect(await listed(s)).toEqual([]);
      await s.agent.delete(`/report-schedules/${mine.id}`).expect(404);
    }
    await request(app.getHttpServer()).get('/report-schedules').expect(401);
    await dev.agent.delete(`/report-schedules/${mine.id}`).expect(204);
    expect(await listed(dev)).toHaveLength(1);
  });

  it('sends the week that just ended, once, from 7 am on Monday', async () => {
    await claim(dev, 10, plus(monday, -8)); // the Sunday before that week
    await claim(dev, 20, plus(monday, -7));
    await claim(dev, 40, plus(monday, -1));
    await claim(dev, 80, monday);
    await claim(fin, 160, plus(monday, -1));
    await ask(dev);
    await mailer.runOnce(at(monday, '06:59'));
    expect(reports()).toEqual([]);
    const line = jest.spyOn(PdfText.prototype, 'line');
    await mailer.runOnce(at(monday));
    await mailer.runOnce(at(monday, '09:00'));
    const [sent, ...more] = reports();
    expect(more).toEqual([]);
    expect(sent.to).toBe(dev.email);
    expect(sent.subject).toMatch(/^Your weekly expense register, \d/);
    expect(sent.attachments).toEqual([{ filename: `expense-register-${plus(monday, -7)}-to-${plus(monday, -1)}.pdf`, contentType: 'application/pdf', content: expect.any(Buffer) }]);
    expect(sent.attachments![0].content.toString('latin1', 0, 5)).toBe('%PDF-');
    // Their own two claims of that week.
    expect(line.mock.calls.map((c) => c[0])).toContain('₹60.00 in 2 claims');
    expect(sent.text).toContain(`/analytics?period=custom&from=${plus(monday, -7)}&to=${plus(monday, -1)}`);
    expect(sent.html).toContain('Acme &lt;IT&gt;');
    expect(await listed(dev)).toMatchObject([{ nextOn: plus(monday, 7), sentAt: at(monday).toISOString() }]);
    await mailer.runOnce(at(plus(monday, 7)));
    expect(reports()).toHaveLength(2);
  });

  it('makes every report and file, by month too, and even with no claims', async () => {
    for (const report of ['SUMMARY', 'EXPENSES', 'REIMBURSEMENTS']) for (const format of ['PDF', 'XLSX']) await ask(fin, { report, format, frequency: 'MONTHLY' });
    const first = nextSending('MONTHLY', today());
    await mailer.runOnce(at(first));
    const { from, to } = periodBefore('MONTHLY', first);
    expect(reports().map((m) => m.attachments![0].filename)).toEqual(
      ['spend-summary', 'expense-register', 'reimbursement-register'].flatMap((name) => [`${name}-${from}-to-${to}.pdf`, `${name}-${from}-to-${to}.xlsx`]),
    );
    for (const m of reports()) expect(m.attachments![0].content.toString('latin1', 0, 2)).toBe(m.attachments![0].filename.endsWith('pdf') ? '%P' : 'PK');
  });

  it('holds what the person may see on the day, and stops when they leave', async () => {
    const day = plus(monday, -2);
    await claim(dev, 10, day);
    await claim(fin, 20, day);
    await ask(fin);
    const total = async (sendingDate: string) => {
      const line = jest.spyOn(PdfText.prototype, 'line');
      await mailer.runOnce(at(sendingDate));
      const found = line.mock.calls.map((c) => c[0]).find((t) => / in \d+ claim/.test(t));
      line.mockRestore();
      return found;
    };
    expect(await total(monday)).toBe('₹30.00 in 2 claims');
    await prisma.reportSchedule.updateMany({ data: { nextOn: new Date(monday) } });
    await prisma.user.update({ where: { id: fin.id }, data: { roles: ['EMPLOYEE'] } });
    expect(await total(monday)).toBe('₹20.00 in 1 claim');
    await prisma.reportSchedule.updateMany({ data: { nextOn: new Date(monday) } });
    await prisma.user.update({ where: { id: fin.id }, data: { status: 'DEACTIVATED' } });
    mail.sent.length = 0;
    await mailer.runOnce(at(monday));
    expect(reports()).toEqual([]);
    await prisma.user.update({ where: { id: fin.id }, data: { status: 'ACTIVE', roles: ['FINANCE'] } });
  });

  it('sends once when two API instances check at the same moment', async () => {
    for (const s of [dev, fin, admin]) await ask(s);
    await Promise.all([mailer.runOnce(at(monday)), mailer.runOnce(at(monday)), mailer.runOnce(at(monday))]);
    expect(reports().map((m) => m.to).sort()).toEqual([dev.email, fin.email, expect.stringMatching(/^admin/)].sort());
  });

  it('sends only the latest period after a long stop', async () => {
    await ask(dev);
    const later = plus(monday, 23); // a Wednesday, three weeks on
    await mailer.runOnce(at(later, '03:00'));
    expect(reports().map((m) => m.attachments![0].filename)).toEqual([`expense-register-${plus(monday, 14)}-to-${plus(monday, 20)}.pdf`]);
    expect(await listed(dev)).toMatchObject([{ nextOn: plus(monday, 28) }]);
  });

  it('tries again after a failure, then says which report was missed', async () => {
    await ask(dev);
    const deliver = jest.spyOn(mail, 'deliver').mockRejectedValue(Object.assign(new Error('mailbox unavailable'), { code: 'EENVELOPE' }));
    const minute = 60_000;
    let now = at(monday).getTime();
    await mailer.runOnce(new Date(now));
    await mailer.runOnce(new Date(now + 14 * minute));
    expect(deliver).toHaveBeenCalledTimes(1);
    for (const wait of [15, 60, 240, 720]) {
      now += (wait + 1) * minute;
      await mailer.runOnce(new Date(now));
    }
    expect(deliver).toHaveBeenCalledTimes(5);
    await mailer.runOnce(new Date(now + 2 * DAY));
    expect(deliver).toHaveBeenCalledTimes(5);
    expect(await listed(dev)).toMatchObject([{ nextOn: plus(monday, 7), sentAt: null, missed: { from: plus(monday, -7), to: plus(monday, -1) } }]);
    deliver.mockRestore();
    await mailer.runOnce(at(plus(monday, 7)));
    expect(await listed(dev)).toMatchObject([{ missed: null, sentAt: expect.any(String) }]);
  });

  it('asks a broken mail server once per check, but goes on after one refused address', async () => {
    for (const s of [admin, dev, fin]) await ask(s);
    const deliver = jest.spyOn(mail, 'deliver').mockRejectedValue(Object.assign(new Error('refused'), { code: 'ESOCKET' }));
    await mailer.runOnce(at(monday));
    expect(deliver).toHaveBeenCalledTimes(1);
    deliver.mockRejectedValueOnce(Object.assign(new Error('no such person'), { code: 'EENVELOPE' })).mockResolvedValue(undefined);
    await mailer.runOnce(at(monday, '07:05'));
    expect(deliver).toHaveBeenCalledTimes(3);
  });

  it('sends a mail without a file when the report is too large', async () => {
    await ask(dev);
    const { tenantId: t, ...rest } = { tenantId, userId: dev.id, expenseDate: new Date(plus(monday, -1)), merchant: 'Cafe', amount: 1, currency: 'INR', categoryId: food, paymentMode: 'CASH' as const, status: 'APPROVED' as const };
    await prisma.expense.createMany({ data: Array.from({ length: 5_001 }, () => ({ tenantId: t, ...rest })) });
    await ask(dev, { report: 'SUMMARY' });
    jest.spyOn(app.get(ReportsService), 'summaryPdf').mockResolvedValue(Buffer.alloc(10 * 1024 * 1024 + 1));
    await mailer.runOnce(at(monday));
    expect(reports().map((m) => m.attachments)).toEqual([undefined, undefined]);
    expect(reports()[0].text).toMatch(/could not be attached\. That is more than 5,000 claims/);
    expect(reports()[1].text).toMatch(/too large for email/);
    expect(await listed(dev)).toMatchObject([{ nextOn: plus(monday, 7) }, { nextOn: plus(monday, 7) }]);
  }, 60_000);

  it("uses each company's own time zone", async () => {
    const usa = await registerCompany(app, 'New York Co');
    const { tenantId: t } = await prisma.user.findUniqueOrThrow({ where: { id: usa.id } });
    await prisma.tenant.update({ where: { id: t }, data: { timezone: 'America/New_York' } });
    await ask(usa);
    await prisma.reportSchedule.updateMany({ data: { nextOn: new Date('2026-12-14') } });
    await mailer.runOnce(new Date('2026-12-14T11:59:00Z')); // 6:59 there
    expect(reports()).toEqual([]);
    await mailer.runOnce(new Date('2026-12-14T12:00:00Z'));
    expect(reports()).toHaveLength(1);
  });
});
