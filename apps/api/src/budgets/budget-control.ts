import { ConflictException } from '@nestjs/common';
import { ApprovalStepKind, ApprovalStepStatus, BudgetControl, PolicyEffect, Prisma, Role } from '@prisma/client';
import { Chain, ChainStep } from '../approvals/approval-routing';
import { activeFinanceIds, chainCanFinish } from '../approvals/finance-coverage';
import type { Breach } from '../policies/policy-check';
import { BudgetRow, budgetNames } from './budget-usage';

/** Label of the finance step added because a claim goes over a budget. */
export const OVER_BUDGET_LABEL = 'Finance, over budget';
/** The same for a claim that breaks a spending rule. */
export const RULE_LABEL = 'Finance, spending rule';

/** Why someone in finance must approve a claim: budgets it overruns and spending rules it breaks. */
export interface Reasons {
  over: BudgetRow[];
  breaches: Breach[];
}

const withControl = (over: BudgetRow[], control: BudgetControl) => over.filter((b) => b.control === control);

export const needsFinance = (over: BudgetRow[]) => withControl(over, BudgetControl.EXTRA_APPROVAL);

/**
 * Why this person cannot approve the claim away from its own page, if anything: they would be
 * signing off an overrun or a broken spending rule for finance, or it is the last step and a budget has no room.
 */
export function mustOpenToApprove(over: { control: BudgetControl }[], breaches: Breach[], roles: Role[], lastStep: boolean): 'SIGN_OFF' | 'BLOCKED' | null {
  if (lastStep && over.some((b) => b.control === BudgetControl.BLOCK)) return 'BLOCKED';
  const signsOff = over.some((b) => b.control === BudgetControl.EXTRA_APPROVAL) || breaches.some((b) => b.effect === PolicyEffect.EXTRA_APPROVAL);
  if (roles.includes(Role.FINANCE) && signsOff) return 'SIGN_OFF';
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
 * At submit: makes sure a claim over an extra-approval budget, or against a spending rule that needs
 * finance, passes someone in finance, adding a finance step when nobody on the chain is. Refused if
 * nobody in finance could take that step, because skipping it would let the claim past the control.
 */
export async function addFinanceReview(
  tx: Prisma.TransactionClient,
  claim: { tenantId: string; userId: string },
  chain: Chain,
  reasons: Reasons,
): Promise<void> {
  if (reasons.over.length + reasons.breaches.length === 0) return;
  const finance = await activeFinanceIds(tx, claim.tenantId);
  const covered = chain.steps.some(
    (s) => s.status !== ApprovalStepStatus.SKIPPED && (s.awaitingRole === Role.FINANCE || (s.approverId !== null && finance.includes(s.approverId))),
  );
  if (covered) return;
  const step: ChainStep = { ...financeStep(chain.steps, reasons), status: ApprovalStepStatus.WAITING };
  const steps = [...chain.steps, step].map((s) => ({ ...s, decidedById: null }));
  if (!chainCanFinish({ userId: claim.userId, steps }, finance)) throw nobodyInFinance(reasons);
  chain.steps.push(step);
}

/** The finance step to add after the last one. */
export function financeStep(steps: { position: number }[], { over, breaches }: Reasons) {
  return {
    position: Math.max(...steps.map((s) => s.position)) + 1,
    kind: ApprovalStepKind.FINANCE,
    label: over.length > 0 ? OVER_BUDGET_LABEL : RULE_LABEL,
    approverId: null,
    awaitingRole: Role.FINANCE,
    note: [over.length > 0 && `Goes over the ${budgetNames(over)} budget${breaches.length > 0 ? '.' : ''}`, ...breaches.map((b) => b.message)].filter(Boolean).join(' '),
  };
}

/** While a claim is being approved. Changing the rule would not help: the claim keeps what was found when it was submitted. */
export const nobodyInFinanceNow = (reasons: Reasons) =>
  reasons.over.length > 0
    ? nobodyInFinance(reasons)
    : new ConflictException('This claim breaks a spending rule, so someone in finance must approve it too, and nobody there is free to. Ask an admin to give someone else the Finance role, or send the claim back.');

/** On submitting. */
export const nobodyInFinance = ({ over, breaches }: Reasons) =>
  new ConflictException(
    over.length > 0
      ? `This claim goes over the ${budgetNames(over)} budget, so someone in finance must approve it, and nobody there is free to. Ask finance to raise the budget, or an admin to give someone else the Finance role.`
      : `This claim breaks a spending rule, so someone in finance must approve it, and nobody there is free to. Ask an admin to change the rule or give someone else the Finance role. ${breaches.map((b) => b.message).join(' ')}`,
  );
