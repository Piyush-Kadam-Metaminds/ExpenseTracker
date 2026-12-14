import { BadRequestException } from '@nestjs/common';
import { ExpenseStatus, PaymentMode, Prisma, Role } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { fromDateString, isRealDate, toDateString } from '../common/dates';
import { NONE, SliceQuery } from './analytics.dto';

type Tx = Prisma.TransactionClient;

/** Spend is what was approved, whether or not it has been paid yet. The same rule as budgets. */
export const SPENT: ExpenseStatus[] = [ExpenseStatus.APPROVED, ExpenseStatus.SCHEDULED, ExpenseStatus.PAID];
export const ORG_WIDE: Role[] = [Role.FINANCE, Role.ADMIN, Role.AUDITOR];
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 5 * 366;
const FIRST_DAY = '2000-01-01';
const LAST_DAY = '2099-12-31';

/** Whose claims the reader may see figures for. */
export interface Scope {
  kind: 'org' | 'team' | 'own';
  /** SQL over the claim table, always called `e`. */
  where: Prisma.Sql;
}

/**
 * Finance, admins and auditors see the whole company. Everyone else sees their own claims, those of
 * everyone below them in the reporting line, and those of departments they head and projects they manage.
 */
export async function scopeOf(tx: Tx, actor: AuthUser): Promise<Scope> {
  if (actor.roles.some((r) => ORG_WIDE.includes(r))) return { kind: 'org', where: Prisma.sql`TRUE` };
  const { tenantId, id } = actor;
  // UNION drops repeats, so a loop in the reporting line ends.
  const team = await tx.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE team AS (
      SELECT u."id" FROM "User" u WHERE u."tenantId" = ${tenantId}::uuid AND u."managerId" = ${id}::uuid
      UNION
      SELECT u."id" FROM "User" u JOIN team t ON u."managerId" = t."id" WHERE u."tenantId" = ${tenantId}::uuid
    )
    SELECT "id" FROM team`;
  const departments = await tx.department.findMany({ where: { tenantId, headId: id }, select: { id: true } });
  const projects = await tx.project.findMany({ where: { tenantId, managerId: id }, select: { id: true } });
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  return {
    kind: team.length + departments.length + projects.length > 0 ? 'team' : 'own',
    where: Prisma.sql`(
      e."userId" = ANY(${[id, ...ids(team)]}::uuid[])
      OR e."departmentId" = ANY(${ids(departments)}::uuid[])
      OR e."projectId" = ANY(${ids(projects)}::uuid[])
    )`,
  };
}

export interface Range {
  from: string;
  to: string;
}

export function assertRange({ from, to }: Range): void {
  if (!isRealDate(from) || !isRealDate(to)) throw new BadRequestException('from and to must be real dates');
  // Beyond year 9999 dates are written with a sign, which would break every comparison of them as text.
  if (from < FIRST_DAY || to > LAST_DAY) throw new BadRequestException('Choose dates between 2000 and 2099');
  if (from > to) throw new BadRequestException('from must be on or before to');
  if (daysIn({ from, to }) > MAX_DAYS) throw new BadRequestException('Choose at most five years');
}

export const daysIn = ({ from, to }: Range) => Math.round((fromDateString(to).getTime() - fromDateString(from).getTime()) / DAY_MS) + 1;

/** The same number of days just before. */
export function rangeBefore(range: Range): Range {
  const start = fromDateString(range.from).getTime();
  return { from: toDateString(new Date(start - daysIn(range) * DAY_MS)), to: toDateString(new Date(start - DAY_MS)) };
}

/** How merchants are matched: "AWS " and "aws" are one merchant. */
export const MERCHANT_KEY = Prisma.sql`lower(btrim(e."merchant"))`;
/** Null for claims that are not billable. Needs "Project" joined as `p`. */
export const CLIENT_KEY = Prisma.sql`CASE WHEN e."billable" THEN coalesce('=' || nullif(btrim(p."client"), ''), ${NONE}) END`;

/** A date Postgres works out once. Written as text it would be read again for every claim. */
export function sqlDate(date: string): Prisma.Sql {
  const [y, m, d] = date.split('-').map(Number);
  return Prisma.sql`make_date(${y}::int, ${m}::int, ${d}::int)`;
}

export const spentIn = (range: Range) => Prisma.sql`e."expenseDate" BETWEEN ${sqlDate(range.from)} AND ${sqlDate(range.to)} AND e."status" = ANY(${SPENT}::"ExpenseStatus"[])`;
export const awaitingIn = (range: Range) =>
  Prisma.sql`e."expenseDate" BETWEEN ${sqlDate(range.from)} AND ${sqlDate(range.to)} AND e."status" = ${ExpenseStatus.SUBMITTED}::"ExpenseStatus"`;
/** When a day starts in the company's time zone, as the UTC times the database holds. Worked out once, not per claim. */
const midnight = (date: Prisma.Sql, timezone: string) => Prisma.sql`(${date}::timestamp AT TIME ZONE ${zoneForSql(timezone)} AT TIME ZONE 'UTC')`;

/** Postgres reads "+05:30" as west of Greenwich, the opposite of everyone else. Named zones mean the same to both. */
export const zoneForSql = (timezone: string) => timezone.replace(/^[+-]/, (sign) => (sign === '+' ? '-' : '+'));

/** Paid back to people on these days, in the company's time zone. The company pays its corporate cards itself. */
export const reimbursedIn = (range: Range, timezone: string) =>
  Prisma.sql`e."paidAt" >= ${midnight(sqlDate(range.from), timezone)} AND e."paidAt" < ${midnight(Prisma.sql`(${sqlDate(range.to)} + 1)`, timezone)}
    AND e."status" = ${ExpenseStatus.PAID}::"ExpenseStatus" AND e."paymentMode" <> ${PaymentMode.CORPORATE_CARD}::"PaymentMode"`;

/** The one WHERE that every figure and list uses. Needs the claim as `e` and its project as `p`. */
export function whereFor(actor: AuthUser, scope: Scope, q: SliceQuery, when: Prisma.Sql = spentIn(q)): Prisma.Sql {
  const parts = [
    Prisma.sql`e."tenantId" = ${actor.tenantId}::uuid`,
    when,
    scope.where,
  ];
  if (q.categoryId) parts.push(Prisma.sql`e."categoryId" = ${q.categoryId}::uuid`);
  if (q.departmentId) parts.push(q.departmentId === NONE ? Prisma.sql`e."departmentId" IS NULL` : Prisma.sql`e."departmentId" = ${q.departmentId}::uuid`);
  if (q.projectId) parts.push(q.projectId === NONE ? Prisma.sql`e."projectId" IS NULL` : Prisma.sql`e."projectId" = ${q.projectId}::uuid`);
  if (q.userId) parts.push(Prisma.sql`e."userId" = ${q.userId}::uuid`);
  if (q.merchant !== undefined) parts.push(Prisma.sql`${MERCHANT_KEY} = lower(btrim(${q.merchant}))`);
  if (q.client) parts.push(Prisma.sql`${CLIENT_KEY} = ${q.client}`);
  return Prisma.join(parts, ' AND ');
}
