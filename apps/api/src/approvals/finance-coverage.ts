import { ConflictException } from '@nestjs/common';
import { ApprovalStepStatus, ExpenseStatus, Prisma, Role, UserStatus } from '@prisma/client';

interface FinanceClaim {
  userId: string;
  steps: { status: ApprovalStepStatus; approverId: string | null; decidedById: string | null }[];
}

/**
 * Whether someone in financeIds could decide this claim's finance step: not the filer, not
 * anyone who already approved a step, and not anyone named on a step still to be decided.
 */
export function financeCanDecide(claim: FinanceClaim, financeIds: string[]): boolean {
  return financeIds.some(
    (id) =>
      id !== claim.userId &&
      !claim.steps.some((s) =>
        s.status === ApprovalStepStatus.APPROVED
          ? s.decidedById === id
          : (s.status === ApprovalStepStatus.PENDING || s.status === ApprovalStepStatus.WAITING) && s.approverId === id,
      ),
  );
}

/** Active people holding Finance, leaving out one person. */
export async function financeIdsWithout(tx: Prisma.TransactionClient, tenantId: string, excludedId: string): Promise<string[]> {
  const people = await tx.user.findMany({
    where: { tenantId, status: UserStatus.ACTIVE, roles: { has: Role.FINANCE }, id: { not: excludedId } },
    select: { id: true },
  });
  return people.map((p) => p.id);
}

/**
 * Refuses a change that would leave a claim with a finance step, current or still to come, that
 * nobody could decide. Call inside the transaction that removes leavingUserId from finance.
 */
export async function assertFinanceCoverage(tx: Prisma.TransactionClient, tenantId: string, leavingUserId: string): Promise<void> {
  const waiting = await tx.expense.findMany({
    where: {
      tenantId,
      status: ExpenseStatus.SUBMITTED,
      approvalSteps: { some: { awaitingRole: Role.FINANCE, status: { in: [ApprovalStepStatus.PENDING, ApprovalStepStatus.WAITING] } } },
    },
    select: { userId: true, approvalSteps: { select: { status: true, approverId: true, decidedById: true } } },
  });
  if (waiting.length === 0) return;
  const remaining = await financeIdsWithout(tx, tenantId, leavingUserId);
  const stuck = waiting.filter((claim) => !financeCanDecide({ userId: claim.userId, steps: claim.approvalSteps }, remaining));
  if (stuck.length > 0) {
    throw new ConflictException(
      `${stuck.length} claim(s) need finance approval and nobody else in finance could approve them. Give someone else the Finance role first.`,
    );
  }
}
