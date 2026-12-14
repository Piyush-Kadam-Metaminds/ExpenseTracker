import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { fromDateString, toDateString, todayIn } from '../common/dates';
import { PagedRange, RangeQuery } from './analytics.dto';
import { AnalyticsService } from './analytics.service';
import { About, Column, madeBy, MAX_SHEET, periodText, Table } from './report';
import { assertRange, MERCHANT_KEY, ORG_WIDE, SPENT, spentIn } from './slice';
import { toXlsx } from './xlsx';

type Tx = Prisma.TransactionClient;
interface Company { name: string; baseCurrency: string; timezone: string }

/** The categories every company starts with, by code. The answers below are to their own fields. */
const CLOUD = ['CLOUD'];
const SUBSCRIPTIONS = ['SOFTWARE', 'DEV_TOOLS'];
const HARDWARE = ['HARDWARE'];
/** More subscriptions than this are in the spreadsheet only. */
const MAX_LISTED = 200;
const MAX_ACCOUNTS = 20;
/** How often something billed this way is paid in a year, and after how many days without a claim it has probably stopped. */
const CYCLES: Record<string, { times: number; days: number }> = { monthly: { times: 12, days: 62 }, quarterly: { times: 4, days: 186 }, yearly: { times: 1, days: 400 } };
const ONE_TIME = 'one-time';
const OTHER_CYCLE_DAYS = 400;
/** A renewal date that passed without a new claim stays on the list this long. */
const PASSED_DAYS = 90;

const zero = new Prisma.Decimal(0);
const daysFrom = (date: string, days: number) => toDateString(new Date(fromDateString(date).getTime() + days * 86_400_000));
const monthBefore = (month: string) => toDateString(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1))).slice(0, 7);

interface Bill { month: string; provider: string | null; account: string | null; total: Prisma.Decimal; count: number }

interface SubscriptionRow {
  /** The last claim for it. */
  id: string;
  merchant: string;
  plan: string | null;
  department: string | null;
  seats: string | null;
  cycle: string | null;
  owner: string | null;
  renewal: string | null;
  lastDate: string;
  amount: Prisma.Decimal;
}
export interface Subscription extends SubscriptionRow {
  /** What it costs in a year at the last price, if it says how often it is billed. */
  yearly: Prisma.Decimal | null;
}

interface HardwareRow {
  id: string;
  date: string;
  merchant: string;
  kind: string | null;
  assetTag: string | null;
  serialNumber: string | null;
  assignedTo: string | null;
  warrantyEnd: string | null;
  employee: string;
  department: string | null;
  project: string | null;
  amount: Prisma.Decimal;
}

/**
 * Cloud, software and hardware spend, from what people filled in on approved claims. Only for people
 * who see every claim: who looks after a tool or got a laptop is in here.
 */
@Injectable()
export class ItService {
  constructor(private readonly analytics: AnalyticsService) {}

  async report(actor: AuthUser, q: RangeQuery) {
    return this.read(actor, q, async (tx, company, today) => {
      const subscriptions = await subscriptionsOf(tx, actor.tenantId, today);
      return {
        currency: company.baseCurrency,
        today,
        mapped: await mapped(tx, actor.tenantId, q),
        cloud: cloudSummary(await bills(tx, actor.tenantId, q), q),
        subscriptions: {
          items: subscriptions.slice(0, MAX_LISTED),
          total: subscriptions.length,
          yearly: subscriptions.reduce((sum, s) => sum.add(s.yearly ?? 0), zero),
          // Billed in a way that no yearly cost can be worked out from.
          withoutYearly: subscriptions.filter((s) => !s.yearly).length,
          unknown: await unknownSubscriptions(tx, actor.tenantId, today),
        },
        hardware: await hardwareSummary(tx, actor.tenantId, q),
      };
    });
  }

  async hardware(actor: AuthUser, q: PagedRange) {
    return this.read(actor, q, async (tx) => ({ items: await hardwareOf(tx, actor.tenantId, q, q.limit ?? 50, q.offset ?? 0) }));
  }

  async xlsx(actor: AuthUser, q: RangeQuery): Promise<Buffer> {
    return this.read(actor, q, async (tx, company, today) => {
      const hardware = await hardwareOf(tx, actor.tenantId, q, MAX_SHEET + 1, 0);
      if (hardware.length > MAX_SHEET) throw new BadRequestException(`That is more than ${MAX_SHEET.toLocaleString('en-IN')} claims. Choose a shorter period.`);
      const tables: Table[] = [
        {
          title: 'Cloud bills',
          columns: [text('Month', 12), text('Provider', 20), text('Account or subscription ID', 32), { heading: 'Claims', kind: 'count', width: 10 }, money('Spend')],
          rows: (await bills(tx, actor.tenantId, q)).filter((b) => b.month >= q.from.slice(0, 7)).map((b) => [b.month, b.provider ?? 'Not given', b.account, b.count, b.total.toFixed(2)]),
        },
        {
          title: 'Subscriptions',
          columns: [text('Merchant', 28), text('Plan', 22), text('Department', 18), text('Seats', 10), text('Billed', 14), money('Last amount'), money('A year, at that price'), date('Renews on'), text('Looked after by', 24), date('Last claim'), text('Claim ID', 38)],
          rows: (await subscriptionsOf(tx, actor.tenantId, today)).map((s) => [s.merchant, s.plan, s.department, s.seats, s.cycle, s.amount.toFixed(2), s.yearly?.toFixed(2) ?? null, s.renewal, s.owner, s.lastDate, s.id]),
        },
        {
          title: 'Hardware',
          columns: [date('Date'), text('Merchant', 26), text('Kind', 18), text('Asset tag', 16), text('Serial number', 22), text('Assigned to', 22), date('Warranty ends'), text('Employee', 22), text('Department', 18), text('Project', 16), money('Amount'), text('Claim ID', 38)],
          rows: hardware.map((h) => [h.date, h.merchant, h.kind, h.assetTag, h.serialNumber, h.assignedTo, h.warrantyEnd, h.employee, h.department, h.project, h.amount.toFixed(2), h.id]),
        },
      ];
      const about: About = [
        ['Company', company.name],
        ['Period', periodText(q)],
        ['Cloud bills', 'Approved claims, by the month each bill is for. Whole months.'],
        ['Subscriptions', `As they stand on ${today}, from the last approved claim of each. Not only of this period.`],
        ['Hardware', 'Approved claims, by expense date'],
        ['Made', madeBy(actor, company.timezone)],
      ];
      return toXlsx(tables, about, company.baseCurrency);
    });
  }

  private async read<R>(actor: AuthUser, q: RangeQuery, fn: (tx: Tx, company: Company, today: string) => Promise<R>): Promise<R> {
    if (!actor.roles.some((r) => ORG_WIDE.includes(r))) throw new ForbiddenException('Only finance, admins and auditors can see the IT spend report');
    assertRange(q);
    return this.analytics.snapshot(async (tx) => {
      const company = await tx.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { name: true, baseCurrency: true, timezone: true } });
      return fn(tx, company, todayIn(company.timezone));
    });
  }
}

/** An answer, or null when it is missing. */
const answer = (key: string) => Prisma.sql`nullif(btrim(e."details" ->> ${key}), '')`;
const approvedIn = (tenantId: string, codes: string[]) => Prisma.sql`
  e."tenantId" = ${tenantId}::uuid AND e."status" = ANY(${SPENT}::"ExpenseStatus"[])
  AND e."categoryId" IN (SELECT c."id" FROM "ExpenseCategory" c WHERE c."tenantId" = ${tenantId}::uuid AND c."code" = ANY(${codes}::text[]))`;

/** Of all cloud, software and hardware spend, how much has both a department and a project. */
async function mapped(tx: Tx, tenantId: string, q: RangeQuery) {
  const [row] = await tx.$queryRaw<{ total: Prisma.Decimal | null; count: number; withBoth: Prisma.Decimal | null; without: number }[]>`
    SELECT SUM(e."amount") AS "total", COUNT(*)::int AS "count",
           SUM(e."amount") FILTER (WHERE e."departmentId" IS NOT NULL AND e."projectId" IS NOT NULL) AS "withBoth",
           (COUNT(*) FILTER (WHERE e."departmentId" IS NULL OR e."projectId" IS NULL))::int AS "without"
    FROM "Expense" e WHERE ${approvedIn(tenantId, [...CLOUD, ...SUBSCRIPTIONS, ...HARDWARE])} AND ${spentIn(q)}`;
  return { ...row, total: row.total ?? zero, withBoth: row.withBoth ?? zero };
}

/**
 * Cloud bills by the month they are for, in the whole months of the period and the one before, to compare
 * the first with. A bill for November is often dated December, so going by the expense date would put two in
 * one month and none in another. Where nobody filled the month in, the expense date says it.
 */
function bills(tx: Tx, tenantId: string, q: RangeQuery): Promise<Bill[]> {
  return tx.$queryRaw<Bill[]>`
    SELECT * FROM (
      SELECT coalesce(${answer('billingMonth')}, to_char(e."expenseDate", 'YYYY-MM')) AS "month", ${answer('provider')} AS "provider", ${answer('accountId')} AS "account",
             SUM(e."amount") AS "total", COUNT(*)::int AS "count"
      FROM "Expense" e WHERE ${approvedIn(tenantId, CLOUD)}
      GROUP BY 1, 2, 3
    ) b
    WHERE b."month" BETWEEN ${monthBefore(q.from.slice(0, 7))} AND ${q.to.slice(0, 7)}
    ORDER BY b."month" DESC, b."total" DESC, b."provider", b."account"`;
}

function cloudSummary(all: Bill[], q: RangeQuery) {
  const first = q.from.slice(0, 7);
  const inPeriod = all.filter((b) => b.month >= first);
  const add = <K extends string | null>(list: Bill[], keyOf: (b: Bill) => K) => {
    const sums = new Map<K, { total: Prisma.Decimal; count: number }>();
    for (const b of list) {
      const sum = sums.get(keyOf(b)) ?? { total: zero, count: 0 };
      sums.set(keyOf(b), { total: sum.total.add(b.total), count: sum.count + b.count });
    }
    return sums;
  };
  const byTotal = (a: { total: Prisma.Decimal }, b: { total: Prisma.Decimal }) => b.total.comparedTo(a.total);
  const months = add(all, (b) => b.month);
  const accounts = [...add(inPeriod, (b) => JSON.stringify([b.provider, b.account]))]
    .map(([key, sum]) => ({ key: JSON.parse(key) as [string | null, string | null], ...sum }))
    .filter((a) => a.key[1] !== null)
    .map(({ key: [provider, account], ...sum }) => ({ provider, account, ...sum }))
    .sort(byTotal);
  return {
    total: inPeriod.reduce((sum, b) => sum.add(b.total), zero),
    count: inPeriod.reduce((sum, b) => sum + b.count, 0),
    providers: [...add(inPeriod, (b) => b.provider)].map(([name, sum]) => ({ name, ...sum })).sort(byTotal),
    months: [...months]
      .filter(([month]) => month >= first)
      .map(([month, { total, count }]) => {
        const before = months.get(monthBefore(month))?.total;
        return { month, total, count, change: before?.gt(0) ? total.sub(before).div(before).toNumber() : null };
      }),
    accounts: accounts.slice(0, MAX_ACCOUNTS),
    otherAccounts: Math.max(0, accounts.length - MAX_ACCOUNTS),
  };
}

/**
 * What the company pays for again and again: one line for each merchant, plan and department, with the last
 * thing people said about each. A monthly claim often leaves out what an earlier one already said. Those that
 * have probably stopped are left out, and so is what was bought once.
 */
async function subscriptionsOf(tx: Tx, tenantId: string, today: string): Promise<Subscription[]> {
  const last = (key: string) => Prisma.sql`(array_agg(${answer(key)} ORDER BY e."expenseDate" DESC, e."createdAt" DESC) FILTER (WHERE ${answer(key)} IS NOT NULL))[1]`;
  const latest = (column: Prisma.Sql) => Prisma.sql`(array_agg(${column} ORDER BY e."expenseDate" DESC, e."createdAt" DESC))[1]`;
  const rows = await tx.$queryRaw<SubscriptionRow[]>`
    SELECT s."id"::text AS "id", s."merchant", s."plan", d."name" AS "department", s."seats", s."cycle", s."owner", s."renewal", s."lastDate", s."amount"
    FROM (
      SELECT ${latest(Prisma.sql`e."id"`)} AS "id", ${latest(Prisma.sql`btrim(e."merchant")`)} AS "merchant", ${last('plan')} AS "plan", e."departmentId",
             ${last('seats')} AS "seats", ${last('billingCycle')} AS "cycle", ${last('owner')} AS "owner", ${last('renewalDate')} AS "renewal",
             to_char(MAX(e."expenseDate"), 'YYYY-MM-DD') AS "lastDate", ${latest(Prisma.sql`e."amount"`)} AS "amount"
      FROM "Expense" e WHERE ${approvedIn(tenantId, SUBSCRIPTIONS)}
      GROUP BY ${MERCHANT_KEY}, lower(coalesce(${answer('plan')}, '')), e."departmentId"
    ) s LEFT JOIN "Department" d ON d."id" = s."departmentId"
    WHERE s."cycle" IS NOT NULL OR s."renewal" IS NOT NULL`;
  return rows
    .map((s): Subscription => {
      const cycle = CYCLES[s.cycle?.toLowerCase() ?? ''];
      // Paid again after that date, without saying when it renews next.
      const renewal = s.renewal && s.renewal > s.lastDate ? s.renewal : null;
      return { ...s, renewal, yearly: cycle ? s.amount.mul(cycle.times) : null };
    })
    .filter((s) => {
      const cycle = s.cycle?.toLowerCase() ?? '';
      if (cycle === ONE_TIME && !s.renewal) return false;
      if (s.renewal) return s.renewal >= daysFrom(today, -PASSED_DAYS);
      return s.lastDate >= daysFrom(today, -(CYCLES[cycle]?.days ?? OTHER_CYCLE_DAYS));
    })
    .sort((a, b) => (a.renewal ?? '9').localeCompare(b.renewal ?? '9') || a.merchant.localeCompare(b.merchant) || a.id.localeCompare(b.id));
}

/** Claims of the last year that say neither how often they are billed nor when they renew, so nobody can tell. */
async function unknownSubscriptions(tx: Tx, tenantId: string, today: string): Promise<number> {
  const [{ count }] = await tx.$queryRaw<{ count: number }[]>`
    SELECT COUNT(*)::int AS "count" FROM "Expense" e
    WHERE ${approvedIn(tenantId, SUBSCRIPTIONS)} AND e."expenseDate" > ${daysFrom(today, -365)}::date AND ${answer('billingCycle')} IS NULL AND ${answer('renewalDate')} IS NULL`;
  return count;
}

async function hardwareSummary(tx: Tx, tenantId: string, q: RangeQuery) {
  const kinds = await tx.$queryRaw<{ name: string | null; total: Prisma.Decimal; count: number; untracked: number }[]>`
    SELECT sc."name", SUM(e."amount") AS "total", COUNT(*)::int AS "count",
           (COUNT(*) FILTER (WHERE ${answer('assetTag')} IS NULL AND ${answer('serialNumber')} IS NULL))::int AS "untracked"
    FROM "Expense" e LEFT JOIN "ExpenseSubcategory" sc ON sc."id" = e."subcategoryId"
    WHERE ${approvedIn(tenantId, HARDWARE)} AND ${spentIn(q)}
    GROUP BY sc."id", sc."name" ORDER BY 2 DESC, 1`;
  return {
    total: kinds.reduce((sum, k) => sum.add(k.total), zero),
    count: kinds.reduce((sum, k) => sum + k.count, 0),
    /** Without an asset tag or a serial number. */
    untracked: kinds.reduce((sum, k) => sum + k.untracked, 0),
    kinds: kinds.map(({ name, total, count }) => ({ name, total, count })),
  };
}

function hardwareOf(tx: Tx, tenantId: string, q: RangeQuery, limit: number, offset: number): Promise<HardwareRow[]> {
  return tx.$queryRaw<HardwareRow[]>`
    SELECT e."id"::text AS "id", to_char(e."expenseDate", 'YYYY-MM-DD') AS "date", e."merchant", sc."name" AS "kind", ${answer('assetTag')} AS "assetTag", ${answer('serialNumber')} AS "serialNumber",
           ${answer('assignedTo')} AS "assignedTo", ${answer('warrantyEnd')} AS "warrantyEnd", u."name" AS "employee", d."name" AS "department", p."code" AS "project", e."amount"
    FROM "Expense" e
    JOIN "User" u ON u."id" = e."userId"
    LEFT JOIN "ExpenseSubcategory" sc ON sc."id" = e."subcategoryId"
    LEFT JOIN "Department" d ON d."id" = e."departmentId"
    LEFT JOIN "Project" p ON p."id" = e."projectId"
    WHERE ${approvedIn(tenantId, HARDWARE)} AND ${spentIn(q)}
    ORDER BY e."expenseDate" DESC, e."id" LIMIT ${limit} OFFSET ${offset}`;
}

const text = (heading: string, width: number): Column => ({ heading, kind: 'text', width });
const date = (heading: string): Column => ({ heading, kind: 'date', width: 14 });
const money = (heading: string): Column => ({ heading, kind: 'money', width: 18 });
