import { ConflictException } from '@nestjs/common';
import { ApprovalStepStatus, ExpenseStatus, Prisma, Role, UserStatus } from '@prisma/client';

/**
 * Refuses a change that would leave a claim at a finance step with nobody able to decide it.
 * Someone can decide it if they hold Finance, are active, did not file it and did not approve
 * an earlier step of it. Call inside the transaction that removes leavingUserId from finance.
 */
export async function assertFinanceCoverage(tx: Prisma.TransactionClient, tenantId: string, leavingUserId: string): Promise<void> {
  const waiting = await tx.expense.findMany({
    where: { tenantId, status: ExpenseStatus.SUBMITTED, awaitingRole: Role.FINANCE },
    select: { userId: true, approvalSteps: { where: { status: ApprovalStepStatus.APPROVED }, select: { decidedById: true } } },
  });
  if (waiting.length === 0) return;
  const remaining = await tx.user.findMany({
    where: { tenantId, status: UserStatus.ACTIVE, roles: { has: Role.FINANCE }, id: { not: leavingUserId } },
    select: { id: true },
  });
  const stuck = waiting.filter(
    (claim) => !remaining.some((r) => r.id !== claim.userId && !claim.approvalSteps.some((s) => s.decidedById === r.id)),
  );
  if (stuck.length > 0) {
    throw new ConflictException(
      `${stuck.length} claim(s) are waiting for finance approval and nobody else in finance could approve them. Give someone else the Finance role first.`,
    );
  }
}
