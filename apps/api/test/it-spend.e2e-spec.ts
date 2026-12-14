import { INestApplication } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { ItService } from '../src/analytics/it.service';
import { todayIn } from '../src/common/dates';
import { createApp, invite, registerCompany, Session } from './helpers';
import { sheets } from './workbook';

const RANGE = 'from=2026-04-01&to=2026-06-30';
const agoOrAhead = (days: number) => new Date(Date.parse(todayIn('Asia/Kolkata')) + days * 86_400_000).toISOString().slice(0, 10);

describe('IT spend', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let dev: Session;
  let other: Session;
  let tenantId: string;
  let departmentId: string;
  let projectId: string;
  const category: Record<string, string> = {};

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app, 'Acme IT');
    other = await registerCompany(app, 'Other IT');
    dev = await invite(app, admin, { name: 'Dev', managerId: admin.id });
    tenantId = (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).tenantId;
    for (const c of await prisma.expenseCategory.findMany({ where: { tenantId } })) category[c.code] = c.id;
    departmentId = (await prisma.department.create({ data: { tenantId, name: 'Platform', code: 'PLAT' } })).id;
    projectId = (await prisma.project.create({ data: { tenantId, name: 'Shop', code: 'SHOP' } })).id;
  });
  afterAll(() => app.close());
  afterEach(async () => {
    await prisma.expense.deleteMany({});
  });

  const claim = (code: string, date: string, amount: number, details: Prisma.InputJsonObject = {}, extra: Partial<Prisma.ExpenseUncheckedCreateInput> = {}) =>
    prisma.expense.create({
      data: { tenantId, userId: dev.id, categoryId: category[code], expenseDate: new Date(date), merchant: 'Figma', amount, currency: 'INR', paymentMode: 'CASH', status: 'APPROVED', details, ...extra },
    });
  type Report = Awaited<ReturnType<ItService['report']>>;
  const report = async (who = admin, range = RANGE) => (await who.agent.get(`/analytics/it?${range}`).expect(200)).body as Report;

  it('counts cloud bills in the month they are for, and compares each with the month before', async () => {
    const aws = (date: string, amount: number, billingMonth?: string) => claim('CLOUD', date, amount, { provider: 'AWS', accountId: '1234', ...(billingMonth && { billingMonth }) }, { merchant: 'Amazon' });
    await aws('2026-04-03', 100, '2026-03');
    await aws('2026-05-02', 150, '2026-04');
    // Two bills dated June, for May and June.
    await aws('2026-06-01', 75, '2026-05');
    await aws('2026-06-30', 75, '2026-06');
    // Dated after the period, for a month in it.
    await claim('CLOUD', '2026-07-01', 30, { provider: 'GCP', billingMonth: '2026-06' });
    // Says no month, provider or account.
    await claim('CLOUD', '2026-05-20', 10);
    await claim('CLOUD', '2026-05-20', 999, { provider: 'AWS' }, { status: 'SUBMITTED' });

    const { cloud } = await report();
    expect(cloud).toMatchObject({ total: '340', count: 5, otherAccounts: 0 });
    expect(cloud.providers).toEqual([{ name: 'AWS', total: '300', count: 3 }, { name: 'GCP', total: '30', count: 1 }, { name: null, total: '10', count: 1 }]);
    expect(cloud.months).toEqual([
      { month: '2026-06', total: '105', count: 2, change: expect.closeTo(20 / 85) },
      { month: '2026-05', total: '85', count: 2, change: expect.closeTo(-65 / 150) },
      { month: '2026-04', total: '150', count: 1, change: 0.5 },
    ]);
    expect(cloud.accounts).toEqual([{ provider: 'AWS', account: '1234', total: '300', count: 3 }]);
    // January is compared with December, and a month without one before it with nothing.
    await claim('CLOUD', '2026-01-31', 50, { billingMonth: '2026-01' });
    expect((await report(admin, 'from=2026-01-10&to=2026-01-20')).cloud.months).toEqual([{ month: '2026-01', total: '50', count: 1, change: null }]);
  });

  it('lists what is paid again and again, soonest renewal first, with what it costs in a year', async () => {
    const own = { departmentId };
    // The later claim leaves out what the first one said.
    await claim('SOFTWARE', agoOrAhead(-35), 1000, { plan: 'Pro', billingCycle: 'Monthly', seats: 4, owner: 'Dev', renewalDate: agoOrAhead(100) }, own);
    const latest = await claim('SOFTWARE', agoOrAhead(-5), 1200, { plan: 'pro ', seats: 5 }, { ...own, merchant: ' FIGMA' });
    await claim('SOFTWARE', agoOrAhead(-5), 300, { plan: 'Pro', billingCycle: 'Quarterly' });
    await claim('DEV_TOOLS', agoOrAhead(-355), 5000, { billingCycle: 'Yearly', renewalDate: agoOrAhead(10) }, { merchant: 'JetBrains' });
    // Bought once, but it ends.
    await claim('DEV_TOOLS', agoOrAhead(-400), 700, { billingCycle: 'One-time', renewalDate: agoOrAhead(-3) }, { merchant: 'Certs' });

    const { subscriptions: s, today } = await report();
    expect(today).toBe(agoOrAhead(0));
    expect(s.items.map((i) => [i.merchant, i.renewal, i.yearly])).toEqual([
      ['Certs', agoOrAhead(-3), null],
      ['JetBrains', agoOrAhead(10), '5000'],
      ['FIGMA', agoOrAhead(100), '14400'],
      ['Figma', null, '1200'],
    ]);
    expect(s.items[2]).toMatchObject({ id: latest.id, plan: 'pro', department: 'Platform', seats: '5', cycle: 'Monthly', owner: 'Dev', amount: '1200', lastDate: agoOrAhead(-5) });
    expect(s).toMatchObject({ total: 4, yearly: '20600', withoutYearly: 1, unknown: 1 });
  });

  it('leaves out what has stopped, was bought once or is not approved', async () => {
    await claim('SOFTWARE', agoOrAhead(-63), 10, { billingCycle: 'Monthly' }, { merchant: 'Stopped' });
    await claim('SOFTWARE', agoOrAhead(-62), 10, { billingCycle: 'Monthly' }, { merchant: 'Late' });
    await claim('SOFTWARE', agoOrAhead(-1), 10, { billingCycle: 'One-time' }, { merchant: 'Once' });
    await claim('SOFTWARE', agoOrAhead(-500), 10, { billingCycle: 'Yearly', renewalDate: agoOrAhead(-91) }, { merchant: 'Forgotten' });
    await claim('SOFTWARE', agoOrAhead(-1), 10, { billingCycle: 'Monthly' }, { merchant: 'Waiting', status: 'SUBMITTED' });
    await claim('CLOUD', agoOrAhead(-1), 10, {}, { merchant: 'Not software' });
    // Renewed since: the old date says nothing any more.
    await claim('SOFTWARE', agoOrAhead(-370), 10, { billingCycle: 'Yearly', renewalDate: agoOrAhead(-5) }, { merchant: 'Renewed' });
    await claim('SOFTWARE', agoOrAhead(-5), 12, { billingCycle: 'Yearly' }, { merchant: 'Renewed' });
    const { subscriptions: s } = await report();
    expect(s.items.map((i) => [i.merchant, i.renewal])).toEqual([['Late', null], ['Renewed', null]]);
  });

  it('lists hardware with its asset details, and says how much cannot be traced or placed', async () => {
    const laptop = (await prisma.expenseSubcategory.findFirstOrThrow({ where: { tenantId, categoryId: category.HARDWARE }, orderBy: { name: 'asc' } }));
    const mapped = { departmentId, projectId };
    const first = await claim('HARDWARE', '2026-04-01', 900, { assetTag: 'LT-1', serialNumber: 'SN9', assignedTo: 'Dev', warrantyEnd: '2029-04-01' }, { ...mapped, subcategoryId: laptop.id, merchant: 'Dell' });
    await claim('HARDWARE', '2026-06-30', 100, { assignedTo: 'Dev' }, { departmentId, merchant: 'Shop' });
    await claim('HARDWARE', '2026-07-01', 50, {}, { merchant: 'Later' });
    const r = await report();
    expect(r.hardware).toEqual({ total: '1000', count: 2, untracked: 1, kinds: [{ name: laptop.name, total: '900', count: 1 }, { name: null, total: '100', count: 1 }] });
    expect(r.mapped).toEqual({ total: '1000', count: 2, withBoth: '900', without: 1 });

    const page = async (offset: number) => (await admin.agent.get(`/analytics/it/hardware?${RANGE}&limit=1&offset=${offset}`).expect(200)).body as { items: unknown[] };
    expect((await page(0)).items[0]).toMatchObject({ merchant: 'Shop', assetTag: null, project: null });
    expect((await page(1)).items).toEqual([{ id: first.id, date: '2026-04-01', merchant: 'Dell', kind: laptop.name, assetTag: 'LT-1', serialNumber: 'SN9', assignedTo: 'Dev', warrantyEnd: '2029-04-01', employee: 'Dev', department: 'Platform', project: 'SHOP', amount: '900' }]);
  });

  it('is only for people who see every claim, of their own company', async () => {
    await claim('HARDWARE', '2026-04-01', 900);
    await claim('CLOUD', '2026-04-01', 900);
    await claim('SOFTWARE', agoOrAhead(-1), 900, { billingCycle: 'Monthly' });
    const auditor = await invite(app, admin, { name: 'Audit', roles: ['AUDITOR'] });
    expect((await report(auditor)).hardware.count).toBe(1);
    for (const path of ['it', 'it/hardware', 'it.xlsx']) {
      await dev.agent.get(`/analytics/${path}?${RANGE}`).expect(403);
      await admin.agent.get(`/analytics/${path}?from=2026-06-30&to=2026-04-01`).expect(400);
    }
    expect(await report(other)).toMatchObject({ mapped: { count: 0, total: '0' }, cloud: { count: 0, months: [] }, subscriptions: { items: [], total: 0, yearly: '0' }, hardware: { count: 0, kinds: [] } });
    expect((await other.agent.get(`/analytics/it/hardware?${RANGE}`).expect(200)).body).toEqual({ items: [] });
  });

  it('gives the same as a spreadsheet', async () => {
    await claim('CLOUD', '2026-04-03', 100, { provider: 'AWS', accountId: '=1+1', billingMonth: '2026-04' });
    // Only there to compare April with, so not in the file.
    await claim('CLOUD', '2026-03-03', 70, { provider: 'AWS', billingMonth: '2026-03' });
    await claim('SOFTWARE', agoOrAhead(-1), 10, { plan: 'Pro', billingCycle: 'Monthly', seats: 5, renewalDate: agoOrAhead(9) });
    await claim('HARDWARE', '2026-04-01', 900, { assetTag: 'LT-1', warrantyEnd: '2029-04-01' }, { merchant: 'Dell' });
    const res = await admin.agent.get(`/analytics/it.xlsx?${RANGE}`).buffer(true).parse((r, done) => {
      const parts: Buffer[] = [];
      r.on('data', (d: Buffer) => parts.push(d));
      r.on('end', () => done(null, Buffer.concat(parts)));
    }).expect(200);
    const file = sheets(res.body as Buffer);
    expect(Object.keys(file)).toEqual(expect.arrayContaining(['Cloud bills', 'Subscriptions', 'Hardware']));
    expect(file['Cloud bills']).toHaveLength(1);
    expect(file['Cloud bills'][0]).toMatchObject({ Month: 't:2026-04', Provider: 't:AWS', 'Account or subscription ID': 't:=1+1' });
    expect(file.Subscriptions[0]).toMatchObject({ Merchant: 't:Figma', Plan: 't:Pro', Seats: 't:5', Billed: 't:Monthly' });
    expect(file.Hardware[0]).toMatchObject({ Merchant: 't:Dell', 'Asset tag': 't:LT-1', Employee: 't:Dev' });
  });
});
