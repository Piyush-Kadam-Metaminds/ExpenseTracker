import { BudgetPeriod, ExpenseStatus, Prisma } from '@prisma/client';
import { fromDateString, toDateString } from '../common/dates';

type Tx = Prisma.TransactionClient;

export const BUDGET_INCLUDE = {
  department: { select: { id: true, name: true, head: { select: { id: true, status: true } } } },
  project: { select: { id: true, code: true, name: true, manager: { select: { id: true, status: true } } } },
  category: { select: { id: true, name: true } },
  owner: { select: { id: true, name: true, status: true } },
} satisfies Prisma.BudgetInclude;
export type BudgetRow = Prisma.BudgetGetPayload<{ include: typeof BUDGET_INCLUDE }>;

/** Budgets this person answers for, whatever their role. */
export const answersFor = (userId: string): Prisma.BudgetWhereInput[] => [
  { ownerId: userId },
  { department: { headId: userId } },
  { project: { managerId: userId } },
];

export interface Usage {
  /** Submitted, not yet decided. Shown for information; it does not use up the budget. */
  awaiting: Prisma.Decimal;
  /** Approved or scheduled, not yet paid. */
  committed: Prisma.Decimal;
  /** Paid. */
  spent: Prisma.Decimal;
}

export interface ClaimForBudget {
  tenantId: string;
  expenseDate: Date;
  amount: Prisma.Decimal;
  departmentId: string | null;
  projectId: string | null;
  categoryId: string;
}

/** Every budget this claim counts towards, by its date, department, project and category. */
export function budgetsFor(tx: Tx, claim: ClaimForBudget): Promise<BudgetRow[]> {
  // "departmentId = null" matches budgets for any department, which is what a claim without one should match.
  return tx.budget.findMany({
    where: {
      tenantId: claim.tenantId,
      startDate: { lte: claim.expenseDate },
      endDate: { gte: claim.expenseDate },
      AND: [
        { OR: [{ departmentId: null }, { departmentId: claim.departmentId }] },
        { OR: [{ projectId: null }, { projectId: claim.projectId }] },
        { OR: [{ categoryId: null }, { categoryId: claim.categoryId }] },
      ],
    },
    include: BUDGET_INCLUDE,
    orderBy: { createdAt: 'asc' },
  });
}

/**
 * What each budget has used, added up from the claims themselves so it is never out of date.
 * Needs an interactive transaction: raw queries only see the tenant inside one.
 */
export async function usageOf(tx: Tx, tenantId: string, budgetIds: string[]): Promise<Map<string, Usage>> {
  const zero = new Prisma.Decimal(0);
  const usage = new Map<string, Usage>(budgetIds.map((id) => [id, { awaiting: zero, committed: zero, spent: zero }]));
  if (budgetIds.length === 0) return usage;
  const rows = await tx.$queryRaw<{ id: string; status: ExpenseStatus; total: Prisma.Decimal }[]>`
    SELECT b."id", e."status"::text AS "status", SUM(e."amount") AS "total"
    FROM "Budget" b
    JOIN "Expense" e
      ON e."tenantId" = b."tenantId"
     AND e."expenseDate" BETWEEN b."startDate" AND b."endDate"
     AND (b."departmentId" IS NULL OR b."departmentId" = e."departmentId")
     AND (b."projectId" IS NULL OR b."projectId" = e."projectId")
     AND (b."categoryId" IS NULL OR b."categoryId" = e."categoryId")
    WHERE b."tenantId" = ${tenantId}::uuid
      AND b."id" = ANY(${budgetIds}::uuid[])
      AND e."status" IN ('SUBMITTED', 'APPROVED', 'SCHEDULED', 'PAID')
    GROUP BY b."id", e."status"`;
  for (const row of rows) {
    const u = usage.get(row.id)!;
    if (row.status === ExpenseStatus.SUBMITTED) u.awaiting = u.awaiting.add(row.total);
    else if (row.status === ExpenseStatus.PAID) u.spent = u.spent.add(row.total);
    else u.committed = u.committed.add(row.total);
  }
  return usage;
}

/** The budgets that approving this claim would take past their allocation. */
export async function budgetsOver(tx: Tx, claim: ClaimForBudget): Promise<BudgetRow[]> {
  const budgets = await budgetsFor(tx, claim);
  const usage = await usageOf(tx, claim.tenantId, budgets.map((b) => b.id));
  return budgets.filter((b) => used(usage.get(b.id)!).add(claim.amount).gt(b.allocated));
}

export const used = (u: Usage) => u.committed.add(u.spent);

/** The highest alert threshold this usage has reached, or 0. */
export function levelReached(thresholds: number[], allocated: Prisma.Decimal, u: Usage): number {
  return Math.max(0, ...thresholds.filter((t) => used(u).mul(100).gte(allocated.mul(t))));
}

/** First and last day of the month, or of the fiscal quarter or year, that contains a date. */
export function periodBounds(period: BudgetPeriod, date: string, fiscalYearStartMonth: number): { startDate: Date; endDate: Date } {
  const day = fromDateString(date);
  const months = period === BudgetPeriod.MONTH ? 1 : period === BudgetPeriod.QUARTER ? 3 : 12;
  const intoFiscalYear = (day.getUTCMonth() + 1 - fiscalYearStartMonth + 12) % 12;
  const first = day.getUTCMonth() - (intoFiscalYear % months);
  return {
    startDate: new Date(Date.UTC(day.getUTCFullYear(), first, 1)),
    endDate: new Date(Date.UTC(day.getUTCFullYear(), first + months, 0)),
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** For example "Engineering · Software, Oct–Dec 2026". */
export function budgetName(b: Pick<BudgetRow, 'startDate' | 'endDate' | 'department' | 'project' | 'category'>): string {
  const scope = [b.department?.name, b.project?.code, b.category?.name].filter(Boolean).join(' · ') || 'Whole company';
  const [from, to] = [b.startDate, b.endDate].map((d) => ({ month: MONTHS[d.getUTCMonth()], year: d.getUTCFullYear() }));
  const end = `${to.month} ${to.year}`;
  const when =
    toDateString(b.startDate).slice(0, 7) === toDateString(b.endDate).slice(0, 7)
      ? end
      : from.year === to.year
        ? `${from.month}–${end}`
        : `${from.month} ${from.year} – ${end}`;
  return `${scope}, ${when}`;
}

export const budgetNames = (budgets: BudgetRow[]) => budgets.map((b) => `"${budgetName(b)}"`).join(' and ');
