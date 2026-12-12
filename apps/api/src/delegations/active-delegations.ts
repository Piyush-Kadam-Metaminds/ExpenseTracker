import { ApprovalStepStatus, Prisma, UserStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { fromDateString, todayIn } from '../common/dates';
import { FILERS } from '../common/roles';

/** The parts of a Prisma client these lookups need, so they run inside or outside a transaction. */
type Db = Pick<Prisma.TransactionClient, 'tenant' | 'delegation'>;

/** Matches delegations in force today in the company's time zone. A delegate who has since become read-only covers nobody. */
export async function inForceToday(db: Db, tenantId: string): Promise<Prisma.DelegationWhereInput> {
  const { timezone } = await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
  const today = fromDateString(todayIn(timezone));
  return {
    tenantId,
    cancelledAt: null,
    startDate: { lte: today },
    endDate: { gte: today },
    delegate: { status: UserStatus.ACTIVE, roles: { hasSome: FILERS } },
  };
}

/**
 * The people whose approvals this person is covering today. Not passed on: if A delegates to B
 * and B delegates to C, C covers B's own approvals only.
 */
export async function delegatorsCoveredBy(db: Db, actor: AuthUser): Promise<{ id: string; name: string }[]> {
  const rows = await db.delegation.findMany({
    where: { ...(await inForceToday(db, actor.tenantId)), delegateId: actor.id },
    select: { delegator: { select: { id: true, name: true } } },
  });
  return rows.map((r) => r.delegator);
}

export interface StepParty {
  /** Everyone an escalation moved this step from. */
  escalatedFrom?: string[];
  status: ApprovalStepStatus;
  approverId: string | null;
  decidedById: string | null;
}

/**
 * Nobody approves one claim twice. A person stays out of the current step when they already
 * approved one, for themselves or for someone else, or when a later step is theirs by name.
 */
export function hasOtherStep(userId: string, steps: StepParty[]): boolean {
  return steps.some(
    (s) =>
      (s.status === ApprovalStepStatus.APPROVED && s.decidedById === userId) ||
      (s.status === ApprovalStepStatus.WAITING && s.approverId === userId),
  );
}

/**
 * Whether this person may not stand in on the current step: another step is theirs, or the step
 * was escalated away from them, which covering for the new approver must not undo.
 */
export function cannotCover(userId: string, steps: StepParty[]): boolean {
  return (
    hasOtherStep(userId, steps) ||
    steps.some((s) => s.status === ApprovalStepStatus.PENDING && (s.escalatedFrom ?? []).includes(userId))
  );
}
