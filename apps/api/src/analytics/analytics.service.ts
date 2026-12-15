import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BudgetsService } from '../budgets/budgets.service';
import { AuthUser } from '../common/auth-user';
import { fromDateString, toDateString } from '../common/dates';
import { Details, detailsText, fieldsOf } from '../org/category-fields';
import { PrismaService } from '../prisma/prisma.service';
import { ClaimsQuery, NONE, RegisterQuery, SliceQuery } from './analytics.dto';
import { assertRange, awaitingIn, CLIENT_KEY, daysIn, MERCHANT_KEY, Range, rangeBefore, reimbursedIn, scopeOf, spentIn, sqlDate, whereFor, zoneForSql } from './slice';

type Tx = Prisma.TransactionClient;

/** Each breakdown lists this many, then the rest as one line. */
const TOP = 10;
const TOP_VENDORS = 5;
/** Up to this many days are charted one by one; longer ranges by month. */
const MAX_DAILY = 45;
/** Categories with their own "who do we pay" view, by the codes every company starts with. */
const IT_CATEGORIES = ['CLOUD', 'SOFTWARE', 'HARDWARE'];
/** A question that runs longer than this is stopped in the database, not only given up on. */
const MAX_SECONDS = 20;

const FROM = Prisma.sql`FROM "Expense" e LEFT JOIN "Project" p ON p."id" = e."projectId"`;

/** How many lines each breakdown lists before the rest. */
export interface Top {
  each: number;
  /** For each IT category. At most `each`. */
  vendors: number;
}

interface Line {
  /** What to filter by to see only these claims. */
  key: string;
  name: string;
  total: Prisma.Decimal;
  count: number;
}

export interface Breakdown {
  total: Prisma.Decimal;
  top: Line[];
  /** Everything below the top ones. */
  rest: { groups: number; total: Prisma.Decimal; count: number } | null;
}

interface Beside {
  previousTotal: Prisma.Decimal | null;
  previousCount: number;
  awaitingTotal: Prisma.Decimal | null;
  awaitingCount: number;
  approvalHours: number | null;
  approvals: number;
  paymentHours: number | null;
  payments: number;
  outsideRules: number;
}

/** A claim of a register, as text. Dates are YYYY-MM-DD in the company's time zone. */
export type RegisterRow = Record<
  | 'date' | 'employee' | 'employeeCode' | 'department' | 'costCenter' | 'category' | 'subcategory' | 'glCode' | 'details' | 'rules' | 'noReceipt' | 'projectCode' | 'project' | 'client' | 'billable' | 'merchant' | 'description'
  | 'amount' | 'currency' | 'billedAmount' | 'billedCurrency' | 'dayRate' | 'paidWith' | 'status' | 'submitted' | 'approved' | 'paid' | 'reference' | 'id',
  string | null
>;

type Dimension = 'category' | 'department' | 'project' | 'employee' | 'merchant' | 'client';
interface GroupRow {
  dim: Dimension | 'time' | 'vendor';
  key: string | null;
  label: string | null;
  itCategory: string | null;
  total: Prisma.Decimal | null;
  count: number;
  groups: number;
  dimTotal: Prisma.Decimal | null;
  dimCount: number;
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly budgets: BudgetsService,
  ) {}

  async spend(actor: AuthUser, q: SliceQuery) {
    assertRange(q);
    return this.snapshot((tx) => this.spendIn(tx, actor, q, { each: TOP, vendors: TOP_VENDORS }));
  }

  /** Everything a summary file holds, from the same moment. */
  async summary(actor: AuthUser, q: SliceQuery, top: Top & { budgets: number }) {
    assertRange(q);
    return this.snapshot(async (tx) => ({
      spend: await this.spendIn(tx, actor, q, top),
      budgets: await this.budgets.overlapping(tx, actor, q, top.budgets),
      ...(await this.described(tx, actor, q)),
    }));
  }

  private async spendIn(tx: Tx, actor: AuthUser, q: SliceQuery, top: Top) {
    const scope = await scopeOf(tx, actor);
    const where = whereFor(actor, scope, q);
    const daily = daysIn(q) <= MAX_DAILY;
    const itCategories = await tx.expenseCategory.findMany({ where: { tenantId: actor.tenantId, code: { in: IT_CATEGORIES } }, select: { id: true, code: true, name: true } });
    const rows = await this.grouped(tx, where, daily, itCategories.map((c) => c.id), top.each);
    const of = (dim: GroupRow['dim']) => rows.filter((r) => r.dim === dim);
    const { baseCurrency } = await tx.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { baseCurrency: true } });

    const before = rangeBefore(q);
    const beside = await this.beside(tx, whereFor(actor, scope, q, Prisma.sql`(${spentIn({ from: before.from, to: q.to })} OR ${awaitingIn(q)})`), q);
    const categories = breakdown(of('category'), top.each);

    return {
      scope: scope.kind,
      currency: baseCurrency,
      total: categories.total,
      count: of('category')[0]?.dimCount ?? 0,
      previous: { ...before, ...beside.previous },
      awaiting: beside.awaiting,
      times: beside.times,
      /** Claims of the total that broke a spending rule when they were submitted. */
      outsideRules: beside.outsideRules,
      overTime: { unit: daily ? 'day' : 'month', points: fill(q, daily, of('time')) },
      by: await this.named(tx, actor.tenantId, {
        category: categories,
        department: breakdown(of('department'), top.each),
        project: breakdown(of('project'), top.each),
        employee: breakdown(of('employee'), top.each),
        merchant: breakdown(of('merchant'), top.each),
        client: breakdown(of('client'), top.each),
      }),
      it: IT_CATEGORIES.flatMap((code) => {
        const category = itCategories.find((c) => c.code === code);
        const vendors = of('vendor').filter((r) => r.itCategory === category?.id);
        return category && vendors.length > 0 ? [{ ...category, vendors: breakdown(vendors, top.vendors) }] : [];
      }),
    };
  }

  /** Budgets the reader may see that overlap the range, fullest first. Their figures cover each budget's whole period. */
  async budgetsFor(actor: AuthUser, q: SliceQuery) {
    assertRange(q);
    return this.snapshot((tx) => this.budgets.overlapping(tx, actor, q));
  }

  /** The claims behind the figures, newest first. */
  async claims(actor: AuthUser, q: ClaimsQuery) {
    assertRange(q);
    return this.snapshot(async (tx) => {
      const scope = await scopeOf(tx, actor);
      const where = whereFor(actor, scope, q);
      // The same people as ExpensesService.canView lets open a decided claim.
      const canOpen =
        scope.kind === 'org'
          ? Prisma.sql`TRUE`
          : Prisma.sql`(e."userId" = ${actor.id}::uuid OR e."approverId" = ${actor.id}::uuid
              OR EXISTS (SELECT 1 FROM "ExpenseEvent" ev WHERE ev."expenseId" = e."id" AND ev."tenantId" = e."tenantId" AND ev."actorId" = ${actor.id}::uuid)) IS TRUE`;
      const items = await tx.$queryRaw<Record<string, unknown>[]>`
        SELECT e."id", to_char(e."expenseDate", 'YYYY-MM-DD') AS "expenseDate", e."merchant", e."amount", e."currency", e."status",
               u."name" AS "employee", c."name" AS "category", d."name" AS "department", p."code" AS "project", ${canOpen} AS "canOpen"
        ${FROM}
        JOIN "User" u ON u."id" = e."userId"
        JOIN "ExpenseCategory" c ON c."id" = e."categoryId"
        LEFT JOIN "Department" d ON d."id" = e."departmentId"
        WHERE ${where}
        ORDER BY e."expenseDate" DESC, e."id"
        LIMIT ${q.limit ?? 50} OFFSET ${q.offset ?? 0}`;
      const [{ total }] = await tx.$queryRaw<{ total: number }[]>`SELECT COUNT(*)::int AS "total" ${FROM} WHERE ${where}`;
      return { items, total };
    });
  }

  /** The claims of the expense or reimbursement register for the same slice, at most `max` of them. */
  async register(actor: AuthUser, q: RegisterQuery, max: number) {
    assertRange(q);
    return this.snapshot(async (tx) => {
      const scope = await scopeOf(tx, actor);
      const { timezone } = await tx.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { timezone: true } });
      const reimbursed = q.report === 'reimbursements';
      const localDay = (column: string) => Prisma.sql`to_char(e.${Prisma.raw(`"${column}"`)} AT TIME ZONE 'UTC' AT TIME ZONE ${zoneForSql(timezone)}, 'YYYY-MM-DD')`;
      // Under row-level security Postgres hides some statistics from the planner, which then expects one
      // claim, gets thousands and reads the whole list of people again for each. Hashing each small
      // table once is right for any number of claims.
      await tx.$executeRaw`SELECT set_config('enable_nestloop', 'off', true)`;
      // Answers can be personal, so only finance, admins and auditors get them. A category's questions are
      // read once: with every claim, long lists of choices would fill the memory.
      const asked = scope.kind === 'org' ? await tx.expenseCategory.findMany({ where: { tenantId: actor.tenantId }, select: { id: true, fields: true } }) : [];
      const fieldsIn = new Map(asked.map((c) => [c.id, fieldsOf(c)]));
      const found = await tx.$queryRaw<(Omit<RegisterRow, 'details'> & { categoryId: string; answers: Details | null })[]>`
        SELECT to_char(e."expenseDate", 'YYYY-MM-DD') AS "date", u."name" AS "employee", u."employeeCode" AS "employeeCode",
               d."name" AS "department", coalesce(ucc."code", dcc."code") AS "costCenter", c."name" AS "category", sc."name" AS "subcategory", coalesce(sc."glCode", c."glCode") AS "glCode",
               e."categoryId"::text AS "categoryId", CASE WHEN ${scope.kind === 'org'}::boolean THEN e."details" END AS "answers",
               CASE WHEN ${scope.kind === 'org'}::boolean THEN (SELECT string_agg(f ->> 'message', ' ') FROM jsonb_array_elements(e."policyFlags") f) END AS "rules",
               CASE WHEN ${scope.kind === 'org'}::boolean THEN e."missingReceiptReason" END AS "noReceipt", p."code" AS "projectCode", p."name" AS "project",
               CASE WHEN e."billable" THEN p."client" END AS "client", CASE WHEN e."billable" THEN 'Yes' ELSE 'No' END AS "billable",
               e."merchant", e."description", e."amount"::text AS "amount", e."currency", trim_scale(e."billedAmount")::text AS "billedAmount", e."billedCurrency", trim_scale(e."dayRate")::text AS "dayRate", e."paymentMode"::text AS "paidWith", e."status"::text AS "status",
               ${localDay('submittedAt')} AS "submitted", ${localDay('decidedAt')} AS "approved", ${localDay('paidAt')} AS "paid",
               e."paymentReference" AS "reference", e."id"::text AS "id"
        ${FROM}
        JOIN "User" u ON u."id" = e."userId"
        JOIN "ExpenseCategory" c ON c."id" = e."categoryId"
        LEFT JOIN "ExpenseSubcategory" sc ON sc."id" = e."subcategoryId"
        LEFT JOIN "Department" d ON d."id" = e."departmentId"
        LEFT JOIN "CostCenter" ucc ON ucc."id" = u."costCenterId"
        LEFT JOIN "CostCenter" dcc ON dcc."id" = d."costCenterId"
        WHERE ${whereFor(actor, scope, q, reimbursed ? reimbursedIn(q, timezone) : undefined)}
        ORDER BY ${reimbursed ? Prisma.sql`e."paidAt"` : Prisma.sql`e."expenseDate"`}, e."id"
        LIMIT ${max + 1}`;
      const rows = found.map(({ categoryId, answers, ...row }): RegisterRow => ({ ...row, details: (answers && detailsText(fieldsIn.get(categoryId) ?? [], answers)) || null }));
      return { rows, scope: scope.kind, ...(await this.described(tx, actor, q, rows[0]?.employee)) };
    });
  }

  /** The company, and the names of what the reader filtered by. */
  private async described(tx: Tx, actor: AuthUser, q: SliceQuery, person?: string | null) {
    const { tenantId } = actor;
    const company = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true, baseCurrency: true, timezone: true } });
    const named = { where: { tenantId }, select: { name: true } };
    const filters: [string, string][] = [];
    if (q.categoryId) filters.push(['Category', (await tx.expenseCategory.findFirst({ ...named, where: { tenantId, id: q.categoryId } }))?.name ?? 'Unknown']);
    if (q.departmentId) filters.push(['Department', q.departmentId === NONE ? 'No department' : ((await tx.department.findFirst({ ...named, where: { tenantId, id: q.departmentId } }))?.name ?? 'Unknown')]);
    if (q.projectId) {
      const project = q.projectId === NONE ? null : await tx.project.findFirst({ where: { tenantId, id: q.projectId }, select: { code: true, name: true } });
      filters.push(['Project', project ? `${project.code} ${project.name}` : q.projectId === NONE ? 'No project' : 'Unknown']);
    }
    // Named only from claims the reader may see.
    if (q.userId) filters.push(['Employee', person ?? 'One person']);
    if (q.merchant !== undefined) filters.push(['Merchant', q.merchant]);
    if (q.client) filters.push(['Client', q.client === NONE ? 'No client named' : q.client.slice(1)]);
    return { company, filters };
  }

  /** Reads everything from the same moment, with limits on time and memory. */
  async snapshot<R>(fn: (tx: Tx) => Promise<R>): Promise<R> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // Planned for the actual dates and people each time: Postgres would otherwise settle on one
          // plan for all, which takes minutes for a large team. The memory keeps grouping off the disk.
          await tx.$executeRaw`SELECT set_config('plan_cache_mode', 'force_custom_plan', true), set_config('work_mem', '32MB', true),
            set_config('statement_timeout', ${`${MAX_SECONDS}s`}, true)`;
          return fn(tx);
        },
        // All the figures of one answer come from the same moment.
        { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: (MAX_SECONDS + 10) * 1000 },
      );
    } catch (e) {
      const known = e instanceof Prisma.PrismaClientKnownRequestError;
      if (known && e.code === 'P2028' && /unable to start/i.test(e.message)) throw new ServiceUnavailableException('The app is busy right now. Try again in a moment.');
      const stopped = known && (e.code === 'P2028' || (e.code === 'P2010' && e.meta?.code === '57014'));
      if (stopped) throw new ServiceUnavailableException('That took too long. Choose a shorter period or add a filter.');
      throw e;
    }
  }

  /**
   * Every breakdown from one pass over the claims. The first step groups by the stored values only,
   * so the slower text work (merchant spelling, client names) runs on the few groups that are left.
   */
  private grouped(tx: Tx, where: Prisma.Sql, daily: boolean, itCategoryIds: string[], top: number) {
    return tx.$queryRaw<GroupRow[]>`
      WITH base AS MATERIALIZED (
        SELECT CASE
                 WHEN GROUPING(e."expenseDate") = 0 THEN 'time'
                 WHEN GROUPING(e."merchant") = 0 THEN 'merchant'
                 WHEN GROUPING(e."categoryId") = 0 THEN 'category'
                 WHEN GROUPING(e."departmentId") = 0 THEN 'department'
                 WHEN GROUPING(e."projectId") = 0 THEN 'project'
                 ELSE 'employee'
               END AS "dim",
               e."expenseDate", e."categoryId", e."departmentId", e."projectId", e."billable", e."userId", e."merchant",
               SUM(e."amount") AS "total", COUNT(*) AS "count"
        ${FROM}
        WHERE ${where}
        GROUP BY GROUPING SETS ((e."expenseDate"), (e."categoryId"), (e."departmentId"), (e."projectId", e."billable"), (e."userId"), (e."merchant", e."categoryId"))
      ), keyed AS (
        SELECT "dim", "total", "count", NULL AS "label", NULL::uuid AS "itCategory",
               CASE "dim"
                 WHEN 'time' THEN ${daily ? Prisma.sql`"expenseDate"` : Prisma.sql`date_trunc('month', "expenseDate"::timestamp)::date`}::text
                 WHEN 'category' THEN "categoryId"::text
                 WHEN 'department' THEN "departmentId"::text
                 WHEN 'project' THEN "projectId"::text
                 ELSE "userId"::text
               END AS "key"
        FROM base WHERE "dim" <> 'merchant'
        UNION ALL
        SELECT 'merchant', e."total", e."count", btrim(e."merchant"), NULL, ${MERCHANT_KEY} FROM base e WHERE e."dim" = 'merchant'
        UNION ALL
        SELECT 'vendor', e."total", e."count", btrim(e."merchant"), e."categoryId", ${MERCHANT_KEY}
        FROM base e WHERE e."dim" = 'merchant' AND e."categoryId" = ANY(${itCategoryIds}::uuid[])
        UNION ALL
        SELECT 'client', e."total", e."count", NULL, NULL, ${CLIENT_KEY}
        FROM base e LEFT JOIN "Project" p ON p."id" = e."projectId" WHERE e."dim" = 'project' AND e."billable"
      ), grouped AS (
        SELECT "dim", "key", "itCategory", MIN("label") AS "label", SUM("total") AS "total", SUM("count")::int AS "count"
        FROM keyed GROUP BY "dim", "key", "itCategory"
      ), ranked AS (
        SELECT *, ROW_NUMBER() OVER w AS "rank",
               (COUNT(*) OVER d)::int AS "groups", SUM("total") OVER d AS "dimTotal", (SUM("count") OVER d)::int AS "dimCount"
        FROM grouped
        WINDOW d AS (PARTITION BY "dim", "itCategory"), w AS (PARTITION BY "dim", "itCategory" ORDER BY "total" DESC, "key")
      )
      SELECT "dim", "key", "label", "itCategory", "total", "count", "groups", "dimTotal", "dimCount"
      FROM ranked WHERE "dim" = 'time' OR "rank" <= ${top}
      ORDER BY "dim", "itCategory", "rank"`;
  }

  /**
   * The figures beside the total, also in one pass: spend in the days just before, what is waiting,
   * and typical waiting times as medians, so one forgotten claim does not distort them.
   */
  private async beside(tx: Tx, where: Prisma.Sql, range: Range) {
    const [row] = await tx.$queryRaw<Beside[]>`
      WITH t AS MATERIALIZED (
        SELECT e."amount", e."policyFlags" <> '[]'::jsonb AS "broken",
               CASE WHEN e."status" = 'SUBMITTED' THEN 'awaiting' WHEN e."expenseDate" < ${sqlDate(range.from)} THEN 'previous' ELSE 'current' END AS "part",
               CASE WHEN e."decidedAt" >= e."submittedAt" THEN date_part('epoch', e."decidedAt" - e."submittedAt") / 3600 END AS "approval",
               -- The company pays its corporate cards itself, so nobody waits for that money.
               CASE WHEN e."paidAt" >= e."decidedAt" AND e."paymentMode" <> 'CORPORATE_CARD'
                    THEN date_part('epoch', e."paidAt" - e."decidedAt") / 3600 END AS "payment"
        ${FROM} WHERE ${where}
      )
      SELECT SUM("amount") FILTER (WHERE "part" = 'previous') AS "previousTotal", (COUNT(*) FILTER (WHERE "part" = 'previous'))::int AS "previousCount",
             SUM("amount") FILTER (WHERE "part" = 'awaiting') AS "awaitingTotal", (COUNT(*) FILTER (WHERE "part" = 'awaiting'))::int AS "awaitingCount",
             percentile_cont(0.5) WITHIN GROUP (ORDER BY "approval") FILTER (WHERE "part" = 'current') AS "approvalHours",
             (COUNT("approval") FILTER (WHERE "part" = 'current'))::int AS "approvals",
             percentile_cont(0.5) WITHIN GROUP (ORDER BY "payment") FILTER (WHERE "part" = 'current') AS "paymentHours",
             (COUNT("payment") FILTER (WHERE "part" = 'current'))::int AS "payments",
             (COUNT(*) FILTER (WHERE "part" = 'current' AND "broken"))::int AS "outsideRules"
      FROM t`;
    const zero = new Prisma.Decimal(0);
    const { previousTotal, previousCount, awaitingTotal, awaitingCount, outsideRules, ...times } = row;
    return { previous: { total: previousTotal ?? zero, count: previousCount }, awaiting: { total: awaitingTotal ?? zero, count: awaitingCount }, times, outsideRules };
  }

  private async named(tx: Tx, tenantId: string, by: Record<Dimension, Breakdown>) {
    const ids = (d: Breakdown) => d.top.map((l) => l.key).filter((k) => k !== NONE);
    const within = (d: Breakdown) => ({ where: { tenantId, id: { in: ids(d) } }, select: { id: true, name: true } });
    const names = new Map<string, string>();
    for (const r of await tx.expenseCategory.findMany(within(by.category))) names.set(r.id, r.name);
    for (const r of await tx.department.findMany(within(by.department))) names.set(r.id, r.name);
    for (const r of await tx.user.findMany(within(by.employee))) names.set(r.id, r.name);
    for (const r of await tx.project.findMany({ where: within(by.project).where, select: { id: true, code: true, name: true } })) names.set(r.id, `${r.code} ${r.name}`);
    for (const d of ['category', 'department', 'project', 'employee'] as const) for (const l of by[d].top) l.name = names.get(l.key) ?? (d === 'project' ? 'No project' : 'No department');
    for (const l of by.client.top) l.name = l.key === NONE ? 'No client named' : l.key.slice(1);
    return by;
  }
}

function breakdown(rows: GroupRow[], top: number): Breakdown {
  const zero = new Prisma.Decimal(0);
  const lines = rows.slice(0, top).map((r) => ({ key: r.key ?? NONE, name: r.label ?? '', total: r.total ?? zero, count: r.count }));
  if (rows.length === 0) return { total: zero, top: [], rest: null };
  const { groups, dimTotal, dimCount } = rows[0];
  const total = dimTotal ?? zero;
  const rest =
    groups > lines.length
      ? { groups: groups - lines.length, total: lines.reduce((left, l) => left.sub(l.total), total), count: lines.reduce((left, l) => left - l.count, dimCount) }
      : null;
  return { total, top: lines, rest };
}

/** One point for every day or month of the range, so gaps show as zero. Each says which dates it covers. */
function fill(range: Range, daily: boolean, rows: GroupRow[]) {
  const found = new Map(rows.map((r) => [r.key, r]));
  const points: { from: string; to: string; total: Prisma.Decimal; count: number }[] = [];
  const first = fromDateString(daily ? range.from : `${range.from.slice(0, 7)}-01`);
  for (let d = first; toDateString(d) <= range.to; ) {
    const next = daily ? new Date(d.getTime() + 24 * 60 * 60 * 1000) : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    const start = toDateString(d);
    const end = toDateString(new Date(next.getTime() - 1));
    const row = found.get(start);
    points.push({
      from: start < range.from ? range.from : start,
      to: end > range.to ? range.to : end,
      total: row?.total ?? new Prisma.Decimal(0),
      count: row?.count ?? 0,
    });
    d = next;
  }
  return points;
}
