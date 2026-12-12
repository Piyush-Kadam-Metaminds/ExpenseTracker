import { ConflictException } from '@nestjs/common';
import { ApprovalStepKind, ApprovalStepStatus, BudgetControl, Prisma, Role } from '@prisma/client';
import { Chain, ChainStep } from '../approvals/approval-routing';
import { activeFinanceIds, chainCanFinish } from '../approvals/finance-coverage';
import { BudgetRow, budgetNames } from './budget-usage';

/** Label of the finance step added because a claim goes over a budget. */
export const OVER_BUDGET_LABEL = 'Finance, over budget';

const withControl = (over: BudgetRow[], control: BudgetControl) => over.filter((b) => b.control === control);

export const needsFinance = (over: BudgetRow[]) => withControl(over, BudgetControl.EXTRA_APPROVAL);

/**
 * Why this person cannot approve the claim away from its own page, if anything: they would be
 * signing off an overrun for finance, or it is the last step and a budget has no room.
 */
export function mustOpenToApprove(over: { control: BudgetControl }[], roles: Role[], lastStep: boolean): 'SIGN_OFF' | 'BLOCKED' | null {
  if (lastStep && over.some((b) => b.control === BudgetControl.BLOCK)) return 'BLOCKED';
  if (roles.includes(Role.FINANCE) && over.some((b) => b.control === BudgetControl.EXTRA_APPROVAL)) return 'SIGN_OFF';
  return null;
}

/** Refuses a claim that a hard-block budget has no room for. No amounts: the filer may not see the budget. */
export function assertNotBlocked(over: BudgetRow[]): void {
  const blocking = withControl(over, BudgetControl.BLOCK);
  if (blocking.length === 0) return;
  throw new ConflictException(
    `This claim would go over the ${budgetNames(blocking)} budget, which does not allow overspending. Ask finance to raise the budget.`,
  );
}

/**
 * At submit: makes sure a claim over an extra-approval budget passes someone in finance, adding
 * a finance step when nobody on the chain is. Refused if nobody in finance could take that step,
 * because skipping it would let the claim past the control.
 */
export async function addBudgetStep(
  tx: Prisma.TransactionClient,
  claim: { tenantId: string; userId: string },
  chain: Chain,
  over: BudgetRow[],
): Promise<void> {
  const extra = needsFinance(over);
  if (extra.length === 0) return;
  const finance = await activeFinanceIds(tx, claim.tenantId);
  const covered = chain.steps.some(
    (s) => s.status !== ApprovalStepStatus.SKIPPED && (s.awaitingRole === Role.FINANCE || (s.approverId !== null && finance.includes(s.approverId))),
  );
  if (covered) return;
  const step: ChainStep = { ...budgetStep(chain.steps, extra), status: ApprovalStepStatus.WAITING };
  const steps = [...chain.steps, step].map((s) => ({ ...s, decidedById: null }));
  if (!chainCanFinish({ userId: claim.userId, steps }, finance)) throw nobodyInFinance(extra);
  chain.steps.push(step);
}

/** The finance step to add after the last one. */
export function budgetStep(steps: { position: number }[], over: BudgetRow[]) {
  return {
    position: Math.max(...steps.map((s) => s.position)) + 1,
    kind: ApprovalStepKind.FINANCE,
    label: OVER_BUDGET_LABEL,
    approverId: null,
    awaitingRole: Role.FINANCE,
    note: `Goes over the ${budgetNames(over)} budget`,
  };
}

export const nobodyInFinance = (over: BudgetRow[]) =>
  new ConflictException(
    `This claim goes over the ${budgetNames(over)} budget, so someone in finance must approve it, and nobody there is free to. Ask finance to raise the budget, or an admin to give someone else the Finance role.`,
  );
