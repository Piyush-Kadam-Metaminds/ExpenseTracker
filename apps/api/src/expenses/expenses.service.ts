import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalStepStatus, ExpenseAction, ExpenseStatus, Prisma, Role } from '@prisma/client';
import { buildChain } from '../approvals/approval-routing';
import { AuthUser } from '../common/auth-user';
import { FILERS } from '../common/roles';
import { serializable } from '../common/serializable';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateExpenseDto, ExpenseView, ListExpensesQuery, PayDto, UpdateExpenseDto } from './expenses.dto';

/** Statuses in which the owner may still edit, attach receipts, delete or (re)submit. */
const EDITABLE: ExpenseStatus[] = [ExpenseStatus.DRAFT, ExpenseStatus.SENT_BACK];
/** Roles that see every expense in their company. */
const ORG_WIDE: Role[] = [Role.FINANCE, Role.ADMIN, Role.AUDITOR];

const LIST_SELECT = {
  id: true,
  expenseDate: true,
  merchant: true,
  amount: true,
  currency: true,
  status: true,
  billable: true,
  submittedAt: true,
  updatedAt: true,
  category: { select: { id: true, name: true } },
  project: { select: { id: true, code: true, name: true } },
  user: { select: { id: true, name: true } },
  approver: { select: { id: true, name: true } },
  _count: { select: { receipts: true } },
} satisfies Prisma.ExpenseSelect;

const DETAIL_INCLUDE = {
  category: { select: { id: true, name: true, receiptRequiredAbove: true } },
  department: { select: { id: true, name: true } },
  project: { select: { id: true, code: true, name: true } },
  user: { select: { id: true, name: true, email: true } },
  approver: { select: { id: true, name: true } },
  approvalSteps: {
    select: {
      id: true,
      position: true,
      kind: true,
      label: true,
      status: true,
      note: true,
      awaitingRole: true,
      decidedAt: true,
      approver: { select: { id: true, name: true } },
      decidedBy: { select: { id: true, name: true } },
    },
    orderBy: { position: 'asc' },
  },
  receipts: {
    select: { id: true, fileName: true, mimeType: true, sizeBytes: true, sha256: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  },
  events: {
    select: {
      id: true,
      action: true,
      fromStatus: true,
      toStatus: true,
      comment: true,
      createdAt: true,
      actor: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.ExpenseInclude;

type Tx = Prisma.TransactionClient;

@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(actor: AuthUser, q: ListExpensesQuery) {
    const view: ExpenseView = q.view ?? 'mine';
    const where: Prisma.ExpenseWhereInput = { tenantId: actor.tenantId };

    if (view === 'mine') {
      where.userId = actor.id;
      if (q.status) where.status = q.status;
    } else if (view === 'approvals') {
      // Waiting on me by name, or on a role I hold (a finance step), never my own claims.
      where.OR = [
        { approverId: actor.id },
        {
          awaitingRole: { in: actor.roles },
          userId: { not: actor.id },
          approvalSteps: { none: { decidedById: actor.id, status: ApprovalStepStatus.APPROVED } },
        },
      ];
      where.status = q.status ?? ExpenseStatus.SUBMITTED;
    } else {
      if (!this.isOrgWide(actor)) throw new ForbiddenException('Only finance, admins and auditors can see this list');
      where.status = q.status ?? { in: [ExpenseStatus.APPROVED, ExpenseStatus.SCHEDULED] };
    }

    // One transaction, so the page and the total come from the same snapshot.
    const [items, total] = await this.prisma.$transaction((tx) =>
      Promise.all([
        tx.expense.findMany({
          where,
          select: LIST_SELECT,
          orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          take: q.limit ?? 50,
          skip: q.offset ?? 0,
        }),
        tx.expense.count({ where }),
      ]),
    );
    return { items: items.map((e) => ({ ...e, expenseDate: toDateString(e.expenseDate) })), total };
  }

  async get(actor: AuthUser, id: string) {
    const expense = await this.prisma.expense.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: DETAIL_INCLUDE,
    });
    if (!expense || !this.canView(actor, expense)) throw new NotFoundException('Expense not found');

    return {
      ...expense,
      expenseDate: toDateString(expense.expenseDate),
      permissions: {
        canEdit:
          expense.userId === actor.id && EDITABLE.includes(expense.status) && actor.roles.some((r) => FILERS.includes(r)),
        canDecide:
          expense.status === ExpenseStatus.SUBMITTED &&
          this.isCurrentApprover(actor, expense) &&
          expense.userId !== actor.id &&
          !this.approvedEarlierRoleStep(actor, expense.awaitingRole, expense.approvalSteps.map((s) => ({ status: s.status, decidedById: s.decidedBy?.id ?? null }))),
        canSchedule: this.canPay(actor, expense) && expense.status === ExpenseStatus.APPROVED,
        canPay:
          this.canPay(actor, expense) &&
          (expense.status === ExpenseStatus.APPROVED || expense.status === ExpenseStatus.SCHEDULED),
      },
    };
  }

  async create(actor: AuthUser, dto: CreateExpenseDto) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } });
    assertExpenseDate(dto.expenseDate, tenant.timezone);
    await this.assertRefs(actor.tenantId, dto.categoryId, dto.departmentId, dto.projectId);

    const owner = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    const expense = await this.prisma.$transaction(async (tx) => {
      const created = await tx.expense.create({
        data: {
          tenantId: actor.tenantId,
          userId: actor.id,
          expenseDate: new Date(`${dto.expenseDate}T00:00:00Z`),
          merchant: dto.merchant,
          description: dto.description || null,
          amount: new Prisma.Decimal(dto.amount.toFixed(2)),
          currency: tenant.baseCurrency,
          categoryId: dto.categoryId,
          departmentId: dto.departmentId ?? owner.departmentId,
          projectId: dto.projectId,
          billable: dto.billable ?? false,
          paymentMode: dto.paymentMode,
        },
      });
      await this.log(tx, actor, created.id, ExpenseAction.CREATED, null, ExpenseStatus.DRAFT);
      return created;
    });
    return this.get(actor, expense.id);
  }

  async update(actor: AuthUser, id: string, dto: UpdateExpenseDto) {
    const expense = await this.ownedEditable(actor, id);
    if (dto.expenseDate) {
      const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } });
      assertExpenseDate(dto.expenseDate, tenant.timezone);
    }
    // A project closed after the expense was filed stays valid on that expense.
    await this.assertRefs(
      actor.tenantId,
      dto.categoryId === expense.categoryId ? undefined : dto.categoryId,
      dto.departmentId,
      dto.projectId === expense.projectId ? undefined : dto.projectId,
    );

    await this.prisma.$transaction(async (tx) => {
      const res = await tx.expense.updateMany({
        where: { id, tenantId: actor.tenantId, userId: actor.id, status: { in: EDITABLE } },
        data: {
          expenseDate: dto.expenseDate ? new Date(`${dto.expenseDate}T00:00:00Z`) : undefined,
          merchant: dto.merchant,
          description: dto.description === undefined ? undefined : dto.description || null,
          amount: dto.amount === undefined ? undefined : new Prisma.Decimal(dto.amount.toFixed(2)),
          categoryId: dto.categoryId,
          departmentId: dto.departmentId,
          projectId: dto.projectId,
          billable: dto.billable,
          paymentMode: dto.paymentMode,
        },
      });
      if (res.count !== 1) throw new ConflictException('This expense can no longer be edited');
      await this.log(tx, actor, id, ExpenseAction.UPDATED, expense.status, expense.status);
    });
    return this.get(actor, id);
  }

  /**
   * Only a draft can be deleted. Once a claim has been submitted its history is an audit
   * record, so a sent-back claim can be edited and resubmitted but not removed.
   */
  async remove(actor: AuthUser, id: string): Promise<string[]> {
    const expense = await this.ownedEditable(actor, id);
    if (expense.status !== ExpenseStatus.DRAFT) {
      throw new ConflictException('Only drafts can be deleted. Edit and resubmit a sent-back expense instead.');
    }
    return this.prisma.$transaction(async (tx) => {
      const receipts = await tx.receipt.findMany({ where: { expenseId: id, tenantId: actor.tenantId } });
      const res = await tx.expense.deleteMany({
        where: { id, tenantId: actor.tenantId, userId: actor.id, status: ExpenseStatus.DRAFT },
      });
      if (res.count !== 1) throw new ConflictException('This expense can no longer be deleted');
      return receipts.map((r) => r.storageKey);
    });
  }

  /**
   * Sends the expense to the owner's reporting manager. The receipt rule, the manager's status
   * and the write share one serializable transaction, so a receipt removed or a manager
   * deactivated at the same moment cannot slip past the checks.
   */
  async submit(actor: AuthUser, id: string) {
    await this.ownedEditable(actor, id);
    await serializable(this.prisma, async (tx) => {
      const expense = await tx.expense.findFirst({
        where: { id, tenantId: actor.tenantId, userId: actor.id },
        include: { category: true, _count: { select: { receipts: true } } },
      });
      if (!expense) throw new NotFoundException('Expense not found');
      if (!EDITABLE.includes(expense.status)) {
        throw new ConflictException('This expense is locked because it has been submitted');
      }
      const { category } = expense;
      if (expense.amount.gt(category.receiptRequiredAbove) && expense._count.receipts === 0) {
        throw new BadRequestException(
          `A receipt is required for ${category.name} expenses above ${category.receiptRequiredAbove.toFixed(2)}`,
        );
      }
      const chain = await buildChain(tx, expense);
      // A resubmitted claim gets a fresh chain; earlier rounds stay in the history.
      await tx.expenseApproval.deleteMany({ where: { expenseId: id, tenantId: actor.tenantId } });
      await tx.expenseApproval.createMany({
        data: chain.steps.map((step) => ({ ...step, tenantId: actor.tenantId, expenseId: id })),
      });
      await tx.expense.update({
        where: { id },
        data: {
          status: ExpenseStatus.SUBMITTED,
          approverId: chain.first.approverId,
          awaitingRole: chain.first.awaitingRole,
          currentStep: chain.first.position,
          submittedAt: new Date(),
          decidedAt: null,
        },
      });
      const routed = chain.ruleName
        ? `Routed by the "${chain.ruleName}" rule: ${chain.steps
            .filter((step) => step.status !== ApprovalStepStatus.SKIPPED)
            .map((step) => step.label)
            .join(' → ')}`
        : undefined;
      await this.log(tx, actor, id, ExpenseAction.SUBMITTED, expense.status, ExpenseStatus.SUBMITTED, routed);
    });
    await this.notifications.expenseChanged(actor, id, ExpenseAction.SUBMITTED);
    return this.get(actor, id);
  }

  approve(actor: AuthUser, id: string, comment?: string) {
    return this.decide(actor, id, ExpenseStatus.APPROVED, ExpenseAction.APPROVED, comment);
  }

  reject(actor: AuthUser, id: string, comment: string) {
    return this.decide(actor, id, ExpenseStatus.REJECTED, ExpenseAction.REJECTED, comment);
  }

  sendBack(actor: AuthUser, id: string, comment: string) {
    return this.decide(actor, id, ExpenseStatus.SENT_BACK, ExpenseAction.SENT_BACK, comment);
  }

  async schedule(actor: AuthUser, id: string, comment?: string) {
    await this.assertNotOwnPayout(actor, id);
    await this.transition(actor, id, {
      from: [ExpenseStatus.APPROVED],
      to: ExpenseStatus.SCHEDULED,
      action: ExpenseAction.SCHEDULED,
      comment,
    });
    return this.get(actor, id);
  }

  async pay(actor: AuthUser, id: string, dto: PayDto) {
    await this.assertNotOwnPayout(actor, id);
    await this.transition(actor, id, {
      from: [ExpenseStatus.APPROVED, ExpenseStatus.SCHEDULED],
      to: ExpenseStatus.PAID,
      action: ExpenseAction.PAID,
      comment: dto.comment ? `${dto.comment} (ref: ${dto.paymentReference})` : `Payment reference: ${dto.paymentReference}`,
      data: { paidAt: new Date(), paymentReference: dto.paymentReference },
    });
    return this.get(actor, id);
  }

  /** For receipts: loads an expense the caller owns and can still change. */
  async ownedEditable(actor: AuthUser, id: string) {
    const expense = await this.prisma.expense.findFirst({ where: { id, tenantId: actor.tenantId } });
    if (!expense || !this.canView(actor, expense)) throw new NotFoundException('Expense not found');
    if (expense.userId !== actor.id) throw new ForbiddenException('Only the person who filed this expense can change it');
    if (!EDITABLE.includes(expense.status)) {
      throw new ConflictException('This expense is locked because it has been submitted');
    }
    return expense;
  }

  /** For receipt downloads: the caller may see the expense. */
  async assertCanView(actor: AuthUser, expenseId: string) {
    const expense = await this.prisma.expense.findFirst({
      where: { id: expenseId, tenantId: actor.tenantId },
      include: { events: { select: { actorId: true } } },
    });
    if (!expense || !this.canView(actor, expense)) throw new NotFoundException('Expense not found');
    return expense;
  }

  log(
    tx: Tx,
    actor: AuthUser,
    expenseId: string,
    action: ExpenseAction,
    fromStatus: ExpenseStatus | null,
    toStatus: ExpenseStatus | null,
    comment?: string,
  ) {
    return tx.expenseEvent.create({
      data: { tenantId: actor.tenantId, expenseId, actorId: actor.id, action, fromStatus, toStatus, comment: comment || null },
    });
  }

  /**
   * Records the current approver's decision. Approving moves the claim to the next step, or
   * approves it when no step is left. Rejecting or sending back at any step ends the chain.
   * The update is compare-and-set on the step and approver, so two decisions cannot both land.
   */
  private async decide(actor: AuthUser, id: string, to: ExpenseStatus, action: ExpenseAction, comment?: string) {
    const expense = await this.prisma.expense.findFirst({ where: { id, tenantId: actor.tenantId } });
    if (!expense || !this.canView(actor, expense)) throw new NotFoundException('Expense not found');
    if (expense.userId === actor.id) throw new ForbiddenException('You cannot approve or reject your own expense');
    if (expense.status !== ExpenseStatus.SUBMITTED) {
      throw new ConflictException(`This expense is ${humanStatus(expense.status)} and cannot be changed this way`);
    }
    if (!this.isCurrentApprover(actor, expense) || expense.currentStep === null) {
      throw new ForbiddenException('This expense is not waiting for your approval');
    }
    const at = expense.currentStep;

    // Serializable, so a deactivation moving the next step cannot interleave with this decision.
    await serializable(this.prisma, async (tx) => {
      const steps = await tx.expenseApproval.findMany({ where: { expenseId: id, tenantId: actor.tenantId }, orderBy: { position: 'asc' } });
      const current = steps.find((step) => step.position === at);
      if (!current) throw new ConflictException('This expense was changed by someone else. Reload and try again.');
      if (this.approvedEarlierRoleStep(actor, expense.awaitingRole, steps)) {
        throw new ForbiddenException('You already approved an earlier step of this claim, so someone else in finance must decide this one');
      }
      const next = to === ExpenseStatus.APPROVED ? steps.find((step) => step.position > at && step.status === ApprovalStepStatus.WAITING) : undefined;
      const finalStatus = next ? ExpenseStatus.SUBMITTED : to;

      const res = await tx.expense.updateMany({
        where: {
          id,
          tenantId: actor.tenantId,
          status: ExpenseStatus.SUBMITTED,
          currentStep: at,
          approverId: expense.approverId,
          awaitingRole: expense.awaitingRole,
          userId: { not: actor.id },
        },
        data: next
          ? { approverId: next.approverId, awaitingRole: next.awaitingRole, currentStep: next.position }
          : { status: to, approverId: expense.approverId ?? actor.id, awaitingRole: null, currentStep: null, decidedAt: new Date() },
      });
      if (res.count !== 1) throw new ConflictException('This expense was changed by someone else. Reload and try again.');

      const stepStatus =
        to === ExpenseStatus.APPROVED
          ? ApprovalStepStatus.APPROVED
          : to === ExpenseStatus.REJECTED
            ? ApprovalStepStatus.REJECTED
            : ApprovalStepStatus.SENT_BACK;
      await tx.expenseApproval.update({
        where: { id: current.id },
        data: { status: stepStatus, decidedById: actor.id, decidedAt: new Date(), note: comment ?? null },
      });
      if (next) await tx.expenseApproval.update({ where: { id: next.id }, data: { status: ApprovalStepStatus.PENDING } });

      const counted = steps.filter((step) => step.status !== ApprovalStepStatus.SKIPPED);
      const stepNo = counted.findIndex((step) => step.id === current.id) + 1;
      const where = counted.length > 1 ? `${current.label}, step ${stepNo} of ${counted.length}` : undefined;
      const text = [where, comment].filter(Boolean).join(': ') || undefined;
      await this.log(tx, actor, id, action, ExpenseStatus.SUBMITTED, finalStatus, text);
    });
    await this.notifications.expenseChanged(actor, id, action, comment);
    return this.get(actor, id);
  }

  /** A role step (finance) needs someone who did not already approve this claim at an earlier step. */
  private approvedEarlierRoleStep(actor: AuthUser, awaitingRole: Role | null, steps: { status: ApprovalStepStatus; decidedById: string | null }[]) {
    return awaitingRole !== null && steps.some((s) => s.status === ApprovalStepStatus.APPROVED && s.decidedById === actor.id);
  }

  private isCurrentApprover(actor: AuthUser, expense: { approverId: string | null; awaitingRole: Role | null }) {
    return expense.approverId === actor.id || (expense.awaitingRole !== null && actor.roles.includes(expense.awaitingRole));
  }

  /**
   * Moves an expense between statuses with a compare-and-set update, so two people acting at
   * once cannot both succeed, and writes the history event in the same transaction.
   */
  private async transition(
    actor: AuthUser,
    id: string,
    opts: {
      from: ExpenseStatus[];
      to: ExpenseStatus;
      action: ExpenseAction;
      comment?: string;
      guard?: Prisma.ExpenseWhereInput;
      data?: Prisma.ExpenseUncheckedUpdateManyInput;
    },
  ) {
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.expense.findFirst({ where: { id, tenantId: actor.tenantId } });
      if (!current) throw new NotFoundException('Expense not found');
      if (!opts.from.includes(current.status)) {
        throw new ConflictException(`This expense is ${humanStatus(current.status)} and cannot be changed this way`);
      }
      const res = await tx.expense.updateMany({
        where: { id, tenantId: actor.tenantId, status: current.status, ...opts.guard },
        data: { ...opts.data, status: opts.to },
      });
      if (res.count !== 1) throw new ConflictException('This expense was changed by someone else. Reload and try again.');
      await this.log(tx, actor, id, opts.action, current.status, opts.to, opts.comment);
    });
    await this.notifications.expenseChanged(actor, id, opts.action, opts.comment);
  }

  private async assertNotOwnPayout(actor: AuthUser, id: string) {
    const expense = await this.prisma.expense.findFirst({ where: { id, tenantId: actor.tenantId } });
    if (!expense) throw new NotFoundException('Expense not found');
    if (expense.userId === actor.id) throw new ForbiddenException('You cannot process payment for your own expense');
  }

  private canPay(actor: AuthUser, expense: { userId: string }) {
    return (actor.roles.includes(Role.FINANCE) || actor.roles.includes(Role.ADMIN)) && expense.userId !== actor.id;
  }

  private isOrgWide(actor: AuthUser) {
    return actor.roles.some((r) => ORG_WIDE.includes(r));
  }

  private canView(
    actor: AuthUser,
    expense: { userId: string; approverId: string | null; events?: { actorId?: string; actor?: { id: string } }[] },
  ) {
    if (expense.userId === actor.id || expense.approverId === actor.id || this.isOrgWide(actor)) return true;
    // Someone who acted on it earlier (a past approver) keeps read access.
    return (expense.events ?? []).some((e) => (e.actorId ?? e.actor?.id) === actor.id);
  }

  private async assertRefs(
    tenantId: string,
    categoryId?: string,
    departmentId?: string | null,
    projectId?: string | null,
  ) {
    const [category, department, project] = await Promise.all([
      categoryId ? this.prisma.expenseCategory.findFirst({ where: { id: categoryId, tenantId, active: true } }) : true,
      departmentId ? this.prisma.department.findFirst({ where: { id: departmentId, tenantId } }) : true,
      projectId ? this.prisma.project.findFirst({ where: { id: projectId, tenantId, active: true } }) : true,
    ]);
    if (!category) throw new BadRequestException('Category not found');
    if (!department) throw new BadRequestException('Department not found');
    if (!project) throw new BadRequestException('Project not found or no longer active');
  }
}

function toDateString(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Rejects impossible dates (2026-02-30) and dates after today in the company's time zone. */
function assertExpenseDate(date: string, timezone: string) {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || toDateString(parsed) !== date) {
    throw new BadRequestException('expenseDate is not a real date');
  }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
  if (date > today) throw new BadRequestException('An expense cannot be dated in the future');
}

function humanStatus(s: ExpenseStatus): string {
  return s.toLowerCase().replace('_', ' ');
}
