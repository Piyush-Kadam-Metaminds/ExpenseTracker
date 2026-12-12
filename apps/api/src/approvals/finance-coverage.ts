import { ConflictException } from '@nestjs/common';
import { ApprovalStepStatus, ExpenseStatus, Prisma, Role, UserStatus } from '@prisma/client';

export interface CoverageStep {
  status: ApprovalStepStatus;
  approverId: string | null;
  awaitingRole: Role | null;
  decidedById: string | null;
}

const OPEN: ApprovalStepStatus[] = [ApprovalStepStatus.PENDING, ApprovalStepStatus.WAITING];

/**
 * Whether the steps still to be decided can each go to a different person: nobody who already
 * approved a step, nobody on two open steps, and for every finance step someone in finance who
 * is not the filer and not needed by name on another open step.
 */
export function chainCanFinish(claim: { userId: string; steps: CoverageStep[] }, financeIds: string[]): boolean {
  const open = claim.steps.filter((s) => OPEN.includes(s.status));
  const taken = new Set([claim.userId]);
  for (const s of claim.steps) if (s.status === ApprovalStepStatus.APPROVED && s.decidedById) taken.add(s.decidedById);
  for (const s of open) {
    if (!s.approverId) continue;
    if (taken.has(s.approverId)) return false;
    taken.add(s.approverId);
  }
  const financeSteps = open.filter((s) => s.awaitingRole === Role.FINANCE).length;
  return financeIds.filter((id) => !taken.has(id)).length >= financeSteps;
}

/** Active people holding Finance, optionally leaving one person out. */
export async function activeFinanceIds(tx: Prisma.TransactionClient, tenantId: string, exceptId?: string): Promise<string[]> {
  const people = await tx.user.findMany({
    where: { tenantId, status: UserStatus.ACTIVE, roles: { has: Role.FINANCE }, id: exceptId ? { not: exceptId } : undefined },
    select: { id: true },
  });
  return people.map((p) => p.id);
}

/**
 * Refuses a change that would leave a waiting claim with a finance step, current or still to
 * come, that nobody could decide. Call inside the transaction, after any steps have moved, with
 * the person who is leaving finance or the company. Pass expenseIds to check only those claims.
 */
export async function assertFinanceCoverage(
  tx: Prisma.TransactionClient,
  tenantId: string,
  leavingUserId: string,
  expenseIds?: string[],
): Promise<void> {
  const waiting = await tx.expense.findMany({
    where: {
      tenantId,
      id: expenseIds ? { in: expenseIds } : undefined,
      status: ExpenseStatus.SUBMITTED,
      approvalSteps: { some: { awaitingRole: Role.FINANCE, status: { in: OPEN } } },
    },
    select: { userId: true, approvalSteps: { select: { status: true, approverId: true, awaitingRole: true, decidedById: true } } },
  });
  if (waiting.length === 0) return;
  const remaining = await activeFinanceIds(tx, tenantId, leavingUserId);
  const stuck = waiting.filter((claim) => !chainCanFinish({ userId: claim.userId, steps: claim.approvalSteps }, remaining));
  if (stuck.length > 0) {
    throw new ConflictException(
      `${stuck.length} claim(s) need finance approval and nobody else in finance could approve them. Give someone else the Finance role first.`,
    );
  }
}
