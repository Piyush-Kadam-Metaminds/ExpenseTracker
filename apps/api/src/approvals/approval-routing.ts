import { BadRequestException } from '@nestjs/common';
import { ApprovalStepKind, ApprovalStepStatus, Prisma, Role, UserStatus } from '@prisma/client';
import { activeFinanceIds } from './finance-coverage';

export interface ClaimForRouting {
  tenantId: string;
  userId: string;
  amount: Prisma.Decimal;
  categoryId: string;
  departmentId: string | null;
  projectId: string | null;
}

export interface ChainStep {
  position: number;
  kind: ApprovalStepKind;
  label: string;
  approverId: string | null;
  awaitingRole: Role | null;
  status: ApprovalStepStatus;
  note: string | null;
}

export interface Chain {
  ruleName: string | null;
  steps: ChainStep[];
  /** The first step waiting for a decision. */
  first: ChainStep;
}

export const STEP_LABEL: Record<ApprovalStepKind, string> = {
  REPORTING_MANAGER: 'Reporting manager',
  PROJECT_MANAGER: 'Project manager',
  DEPARTMENT_HEAD: 'Department head',
  FINANCE: 'Finance',
  SPECIFIC_USER: 'Named approver',
};

type Person = { id: string; name: string; status: UserStatus } | null | undefined;

/**
 * Works out who approves a claim, in order. The first active rule (lowest priority number, then
 * oldest) whose conditions all match supplies the steps; with no match, the reporting manager
 * approves. A step is skipped, with the reason kept, when nobody fills it, when it would be the
 * filer, or when that person already approves another step. At least one step must remain.
 */
export async function buildChain(tx: Prisma.TransactionClient, claim: ClaimForRouting): Promise<Chain> {
  const owner = await tx.user.findFirstOrThrow({
    where: { id: claim.userId, tenantId: claim.tenantId },
    include: { manager: true },
  });
  const departmentId = claim.departmentId ?? owner.departmentId;

  const rules = await tx.approvalRule.findMany({
    where: { tenantId: claim.tenantId, active: true },
    orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
    include: { steps: { orderBy: { position: 'asc' }, include: { user: true } } },
  });
  const rule = rules.find(
    (r) =>
      r.steps.length > 0 &&
      (r.minAmount === null || claim.amount.gte(r.minAmount)) &&
      (r.categoryId === null || r.categoryId === claim.categoryId) &&
      (r.departmentId === null || r.departmentId === departmentId) &&
      (r.projectId === null || r.projectId === claim.projectId) &&
      (r.grade === null || r.grade === owner.grade),
  );
  const specs: { kind: ApprovalStepKind; user?: Person }[] = rule
    ? rule.steps.map((s) => ({ kind: s.kind, user: s.user }))
    : [{ kind: ApprovalStepKind.REPORTING_MANAGER }];

  const chosen = new Set<string>();
  const steps: ChainStep[] = [];
  for (const [position, spec] of specs.entries()) {
    const step: ChainStep = {
      position,
      kind: spec.kind,
      label: STEP_LABEL[spec.kind],
      approverId: null,
      awaitingRole: null,
      status: ApprovalStepStatus.WAITING,
      note: null,
    };
    const skip = (note: string) => {
      step.status = ApprovalStepStatus.SKIPPED;
      step.note = note;
    };

    if (spec.kind === ApprovalStepKind.FINANCE) {
      step.awaitingRole = Role.FINANCE;
    } else {
      let person: Person;
      let missing: string;
      switch (spec.kind) {
        case ApprovalStepKind.REPORTING_MANAGER:
          person = owner.manager;
          missing = `${owner.name} has no reporting manager`;
          break;
        case ApprovalStepKind.PROJECT_MANAGER: {
          const project = claim.projectId
            ? await tx.project.findFirst({ where: { id: claim.projectId, tenantId: claim.tenantId }, include: { manager: true } })
            : null;
          person = project?.manager;
          missing = project ? `Project ${project.code} has no manager` : 'The claim has no project';
          break;
        }
        case ApprovalStepKind.DEPARTMENT_HEAD: {
          const department = departmentId
            ? await tx.department.findFirst({ where: { id: departmentId, tenantId: claim.tenantId }, include: { head: true } })
            : null;
          person = department?.head;
          missing = department ? `${department.name} has no department head` : 'No department to route to';
          break;
        }
        default:
          person = spec.user;
          missing = 'The named approver no longer exists';
      }
      if (spec.kind === ApprovalStepKind.SPECIFIC_USER && person) step.label = person.name;
      if (!person) skip(missing);
      else if (person.status !== UserStatus.ACTIVE) skip(`${person.name} is not active`);
      else if (person.id === owner.id) skip(`${person.name} filed this claim`);
      else if (chosen.has(person.id)) skip(`${person.name} already approves an earlier step`);
      else {
        step.approverId = person.id;
        chosen.add(person.id);
      }
    }
    steps.push(step);
  }

  // Each finance step needs its own person: not the filer, and not anyone named on another step.
  const finance = steps.filter((s) => s.awaitingRole === Role.FINANCE);
  if (finance.length > 0) {
    const free = (await activeFinanceIds(tx, claim.tenantId)).filter((id) => id !== owner.id && !chosen.has(id)).length;
    for (const step of finance.slice(free)) {
      step.awaitingRole = null;
      step.status = ApprovalStepStatus.SKIPPED;
      step.note = 'No one in finance other than the filer or other approvers';
    }
  }

  const first = steps.find((s) => s.status === ApprovalStepStatus.WAITING);
  if (!first) {
    if (!rule) {
      throw new BadRequestException('You have no active reporting manager to approve this. Ask your admin to set one.');
    }
    throw new BadRequestException(
      `No one can approve this claim under the "${rule.name}" rule: ${steps.map((s) => s.note).join('; ')}. Ask your admin to fix the rule or the people in it.`,
    );
  }
  first.status = ApprovalStepStatus.PENDING;
  return { ruleName: rule?.name ?? null, steps, first };
}
