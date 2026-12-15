import { INestApplication } from '@nestjs/common';
import { ExpenseStatus, Prisma, PrismaClient } from '@prisma/client';
import { Turns } from '../src/analytics/turns';
import { usageOf, usageOfMany } from '../src/budgets/budget-usage';
import { categoryId, createApp, invite, registerCompany, Session } from './helpers';

interface Line { key: string; name: string; total: string; count: number }
interface Breakdown { total: string; top: Line[]; rest: { groups: number; total: string; count: number } | null }
interface Spend {
  scope: string;
  total: string;
  count: number;
  previous: { from: string; to: string; total: string; count: number };
  awaiting: { total: string; count: number };
  times: { approvalHours: number | null; approvals: number; paymentHours: number | null; payments: number };
  overTime: { unit: string; points: { from: string; to: string; total: string; count: number }[] };
  by: Record<'category' | 'department' | 'project' | 'employee' | 'merchant' | 'client', Breakdown>;
  it: { code: string; vendors: Breakdown }[];
}

const RANGE = 'from=2026-04-01&to=2026-06-30';

describe('Analytics', () => {
  let app: INestApplication;
  let prisma: PrismaClient;
  let admin: Session;
  let fin: Session;
  let auditor: Session;
  let boss: Session; // above the lead
  let lead: Session;
  let dev: Session;
  let ops: Session; // reports to the admin, outside the lead's team
  let tenantId: string;
  let food: string;
  let cloud: string;
  let eng: string;
  let opsDept: string;
  let acme: string;
  let inside: string;

  beforeAll(async () => {
    ({ app, prisma } = await createApp());
    admin = await registerCompany(app);
    fin = await invite(app, admin, { name: 'Fin', roles: ['FINANCE'], managerId: admin.id });
    auditor = await invite(app, admin, { name: 'Audra', roles: ['AUDITOR'] });
    boss = await invite(app, admin, { name: 'Boss', managerId: admin.id });
    lead = await invite(app, admin, { name: 'Lead', managerId: boss.id });
    dev = await invite(app, admin, { name: 'Dev', managerId: lead.id });
    ops = await invite(app, admin, { name: 'Omar', managerId: admin.id });
    tenantId = (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).tenantId;
    food = await categoryId(dev, 'FOOD_TRANSPORT');
    cloud = await categoryId(dev, 'CLOUD');
    eng = (await admin.agent.post('/departments').send({ name: 'Engineering', code: 'ENG' }).expect(201)).body.id;
    opsDept = (await admin.agent.post('/departments').send({ name: 'Operations', code: 'OPS' }).expect(201)).body.id;
    acme = (await admin.agent.post('/projects').send({ name: 'Acme web', code: 'ACME', client: 'Acme Corp', billable: true }).expect(201)).body.id;
    inside = (await admin.agent.post('/projects').send({ name: 'Inside', code: 'INS' }).expect(201)).body.id;
  });
  afterAll(() => app.close());
  afterEach(async () => {
    await prisma.expense.deleteMany({});
    await prisma.budget.deleteMany({});
    await prisma.department.updateMany({ data: { headId: null } });
    await prisma.project.updateMany({ data: { managerId: null } });
  });

  const claim = (s: Session, amount: number, extra: Partial<Prisma.ExpenseUncheckedCreateInput> = {}) =>
    prisma.expense.create({
      data: {
        tenantId,
        userId: s.id,
        expenseDate: new Date('2026-05-10'),
        merchant: 'Cafe',
        amount,
        currency: 'INR',
        categoryId: food,
        paymentMode: 'CASH',
        status: ExpenseStatus.APPROVED,
        submittedAt: new Date('2026-05-11T06:00:00Z'),
        decidedAt: new Date('2026-05-11T12:00:00Z'),
        ...extra,
      },
    });
  const spend = async (s: Session, query = RANGE) => (await s.agent.get(`/analytics/spend?${query}`).expect(200)).body as Spend;
  const claims = async (s: Session, query = RANGE) =>
    (await s.agent.get(`/analytics/claims?${query}`).expect(200)).body as { items: { id: string; merchant: string; canOpen: boolean }[]; total: number };
  const csv = async (s: Session, query = RANGE) => (await s.agent.get(`/analytics/claims.csv?${query}`).expect(200)).text.replace('﻿', '').trimEnd().split('\r\n');
  const sum = (b: Breakdown) => b.top.map((l) => [l.name, Number(l.total), l.count]);

  describe('who sees what', () => {
    it('shows own claims, the whole reporting line, or the company', async () => {
      await claim(dev, 1);
      await claim(lead, 10);
      await claim(boss, 100);
      await claim(ops, 1000);
      const totals = await Promise.all([dev, lead, boss, ops, fin, admin, auditor].map(async (s) => {
        const r = await spend(s);
        return [r.scope, Number(r.total), (await claims(s)).total, (await csv(s)).length - 1];
      }));
      expect(totals).toEqual([
        ['own', 1, 1, 1],
        ['team', 11, 2, 2],
        ['team', 111, 3, 3],
        ['own', 1000, 1, 1],
        ['org', 1111, 4, 4],
        ['org', 1111, 4, 4],
        ['org', 1111, 4, 4],
      ]);
    });

    it('adds departments someone heads and projects they manage', async () => {
      await prisma.department.update({ where: { id: opsDept }, data: { headId: dev.id } });
      await prisma.project.update({ where: { id: acme }, data: { managerId: dev.id } });
      await claim(dev, 1);
      await claim(ops, 10, { departmentId: opsDept });
      await claim(ops, 100, { projectId: acme, departmentId: opsDept }); // both, but counted once
      await claim(ops, 1000, { projectId: inside, departmentId: eng });
      const r = await spend(dev);
      expect([r.scope, Number(r.total), r.count]).toEqual(['team', 111, 3]);
    });

    it('cannot be widened by asking for someone else', async () => {
      await claim(ops, 1000);
      const query = `${RANGE}&userId=${ops.id}`;
      expect((await spend(dev, query)).count).toBe(0);
      expect((await claims(dev, query)).total).toBe(0);
      expect(await csv(dev, query)).toHaveLength(1);
    });

    it('keeps companies apart', async () => {
      await claim(dev, 5);
      const other = await registerCompany(app, 'Other Co');
      expect(await spend(other)).toMatchObject({ scope: 'org', count: 0 });
      expect((await spend(other, `${RANGE}&userId=${dev.id}`)).count).toBe(0);
      expect((await claims(other, `${RANGE}&categoryId=${food}`)).total).toBe(0);
      expect(await csv(other)).toHaveLength(1);
    });

    it('survives a loop in the reporting line', async () => {
      await prisma.user.update({ where: { id: boss.id }, data: { managerId: dev.id } });
      await claim(lead, 10);
      expect(Number((await spend(dev)).total)).toBe(10);
      await prisma.user.update({ where: { id: boss.id }, data: { managerId: admin.id } });
    });

    it('only links claims the reader may open', async () => {
      const id = (await claim(dev, 1)).id;
      expect((await claims(boss)).items).toMatchObject([{ id, canOpen: false }]);
      await boss.agent.get(`/expenses/${id}`).expect(404);
      expect((await claims(dev)).items).toMatchObject([{ canOpen: true }]);
      await prisma.expenseEvent.create({ data: { tenantId, expenseId: id, actorId: lead.id, action: 'APPROVED' } });
      expect((await claims(lead)).items).toMatchObject([{ canOpen: true }]);
      await lead.agent.get(`/expenses/${id}`).expect(200);
    });
  });

  describe('figures', () => {
    it('count approved, scheduled and paid claims, with waiting ones apart', async () => {
      const all: ExpenseStatus[] = ['DRAFT', 'SUBMITTED', 'SENT_BACK', 'REJECTED', 'APPROVED', 'SCHEDULED', 'PAID'];
      for (const [i, status] of all.entries()) await claim(dev, 10 ** i / 100, { status });
      const r = await spend(fin);
      expect([r.total, r.count]).toEqual(['11100', 3]);
      expect(r.awaiting).toEqual({ total: '0.1', count: 1 });
    });

    it('include both end dates and compare with the same number of days before', async () => {
      for (const d of ['2026-03-31', '2026-04-01', '2026-06-30', '2026-07-01', '2025-12-31', '2025-12-30']) await claim(dev, 1, { expenseDate: new Date(d) });
      const r = await spend(fin);
      expect(r.count).toBe(2);
      expect(r.previous).toEqual({ from: '2025-12-31', to: '2026-03-31', total: '2', count: 2 });
    });

    it('break spend down by everything, biggest first', async () => {
      await claim(dev, 100, { departmentId: eng, projectId: acme, billable: true, merchant: 'AWS', categoryId: cloud });
      await claim(dev, 50.25, { departmentId: eng, merchant: ' aws ', categoryId: cloud });
      await claim(ops, 30, { departmentId: opsDept, projectId: inside, billable: true });
      await claim(ops, 20);
      const r = await spend(fin);
      expect(sum(r.by.category)).toEqual([['Cloud services (AWS, Azure, GCP)', 150.25, 2], ['Office food and transportation', 50, 2]]);
      expect(sum(r.by.department)).toEqual([['Engineering', 150.25, 2], ['Operations', 30, 1], ['No department', 20, 1]]);
      expect(sum(r.by.project)).toEqual([['ACME Acme web', 100, 1], ['No project', 70.25, 2], ['INS Inside', 30, 1]]);
      expect(sum(r.by.employee)).toEqual([['Dev', 150.25, 2], ['Omar', 50, 2]]);
      expect(r.by.merchant.top.map((l) => [l.key, l.count])).toEqual([['aws', 2], ['cafe', 2]]);
      expect(sum(r.by.client)).toEqual([['Acme Corp', 100, 1], ['No client named', 30, 1]]);
      expect(r.it.map((c) => [c.code, c.vendors.top.map((l) => [l.key, Number(l.total)])])).toEqual([['CLOUD', [['aws', 150.25]]]]);
      // Every line leads to exactly its own claims.
      const param = { category: 'categoryId', department: 'departmentId', project: 'projectId', employee: 'userId', merchant: 'merchant', client: 'client' };
      for (const [d, name] of Object.entries(param)) {
        for (const l of r.by[d as keyof typeof param].top) {
          const q = `${RANGE}&${name}=${encodeURIComponent(l.key)}`;
          const only = await spend(fin, q);
          expect([d, l.key, only.total, only.count, (await claims(fin, q)).total]).toEqual([d, l.key, l.total, l.count, l.count]);
        }
      }
    });

    it('fold everything after the top ten into one line that still adds up', async () => {
      for (let i = 1; i <= 13; i++) await claim(dev, i, { merchant: `Shop ${String(i).padStart(2, '0')}`, categoryId: cloud });
      const r = await spend(fin);
      expect(r.by.merchant.top).toHaveLength(10);
      expect(r.by.merchant).toMatchObject({ total: '91', rest: { groups: 3, total: '6', count: 3 } });
      expect(r.it[0].vendors).toMatchObject({ total: '91', rest: { groups: 8, total: '36', count: 8 } });
      expect(r.it[0].vendors.top).toHaveLength(5);
    });

    it('fill empty days and months, and cut months at the chosen dates', async () => {
      await claim(dev, 7, { expenseDate: new Date('2026-05-31') });
      const months = (await spend(fin, 'from=2026-04-15&to=2026-06-10')).overTime;
      expect(months).toEqual({
        unit: 'month',
        points: [
          { from: '2026-04-15', to: '2026-04-30', total: '0', count: 0 },
          { from: '2026-05-01', to: '2026-05-31', total: '7', count: 1 },
          { from: '2026-06-01', to: '2026-06-10', total: '0', count: 0 },
        ],
      });
      const days = (await spend(fin, 'from=2026-05-30&to=2026-06-01')).overTime;
      expect([days.unit, days.points.map((p) => [p.from, p.to, p.total])]).toEqual(['day', [['2026-05-30', '2026-05-30', '0'], ['2026-05-31', '2026-05-31', '7'], ['2026-06-01', '2026-06-01', '0']]]);
    });

    it('give typical times as medians, without corporate cards in the payment time', async () => {
      const at = (h: number) => new Date(Date.UTC(2026, 4, 11, h));
      const paid = (approveAfter: number, payAfter: number, paymentMode: 'CASH' | 'CORPORATE_CARD' = 'CASH') =>
        claim(dev, 1, { status: 'PAID', submittedAt: at(0), decidedAt: at(approveAfter), paidAt: at(approveAfter + payAfter), paymentMode });
      await paid(1, 10);
      await paid(3, 30);
      await paid(500, 20);
      await paid(3, 9000, 'CORPORATE_CARD');
      expect((await spend(fin)).times).toEqual({ approvalHours: 3, approvals: 4, paymentHours: 20, payments: 3 });
      await prisma.expense.deleteMany({});
      expect((await spend(fin)).times).toEqual({ approvalHours: null, approvals: 0, paymentHours: null, payments: 0 });
    });
  });

  it('shows budgets that overlap the dates, fullest first, to those who may see them', async () => {
    const make = async (departmentId: string, date: string, allocated: number) =>
      (await admin.agent.post('/budgets').send({ departmentId, period: 'MONTH', date, allocated }).expect(201)).body.id as string;
    const half = await make(eng, '2026-05-01', 200);
    const over = await make(opsDept, '2026-06-01', 100);
    await make(eng, '2026-07-01', 100);
    await claim(dev, 100, { departmentId: eng });
    await claim(dev, 150, { departmentId: opsDept, expenseDate: new Date('2026-06-02') });
    const ids = async (s: Session, extra = '') => ((await s.agent.get(`/analytics/budgets?${RANGE}${extra}`).expect(200)).body as { items: { id: string }[] }).items.map((b) => b.id);
    expect(await ids(fin)).toEqual([over, half]);
    expect(await ids(fin, `&departmentId=${eng}`)).toEqual([half]);
    expect(await ids(fin, '&departmentId=none')).toEqual([]);
    expect(await ids(dev)).toEqual([]);
  });

  it('ranks every budget, with the same figures the Budgets page shows', async () => {
    const depts = [eng, opsDept, null];
    const claimData = (i: number) => ({
      departmentId: depts[i % 3],
      projectId: [acme, inside, null, null][i % 4],
      categoryId: i % 5 === 0 ? cloud : food,
      status: (['APPROVED', 'PAID', 'SUBMITTED', 'SCHEDULED', 'REJECTED', 'DRAFT'] as const)[i % 6],
      expenseDate: new Date(Date.UTC(2026, 3 + (i % 9), 1 + (i % 28))),
    });
    for (let i = 0; i < 60; i++) await claim(dev, 10 + i, claimData(i));
    const budgets: Prisma.BudgetCreateManyInput[] = [];
    for (let m = 3; m < 12; m++) {
      for (const departmentId of depts) for (const projectId of [acme, null]) for (const category of [cloud, null]) {
        budgets.push({ tenantId, departmentId, projectId, categoryId: category, period: 'MONTH', startDate: new Date(Date.UTC(2026, m, 1)), endDate: new Date(Date.UTC(2026, m + 1, 0)), allocated: 100_000 });
      }
    }
    budgets.push({ tenantId, period: 'YEAR', startDate: new Date('2026-04-01'), endDate: new Date('2027-03-31'), allocated: 100_000 });
    await prisma.budget.createMany({ data: budgets });
    const all = await prisma.budget.findMany({});
    const ids = all.map((b) => b.id);
    const [one, many] = await Promise.all([prisma.$transaction((tx) => usageOf(tx, tenantId, ids)), prisma.$transaction((tx) => usageOfMany(tx, tenantId, all))]);
    const plain = (u: typeof one) => ids.map((id) => Object.values(u.get(id)!).map(String));
    expect(plain(many)).toEqual(plain(one));
    expect(plain(one).flat().filter((n) => n !== '0').length).toBeGreaterThan(30);

    // The oldest of more than a hundred budgets is the fullest.
    const april = all.find((b) => b.startDate.getUTCMonth() === 3 && b.period === 'MONTH' && b.departmentId === null && b.projectId === null && b.categoryId === null)!;
    await prisma.budget.update({ where: { id: april.id }, data: { allocated: 1 } });
    const res = (await fin.agent.get('/analytics/budgets?from=2026-04-01&to=2026-12-31').expect(200)).body as { items: { id: string }[]; total: number };
    expect([res.items[0].id, res.items.length, res.total]).toEqual([april.id, 10, budgets.length]);
  });

  describe('files', () => {
    it('list approved claims by expense date, safe to open in a spreadsheet', async () => {
      const { id } = await claim(dev, 1234.5, {
        departmentId: eng,
        projectId: acme,
        billable: true,
        merchant: '=HYPERLINK("http://x","y")',
        description: 'Lunch, with "Acme"',
        submittedAt: new Date('2026-05-10T20:00:00Z'), // already the 11th in India
      });
      const res = await fin.agent.get(`/analytics/claims.csv?${RANGE}`).expect(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.text).toBe(
        `\ufeffDate,Employee,Employee ID,Department,Category,Sub-category,GL code,Project code,Project,Billable,Client,Merchant,Description,Details,Spending rules broken,Why there is no receipt,Amount,Currency,Billed amount,Billed in,Day's rate,Paid with,Status,Submitted,Approved,Paid on,Payment reference,Claim ID,Cost centre\r\n` +
          `2026-05-10,Dev,,Engineering,Office food and transportation,,,ACME,Acme web,Yes,Acme Corp,"'=HYPERLINK(""http://x"",""y"")","Lunch, with ""Acme""",,,,1234.50,INR,,,,CASH,APPROVED,2026-05-11,2026-05-11,,,${id},\r\n`,
      );
      // Others do not get descriptions, payment references and reasons for a missing receipt of their team's claims.
      const [head] = await csv(lead);
      expect(head).not.toMatch(/Description|Payment reference|no receipt/);
    });

    it('list reimbursements by the day they were paid', async () => {
      const paid = (paidAt: string, extra = {}) => claim(dev, 1, { status: 'PAID', expenseDate: new Date('2026-01-01'), paidAt: new Date(paidAt), paymentReference: paidAt, ...extra });
      await paid('2026-06-30T18:00:00Z'); // 30 June in India
      await paid('2026-06-30T19:00:00Z'); // 1 July in India
      await paid('2026-05-01T06:00:00Z');
      await paid('2026-05-02T06:00:00Z', { paymentMode: 'CORPORATE_CARD' });
      await claim(dev, 1);
      const rows = await csv(fin, `${RANGE}&report=reimbursements`);
      expect(rows.slice(1).map((r) => r.split(',').at(-3))).toEqual(['2026-05-01T06:00:00Z', '2026-06-30T18:00:00Z']);
      // The same zone written as an offset means the same days.
      await prisma.tenant.update({ where: { id: tenantId }, data: { timezone: '+05:30' } });
      expect(await csv(fin, `${RANGE}&report=reimbursements`)).toEqual(rows);
      await prisma.tenant.update({ where: { id: tenantId }, data: { timezone: 'Asia/Kolkata' } });
    });
  });

  it('pages through claims, newest first', async () => {
    for (let i = 1; i <= 5; i++) await claim(dev, i, { merchant: `M${i}`, expenseDate: new Date(`2026-05-0${i}`) });
    const names = async (q: string) => (await claims(fin, `${RANGE}&${q}`)).items.map((c) => c.merchant);
    expect([await names('limit=2'), await names('limit=2&offset=2'), await names('limit=2&offset=4')]).toEqual([['M5', 'M4'], ['M3', 'M2'], ['M1']]);
  });

  it('refuses bad questions', async () => {
    const bad = ['', 'from=2026-01-01', 'from=2026-02-30&to=2026-03-01', 'from=2026-03-02&to=2026-03-01', 'from=2000-01-01&to=2026-01-01', `${RANGE}&categoryId=x`, `${RANGE}&departmentId=x`, `${RANGE}&client=Acme`, `${RANGE}&merchant=a&merchant=b`, `${RANGE}&nope=1`,
      'from=9999-12-01&to=9999-12-31', 'from=0000-01-01&to=0000-02-01', 'from=0001-01-01&to=0001-02-01', 'from=1999-12-31&to=2000-01-02', `${RANGE}&departmentId=NONE`, `${RANGE}&projectId=None`, `${RANGE}&merchant=a%00`, `${RANGE}&client=%3Da%00`];
    for (const q of bad) for (const path of ['spend', 'budgets', 'claims', 'claims.csv']) await fin.agent.get(`/analytics/${path}?${q}`).expect(400);
    await fin.agent.get(`/analytics/claims?${RANGE}&limit=1000`).expect(400);
    await fin.agent.get(`/analytics/claims.csv?${RANGE}&report=x`).expect(400);
  });

  it('answers one person asking for a lot at once without failing anyone', async () => {
    await claim(dev, 5);
    const many = Array.from({ length: 10 }, () => fin.agent.get(`/analytics/spend?${RANGE}`).then((r) => r.status));
    const others = await Promise.all([dev.agent.get('/auth/me'), dev.agent.get('/expenses'), spend(dev)]);
    expect([others[0].status, others[1].status, others[2].count]).toEqual([200, 200, 1]);
    expect(new Set(await Promise.all(many))).toEqual(new Set([200]));
  });

  describe('turns', () => {
    const limits = { atOnce: 2, waitingEach: 3, waitingAll: 5, waitMs: 1000 };
    const tick = () => new Promise((r) => setImmediate(r));

    it('run a few at once and go to whoever has the fewest running', async () => {
      const turns = new Turns(limits);
      const order: string[] = [];
      const ask = (who: string) => turns.take(who).then((done) => (order.push(who), done));
      const a1 = await ask('a');
      const a2 = await ask('a');
      void ask('a');
      void ask('a');
      const b = ask('b');
      await tick();
      expect(order).toEqual(['a', 'a']);
      a1();
      a1(); // giving it back twice counts once
      await tick();
      expect(order).toEqual(['a', 'a', 'b']);
      (await b)();
      a2();
      await tick();
      expect(order).toEqual(['a', 'a', 'b', 'a', 'a']);
    });

    it('refuse too many waiting, time out, and drop those who left', async () => {
      const turns = new Turns({ ...limits, atOnce: 1, waitMs: 60 });
      const done = await turns.take('a');
      const left = new AbortController();
      const gone = expect(turns.take('a', left.signal)).rejects.toMatchObject({ status: 503 });
      const late = [1, 2].map(() => expect(turns.take('a')).rejects.toMatchObject({ status: 503 }));
      await expect(turns.take('a')).rejects.toMatchObject({ status: 429 });
      left.abort();
      await gone;
      await Promise.all(late);
      done();
      (await turns.take('b'))();
    });
  });
});
