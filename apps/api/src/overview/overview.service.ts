import { Injectable } from '@nestjs/common';
import { ApprovalStepStatus, ExpenseStatus, PaymentBatchStatus, PaymentMode, Prisma } from '@prisma/client';
import { BudgetsService } from '../budgets/budgets.service';
import { AuthUser } from '../common/auth-user';
import { fromDateString, toDateString, todayIn } from '../common/dates';
import { UNPAID } from '../payments/payments.service';
import { breachesOf } from '../policies/policy-check';
import { PrismaService } from '../prisma/prisma.service';

/** Lines shown of each part. The counts are of everything. */
const TOP = 8;
const CLAIM = { id: true, merchant: true, amount: true, status: true, user: { select: { id: true, name: true } } } satisfies Prisma.ExpenseSelect;

/** What waits for someone across the company, for those who see all of it. */
@Injectable()
export class OverviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly budgets: BudgetsService,
  ) {}

  get(actor: AuthUser) {
    const { tenantId } = actor;
    // One moment for all of it, so a claim is not both waiting and approved.
    return this.prisma.$transaction(
      async (tx) => {
        const company = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { baseCurrency: true, timezone: true, approvalSlaHours: true } });
        const today = fromDateString(todayIn(company.timezone));
        return {
          currency: company.baseCurrency,
          approvals: await this.approvals(tx, tenantId, company.approvalSlaHours),
          payouts: await this.payouts(tx, tenantId, today),
          budgets: await this.budgets.needingAttention(tx, tenantId, today, TOP),
          flagged: await this.flagged(tx, tenantId),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20_000 },
    );
  }

  private async approvals(tx: Prisma.TransactionClient, tenantId: string, limitHours: number) {
    const { _count, _sum } = await tx.expense.aggregate({ where: { tenantId, status: ExpenseStatus.SUBMITTED }, _count: true, _sum: { amount: true } });
    const pending = { tenantId, status: ApprovalStepStatus.PENDING, expense: { status: ExpenseStatus.SUBMITTED } } satisfies Prisma.ExpenseApprovalWhereInput;
    const limit = new Date(Date.now() - limitHours * 3_600_000);
    const steps = await tx.expenseApproval.findMany({
      where: pending,
      orderBy: [{ pendingSince: 'asc' }, { id: 'asc' }],
      take: TOP,
      select: { pendingSince: true, approver: { select: { id: true, name: true } }, expense: { select: CLAIM } },
    });
    return {
      count: _count,
      total: _sum.amount ?? new Prisma.Decimal(0),
      limitHours,
      // As the escalation counts it: due at the limit itself.
      late: await tx.expenseApproval.count({ where: { ...pending, pendingSince: { lte: limit } } }),
      // Without an approver, anyone in finance can decide.
      oldest: steps.map(({ expense, approver, pendingSince }) => ({ ...expense, approver, since: pendingSince, late: pendingSince !== null && pendingSince <= limit })),
    };
  }

  private async payouts(tx: Prisma.TransactionClient, tenantId: string, today: Date) {
    const people = await tx.expense.groupBy({
      by: ['userId'],
      where: { tenantId, ...UNPAID, paymentMode: { not: PaymentMode.CORPORATE_CARD } },
      _count: true,
      _sum: { amount: true },
      _min: { decidedAt: true },
    });
    const open = { tenantId, status: PaymentBatchStatus.OPEN } satisfies Prisma.PaymentBatchWhereInput;
    const batches = await tx.paymentBatch.findMany({ where: open, orderBy: [{ payDate: 'asc' }, { number: 'asc' }], take: TOP, select: { id: true, number: true, payDate: true, total: true } });
    const oldest = people.flatMap((p) => p._min.decidedAt ?? []).sort((a, b) => a.getTime() - b.getTime())[0];
    return {
      people: people.length,
      claims: people.reduce((n, p) => n + p._count, 0),
      total: people.reduce((sum, p) => sum.add(p._sum.amount ?? 0), new Prisma.Decimal(0)),
      oldest: oldest ?? null,
      corporateCard: await tx.expense.count({ where: { tenantId, ...UNPAID, paymentMode: PaymentMode.CORPORATE_CARD } }),
      batches: {
        count: await tx.paymentBatch.count({ where: open }),
        // Still owed, though already in a batch.
        total: (await tx.paymentBatch.aggregate({ where: open, _sum: { total: true } }))._sum.total ?? new Prisma.Decimal(0),
        late: await tx.paymentBatch.count({ where: { ...open, payDate: { lt: today } } }),
        next: batches.map((b) => ({ ...b, payDate: toDateString(b.payDate), late: b.payDate < today })),
      },
    };
  }

  /** Claims that broke a spending rule when they were submitted, until they are paid. */
  private async flagged(tx: Prisma.TransactionClient, tenantId: string) {
    const where = {
      tenantId,
      status: { in: [ExpenseStatus.SUBMITTED, ExpenseStatus.APPROVED, ExpenseStatus.SCHEDULED] },
      NOT: { policyFlags: { equals: [] } },
    } satisfies Prisma.ExpenseWhereInput;
    const claims = await tx.expense.findMany({ where, orderBy: [{ submittedAt: 'desc' }, { id: 'asc' }], take: TOP, select: { ...CLAIM, policyFlags: true } });
    return {
      count: await tx.expense.count({ where }),
      newest: claims.map(({ policyFlags, ...c }) => ({ ...c, reasons: breachesOf({ policyFlags }).map((f) => f.message) })),
    };
  }
}
