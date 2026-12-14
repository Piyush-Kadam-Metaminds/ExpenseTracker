import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ApprovalStepStatus, Expense, ExpenseAction, ExpenseStatus, PolicyEffect, Prisma, Role, UserStatus } from '@prisma/client';
import { buildChain } from '../approvals/approval-routing';
import { activeFinanceIds, chainCanFinish, CoverageStep } from '../approvals/finance-coverage';
import { addFinanceReview, assertNotBlocked, financeStep, needsFinance, nobodyInFinanceNow, Reasons } from '../budgets/budget-control';
import { budgetNames, budgetsOver } from '../budgets/budget-usage';
import { BudgetsService } from '../budgets/budgets.service';
import { moneyText } from '../analytics/report';
import { AuthUser } from '../common/auth-user';
import { fromDateString, isRealDate, toDateString, todayIn } from '../common/dates';
import { Billed, billedNote, convert, isCurrency } from '../common/billed';
import { assertGst, GstDetails } from '../common/gst';
import { FILERS } from '../common/roles';
import { QueueTimeout, serializable } from '../common/serializable';
import { cannotCover, delegatorsCoveredBy, hasOtherStep, inForceToday, StepParty } from '../delegations/active-delegations';
import { NotificationsService } from '../notifications/notifications.service';
import { checkDetails, Details, detailsOf, fieldsOf, missingDetails, usableDetails } from '../org/category-fields';
import { breachesOf, brokenRules, needsSignOff } from '../policies/policy-check';
import { PrismaService } from '../prisma/prisma.service';
import { RatesService } from '../rates/rates.service';
import { BilledDto, BulkApproveDto, CheckExpenseDto, CreateExpenseDto, ExpenseView, GstDto, ListExpensesQuery, MAX_AMOUNT, PayDto, RateQuery, UpdateExpenseDto } from './expenses.dto';
import { liveLink } from './live-link';

/** Statuses in which the owner may still edit, attach receipts, delete or (re)submit. */
export const EDITABLE: ExpenseStatus[] = [ExpenseStatus.DRAFT, ExpenseStatus.SENT_BACK];
/** From here on the claim is settled, so finance may complete its GST details. */
const SETTLED: ExpenseStatus[] = [ExpenseStatus.APPROVED, ExpenseStatus.SCHEDULED, ExpenseStatus.PAID];
/** Roles that see every expense in their company. */
const ORG_WIDE: Role[] = [Role.FINANCE, Role.ADMIN, Role.AUDITOR];

export const LIST_SELECT = {
  id: true,
  expenseDate: true,
  merchant: true,
  amount: true,
  currency: true,
  billedAmount: true,
  billedCurrency: true,
  dayRate: true,
  status: true,
  billable: true,
  submittedAt: true,
  updatedAt: true,
  policyFlags: true,
  category: { select: { id: true, name: true } },
  project: { select: { id: true, code: true, name: true } },
  user: { select: { id: true, name: true } },
  approver: { select: { id: true, name: true } },
  payout: { select: { batch: { select: { payDate: true } } } },
  missingReceiptReason: true,
  report: { select: { id: true, title: true } },
  _count: { select: { receipts: true } },
} satisfies Prisma.ExpenseSelect;

/** A claim as the lists show it. */
export const listItem = ({ payout, policyFlags, dayRate, ...e }: Prisma.ExpenseGetPayload<{ select: typeof LIST_SELECT }>) => ({
  ...e,
  billedNote: billedNote({ ...e, dayRate }),
  // How many spending rules it broke when it was submitted. A draft is checked when it is opened.
  brokenRules: EDITABLE.includes(e.status) ? 0 : breachesOf({ policyFlags }).length,
  expenseDate: toDateString(e.expenseDate),
  expectedPayDate: e.status === ExpenseStatus.SCHEDULED && payout ? toDateString(payout.batch.payDate) : null,
});

const DETAIL_INCLUDE = {
  category: { select: { id: true, name: true, receiptRequiredAbove: true, fields: true } },
  subcategory: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  project: { select: { id: true, code: true, name: true } },
  report: { select: { id: true, title: true } },
  user: { select: { id: true, name: true, email: true } },
  approver: { select: { id: true, name: true } },
  payout: { select: { batch: { select: { id: true, number: true, mode: true, payDate: true } } } },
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
      pendingSince: true,
      escalatedFrom: true,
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

const zero = new Prisma.Decimal(0);

const needsReceipt = (e: { amount: Prisma.Decimal; category: { receiptRequiredAbove: Prisma.Decimal } }, receipts: number) => receipts === 0 && e.amount.gt(e.category.receiptRequiredAbove);
const declarationRefused = (limit: Prisma.Decimal, currency: string) =>
  limit.lte(0) ? 'Your company does not accept claims without their receipt' : `Without its receipt, a claim can be at most ${moneyText(limit, currency)}`;

/** Submitting a report is one transaction, which must stay short. */
export const MAX_IN_REPORT = 50;

/** With one wait for a turn on top, this stays under the 30 seconds the web app's proxy allows. */
const BULK_MAX_MS = 18_000;

@Injectable()
export class ExpensesService {
  private readonly logger = new Logger(ExpensesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly budgets: BudgetsService,
    private readonly rates: RatesService,
  ) {}

  async list(actor: AuthUser, q: ListExpensesQuery) {
    const view: ExpenseView = q.view ?? 'mine';
    const where: Prisma.ExpenseWhereInput = { tenantId: actor.tenantId };

    if (view === 'mine') {
      where.userId = actor.id;
      if (q.status) where.status = q.status;
    } else if (view === 'approvals') {
      where.OR = await this.waitingFor(actor);
      where.status = q.status ?? ExpenseStatus.SUBMITTED;
    } else {
      if (!this.isOrgWide(actor)) throw new ForbiddenException('Only finance, admins and auditors can see this list');
      where.status = q.status ?? { in: [ExpenseStatus.APPROVED, ExpenseStatus.SCHEDULED] };
    }

    if (q.reportId) where.reportId = q.reportId === 'none' ? null : q.reportId;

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
    return {
      items: items.map(listItem),
      total,
    };
  }

  async get(actor: AuthUser, id: string) {
    const expense = await this.prisma.expense.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: DETAIL_INCLUDE,
    });
    const covered = await delegatorsCoveredBy(this.prisma, actor);
    if (!expense || !this.canView(actor, expense, covered)) throw new NotFoundException('Expense not found');

    const steps = expense.approvalSteps.map((s) => ({
      status: s.status,
      approverId: s.approver?.id ?? null,
      decidedById: s.decidedBy?.id ?? null,
      escalatedFrom: s.escalatedFrom,
    }));
    const canDecide =
      expense.status === ExpenseStatus.SUBMITTED &&
      expense.userId !== actor.id &&
      (this.isCurrentApprover(actor, expense)
        ? !hasOtherStep(actor.id, steps)
        : covered.some((d) => d.id === expense.approverId) && !cannotCover(actor.id, steps));
    const { payout, policyFlags, ...claim } = expense;
    const canEdit = expense.userId === actor.id && EDITABLE.includes(expense.status) && actor.roles.some((r) => FILERS.includes(r));
    const payable = this.canPay(actor, expense) && !payout;
    return {
      ...claim,
      expenseDate: toDateString(expense.expenseDate),
      missingDetails: missingDetails(fieldsOf(expense.category), detailsOf(expense)),
      // As things stand now while the owner can still change it, and else as it was submitted.
      breaches: canEdit ? await this.prisma.$transaction((tx) => brokenRules(tx, { ...expense, details: detailsOf(expense) })) : breachesOf({ policyFlags }),
      dayRate: expense.dayRate?.toFixed() ?? null,
      billedNote: billedNote(expense),
      batch: payout && { ...payout.batch, payDate: toDateString(payout.batch.payDate) },
      coveredBy: await this.coveredBy(expense, steps),
      // Only for a waiting claim, and only to people deciding it or who see every budget anyway.
      budgets: expense.status === ExpenseStatus.SUBMITTED && (canDecide || this.isOrgWide(actor)) ? await this.budgets.impact(expense) : [],
      permissions: {
        canEdit,
        // Whether saying why there is no receipt would let it be submitted.
        canDeclareReceipt: canEdit && needsReceipt(expense, expense.receipts.length) && expense.amount.lte(await this.declarationLimit(this.prisma, actor.tenantId)),
        canDecide,
        canSchedule: payable && expense.status === ExpenseStatus.APPROVED,
        canEditGst: this.canPay(actor, expense) && SETTLED.includes(expense.status) && expense.currency === 'INR',
        canPay: payable && (expense.status === ExpenseStatus.APPROVED || expense.status === ExpenseStatus.SCHEDULED),
      },
    };
  }

  /** For the form: what a bill in another currency comes to. */
  async rate(actor: AuthUser, q: RateQuery) {
    const { baseCurrency, timezone } = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { baseCurrency: true, timezone: true } });
    assertExpenseDate(q.date, timezone);
    if (!isCurrency(q.currency) || q.currency === baseCurrency) throw new BadRequestException('Choose another currency than the company\'s own');
    return { rate: (await this.rates.rate(q.currency, baseCurrency, q.date))?.toFixed() ?? null };
  }

  /**
   * The amount in the company's currency: as given, or the bill's at the day's rate. The rate that `before`
   * has for the same currency and day stays, so an edit of something else neither changes the amount nor needs the service.
   */
  private async amounts(baseCurrency: string, date: string, dto: { amount?: number | null; billed?: BilledDto | null }, before?: Expense): Promise<Billed & { amount: Prisma.Decimal }> {
    const given = typeof dto.amount === 'number' ? new Prisma.Decimal(dto.amount.toFixed(2)) : null;
    if (!dto.billed) {
      if (!given) throw new BadRequestException('Enter the amount');
      return { amount: given, billedAmount: null, billedCurrency: null, dayRate: null };
    }
    const { currency } = dto.billed;
    if (!isCurrency(currency)) throw new BadRequestException(`There is no currency ${currency}`);
    if (currency === baseCurrency) throw new BadRequestException(`${currency} is the company's own currency. Enter only the amount`);
    const billedAmount = new Prisma.Decimal(dto.billed.amount.toFixed(3));
    const known = before?.billedCurrency === currency && toDateString(before.expenseDate) === date ? before.dayRate : null;
    const dayRate = known ?? (await this.rates.rate(currency, baseCurrency, date));
    const amount = given ?? (dayRate && convert(billedAmount, dayRate));
    if (!amount) throw new BadRequestException(`There is no exchange rate for ${currency} on this day. Enter the amount in ${baseCurrency} that you paid`);
    if (amount.lt(0.01) || amount.gt(MAX_AMOUNT)) throw new BadRequestException(`This comes to ${moneyText(amount, baseCurrency)}. A claim must be between 0.01 and ${moneyText(MAX_AMOUNT, baseCurrency)}`);
    return { amount, billedAmount, billedCurrency: currency, dayRate };
  }

  /** For the form: the spending rules a claim would break as it is filled in so far. */
  async check(actor: AuthUser, dto: CheckExpenseDto) {
    if (!isRealDate(dto.expenseDate)) throw new BadRequestException('expenseDate is not a real date');
    const { tenantId } = actor;
    const category = await this.prisma.expenseCategory.findFirst({ where: { id: dto.categoryId, tenantId }, select: { fields: true } });
    if (!category) throw new BadRequestException('Category not found');
    const breaches = await this.prisma.$transaction((tx) =>
      brokenRules(tx, {
        id: dto.id,
        tenantId,
        userId: actor.id,
        expenseDate: fromDateString(dto.expenseDate),
        merchant: dto.merchant ?? '',
        amount: new Prisma.Decimal(dto.amount.toFixed(2)),
        categoryId: dto.categoryId,
        subcategoryId: dto.subcategoryId ?? null,
        projectId: dto.projectId ?? null,
        details: usableDetails(fieldsOf(category), dto.details ?? {}),
      }),
    );
    return { breaches };
  }

  async create(actor: AuthUser, dto: CreateExpenseDto) {
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } });
    assertExpenseDate(dto.expenseDate, tenant.timezone);
    const { amount, ...billed } = await this.amounts(tenant.baseCurrency, dto.expenseDate, dto);
    const gst = gstFrom(dto.gst);
    assertGst(gst, amount, tenant);
    await this.assertRefs(actor.tenantId, dto.categoryId, dto.departmentId, dto.projectId);
    const { details } = await this.detailsFor(actor.tenantId, dto.categoryId, dto);

    const owner = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
    const expense = await this.prisma.$transaction(async (tx) => {
      if (dto.reportId) await this.assertReport(tx, actor, dto.reportId);
      const created = await tx.expense.create({
        data: {
          tenantId: actor.tenantId,
          userId: actor.id,
          expenseDate: new Date(`${dto.expenseDate}T00:00:00Z`),
          merchant: dto.merchant,
          description: dto.description || null,
          amount,
          ...billed,
          ...gst,
          currency: tenant.baseCurrency,
          categoryId: dto.categoryId,
          subcategoryId: dto.subcategoryId,
          details: details ?? {},
          departmentId: dto.departmentId ?? owner.departmentId,
          projectId: dto.projectId,
          reportId: dto.reportId,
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
    const tenant = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } });
    if (dto.expenseDate) assertExpenseDate(dto.expenseDate, tenant.timezone);
    const given = typeof dto.amount === 'number' ? new Prisma.Decimal(dto.amount.toFixed(2)) : undefined;
    const date = dto.expenseDate ?? toDateString(expense.expenseDate);
    let amount = given;
    let billed: Billed | undefined;
    if (dto.billed === null) billed = { billedAmount: null, billedCurrency: null, dayRate: null };
    else if (dto.billed) ({ amount, ...billed } = await this.amounts(tenant.baseCurrency, date, dto, expense));
    else if (expense.billedAmount && expense.billedCurrency && date !== toDateString(expense.expenseDate)) {
      // Another day has another rate. The amount follows it, unless it was entered by hand.
      const byRate = expense.dayRate !== null && expense.amount.eq(convert(expense.billedAmount, expense.dayRate));
      ({ amount, ...billed } = await this.amounts(tenant.baseCurrency, date, {
        amount: dto.amount ?? (byRate ? null : expense.amount.toNumber()),
        billed: { currency: expense.billedCurrency, amount: expense.billedAmount.toNumber() },
      }));
    }
    const gst = dto.gst === undefined ? undefined : gstFrom(dto.gst);
    // Also when only the amount changes, because the GST is part of it.
    if (gst || amount) assertGst(gst ?? expense, amount ?? expense.amount, tenant);
    // A project closed after the expense was filed stays valid on that expense.
    await this.assertRefs(
      actor.tenantId,
      dto.categoryId === expense.categoryId ? undefined : dto.categoryId,
      dto.departmentId,
      dto.projectId === expense.projectId ? undefined : dto.projectId,
    );
    const recategorized = dto.categoryId !== undefined && dto.categoryId !== expense.categoryId;
    const { details } = await this.detailsFor(actor.tenantId, dto.categoryId ?? expense.categoryId, dto, recategorized ? undefined : expense);
    const subcategoryId = dto.subcategoryId ?? (recategorized ? null : dto.subcategoryId);
    // The person declared the receipt of one purchase missing. Another amount, day or merchant is another purchase.
    const undeclared =
      expense.missingReceiptReason !== null &&
      (recategorized ||
        (amount !== undefined && !amount.eq(expense.amount)) ||
        (billed !== undefined && (billed.billedCurrency !== expense.billedCurrency || !(billed.billedAmount ?? zero).eq(expense.billedAmount ?? zero))) ||
        (dto.merchant !== undefined && dto.merchant !== expense.merchant) ||
        (dto.expenseDate !== undefined && dto.expenseDate !== toDateString(expense.expenseDate)));

    await this.prisma.$transaction(async (tx) => {
      const added = !!dto.reportId && dto.reportId !== expense.reportId;
      if (added) await this.assertReport(tx, actor, dto.reportId!);
      const res = await tx.expense.updateMany({
        where: {
          id,
          tenantId: actor.tenantId,
          userId: actor.id,
          status: { in: EDITABLE },
          // The half of the GST check that was read before this must still be what is stored.
          ...(amount && !gst && { cgst: expense.cgst, sgst: expense.sgst, igst: expense.igst }),
          ...(gst && !amount && { amount: expense.amount }),
          // The rate is of the day, the bill and the amount that were read before this.
          ...((billed || expense.billedCurrency !== null) && { updatedAt: expense.updatedAt }),
          // The details and sub-category were checked against this category.
          categoryId: expense.categoryId,
        },
        data: {
          expenseDate: dto.expenseDate ? new Date(`${dto.expenseDate}T00:00:00Z`) : undefined,
          merchant: dto.merchant,
          description: dto.description === undefined ? undefined : dto.description || null,
          amount,
          ...billed,
          ...gst,
          categoryId: dto.categoryId,
          subcategoryId,
          details: details ?? (recategorized ? {} : undefined),
          departmentId: dto.departmentId,
          projectId: dto.projectId,
          reportId: dto.reportId,
          billable: dto.billable,
          paymentMode: dto.paymentMode,
          missingReceiptReason: undeclared ? null : undefined,
        },
      });
      if (res.count !== 1) throw new ConflictException('This expense was changed or submitted a moment ago. Open it again to see how it stands');
      const notes = [
        undeclared && 'The missing-receipt declaration no longer applies',
        // Without its title: whoever approves the claim later may not be allowed to see that report. The audit log has it.
        added && 'Put in an expense report',
        dto.reportId === null && expense.reportId !== null && 'Taken out of its expense report',
      ].filter(Boolean);
      await this.log(tx, actor, id, ExpenseAction.UPDATED, expense.status, expense.status, notes.join('\n') || undefined);
    });
    return this.get(actor, id);
  }

  /** Says why there is no receipt, so that a small claim can go without one. Null takes it back. */
  async declareMissingReceipt(actor: AuthUser, id: string, reason: string | null) {
    await this.ownedEditable(actor, id);
    await serializable(this.prisma, async (tx) => {
      const expense = await tx.expense.findFirst({
        where: { id, tenantId: actor.tenantId, userId: actor.id, status: { in: EDITABLE } },
        include: { category: { select: { receiptRequiredAbove: true } }, _count: { select: { receipts: true } } },
      });
      if (!expense) throw new ConflictException('This expense is locked because it has been submitted');
      if (reason !== null) {
        if (!needsReceipt(expense, expense._count.receipts)) throw new BadRequestException('This claim does not need a reason: it has a receipt or is small enough to go without');
        const limit = await this.declarationLimit(tx, actor.tenantId);
        if (expense.amount.gt(limit)) throw new BadRequestException(declarationRefused(limit, expense.currency));
      }
      if (reason === expense.missingReceiptReason) return;
      await tx.expense.update({ where: { id }, data: { missingReceiptReason: reason } });
      await this.log(tx, actor, id, ExpenseAction.UPDATED, expense.status, expense.status, reason === null ? 'Took back the missing-receipt declaration' : `Declared the receipt missing: ${reason}`);
    });
    return this.get(actor, id);
  }

  private async declarationLimit(db: Pick<Tx, 'tenant'>, tenantId: string): Promise<Prisma.Decimal> {
    return (await db.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { receiptDeclarationUpTo: true } })).receiptDeclarationUpTo;
  }

  /**
   * Finance completes or corrects the GST details of a settled claim, from its receipt. What is paid
   * and which budget it counts towards stay the same, and the history keeps what it was before.
   */
  async updateGst(actor: AuthUser, id: string, dto: GstDto) {
    const gst = gstFrom(dto);
    await this.prisma.$transaction(async (tx) => {
      const expense = await tx.expense.findFirst({ where: { id, tenantId: actor.tenantId }, include: { tenant: { select: { baseCurrency: true, gstin: true } } } });
      if (!expense || !this.isOrgWide(actor)) throw new NotFoundException('Expense not found');
      if (!this.canPay(actor, expense)) throw new ForbiddenException('Someone else in finance must change the GST details of your own claim');
      if (!SETTLED.includes(expense.status)) throw new ConflictException('GST details can be changed here once the claim is approved');
      assertGst(gst, expense.amount, expense.tenant);
      const [before, after] = [gstText(expense), gstText(gst)];
      if (before === after) return;
      const res = await tx.expense.updateMany({ where: { id, tenantId: actor.tenantId, status: expense.status, updatedAt: expense.updatedAt }, data: gst });
      if (res.count !== 1) throw new ConflictException('This expense was changed a moment ago. Open it again and retry');
      await this.log(tx, actor, id, ExpenseAction.UPDATED, expense.status, expense.status, `GST details: ${after}. Before: ${before}.`);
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
    await serializable(this.prisma, (tx) => this.submitIn(tx, actor, id));
    await this.notifications.expenseChanged(actor, id, ExpenseAction.SUBMITTED);
    return this.get(actor, id);
  }

  /** For use in a serializable transaction. Refuses before it writes anything. */
  async submitIn(tx: Tx, actor: AuthUser, id: string): Promise<void> {
    const expense = await tx.expense.findFirst({
      where: { id, tenantId: actor.tenantId, userId: actor.id },
      include: { category: true, user: { select: { departmentId: true, status: true } }, _count: { select: { receipts: true } } },
    });
    if (!expense) throw new NotFoundException('Expense not found');
    if (expense.user.status !== UserStatus.ACTIVE) throw new ForbiddenException('Your account is no longer active');
    if (!EDITABLE.includes(expense.status)) {
      throw new ConflictException('This expense is locked because it has been submitted');
    }
    const { category } = expense;
    // A reason that is not needed any more goes, so nobody reads that a claim lacks something it has.
    const missingReceiptReason = needsReceipt(expense, expense._count.receipts) ? expense.missingReceiptReason : null;
    if (needsReceipt(expense, expense._count.receipts)) {
      const limit = await this.declarationLimit(tx, actor.tenantId);
      if (missingReceiptReason === null) {
        throw new BadRequestException(
          `A receipt is required for ${category.name} expenses above ${category.receiptRequiredAbove.toFixed(2)}${expense.amount.lte(limit) ? '. If it is lost, say why on the claim' : ''}`,
        );
      }
      // The amount or the company's limit changed since.
      if (expense.amount.gt(limit)) throw new BadRequestException(declarationRefused(limit, expense.currency));
    }
    const missing = missingDetails(fieldsOf(category), detailsOf(expense));
    if (missing.length > 0) throw new BadRequestException(`Fill in before submitting: ${missing.join(', ')}`);
    const breaches = await brokenRules(tx, { ...expense, details: detailsOf(expense) });
    const blocking = breaches.filter((b) => b.effect === PolicyEffect.BLOCK);
    if (blocking.length > 0) throw new BadRequestException(`This claim breaks a spending rule, so it cannot be submitted. ${blocking.map((b) => b.message).join(' ')}`);
    // Fixed here, so a claim cannot leave its department's budget by clearing the department.
    const departmentId = expense.departmentId ?? expense.user.departmentId;
    const over = await budgetsOver(tx, { ...expense, departmentId });
    assertNotBlocked(over);
    const chain = await buildChain(tx, { ...expense, departmentId });
    await addFinanceReview(tx, expense, chain, { over: needsFinance(over), breaches: needsSignOff(breaches) });
    const now = new Date();
    // A resubmitted claim gets a fresh chain; earlier rounds stay in the history.
    await tx.expenseApproval.deleteMany({ where: { expenseId: id, tenantId: actor.tenantId } });
    await tx.expenseApproval.createMany({
      data: chain.steps.map((step) => ({
        ...step,
        tenantId: actor.tenantId,
        expenseId: id,
        pendingSince: step === chain.first ? now : null,
      })),
    });
    await tx.expense.update({
      where: { id },
      data: {
        status: ExpenseStatus.SUBMITTED,
        departmentId,
        approverId: chain.first.approverId,
        awaitingRole: chain.first.awaitingRole,
        currentStep: chain.first.position,
        submittedAt: now,
        decidedAt: null,
        policyFlags: breaches as unknown as Prisma.InputJsonValue,
        missingReceiptReason,
      },
    });
    const routed = chain.ruleName
      ? `Routed by the "${chain.ruleName}" rule: ${chain.steps
          .filter((step) => step.status !== ApprovalStepStatus.SKIPPED)
          .map((step) => step.label)
          .join(' → ')}`
      : undefined;
    const overBudget = over.length > 0 ? `Over the ${budgetNames(over)} budget` : undefined;
    const broken = breaches.length > 0 ? `Breaks ${breaches.length === 1 ? 'a spending rule' : `${breaches.length} spending rules`}: ${breaches.map((b) => b.message).join(' ')}` : undefined;
    const noReceipt = missingReceiptReason && `No receipt: ${missingReceiptReason}`;
    const note = billedNote(expense);
    const notes = [routed, overBudget, broken, noReceipt, note?.look ? note.text : undefined].filter(Boolean).join('\n') || undefined;
    await this.log(tx, actor, id, ExpenseAction.SUBMITTED, expense.status, ExpenseStatus.SUBMITTED, notes);
  }

  async approve(actor: AuthUser, id: string, comment?: string) {
    await this.decide(actor, id, ExpenseStatus.APPROVED, ExpenseAction.APPROVED, comment);
    return this.get(actor, id);
  }

  /**
   * Approves several claims, one after another, each with the same checks, history and
   * notifications as approving it alone. One that cannot be approved does not stop the rest, but
   * the rest are left alone once time runs out, so the caller gets an answer before the web app
   * gives up on the request.
   */
  async bulkApprove(actor: AuthUser, dto: BulkApproveDto) {
    const approved: string[] = [];
    const failed: { id: string; reason: string }[] = [];
    const stopAt = Date.now() + BULK_MAX_MS;
    let stopped = false;
    for (const item of dto.items) {
      if (stopped || Date.now() > stopAt) {
        failed.push({ id: item.id, reason: 'Not tried, because the others took too long. Please try again.' });
        continue;
      }
      try {
        await this.decide(actor, item.id, ExpenseStatus.APPROVED, ExpenseAction.APPROVED, dto.comment, { submittedAt: new Date(item.submittedAt) });
        approved.push(item.id);
      } catch (e) {
        // The others would wait as long.
        stopped = e instanceof QueueTimeout;
        if (!(e instanceof HttpException)) this.logger.error(`Bulk approval of expense ${item.id} failed: ${String(e)}`);
        failed.push({ id: item.id, reason: e instanceof HttpException ? e.message : 'Something went wrong. Please try again.' });
      }
    }
    return { approved, failed };
  }

  /** Approves with the link in an email or a notification: only the step and submission it was about. */
  approveByLink(actor: AuthUser, id: string, link: { id: string; submittedAt: Date; position: number; pushDeviceId: string | null }): Promise<void> {
    return this.decide(actor, id, ExpenseStatus.APPROVED, ExpenseAction.APPROVED, undefined, {
      submittedAt: link.submittedAt,
      position: link.position,
      linkId: link.id,
      via: link.pushDeviceId ? 'a notification' : 'an email link',
    });
  }

  async reject(actor: AuthUser, id: string, comment: string) {
    await this.decide(actor, id, ExpenseStatus.REJECTED, ExpenseAction.REJECTED, comment);
    return this.get(actor, id);
  }

  async sendBack(actor: AuthUser, id: string, comment: string) {
    await this.decide(actor, id, ExpenseStatus.SENT_BACK, ExpenseAction.SENT_BACK, comment);
    return this.get(actor, id);
  }

  async schedule(actor: AuthUser, id: string, comment?: string) {
    await this.assertPayableAlone(actor, id);
    await this.transition(actor, id, {
      from: [ExpenseStatus.APPROVED],
      to: ExpenseStatus.SCHEDULED,
      action: ExpenseAction.SCHEDULED,
      comment,
      guard: { payoutId: null },
    });
    return this.get(actor, id);
  }

  async pay(actor: AuthUser, id: string, dto: PayDto) {
    await this.assertPayableAlone(actor, id);
    await this.transition(actor, id, {
      from: [ExpenseStatus.APPROVED, ExpenseStatus.SCHEDULED],
      to: ExpenseStatus.PAID,
      action: ExpenseAction.PAID,
      comment: dto.comment ? `${dto.comment} (ref: ${dto.paymentReference})` : `Payment reference: ${dto.paymentReference}`,
      guard: { payoutId: null },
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
    const covered = await delegatorsCoveredBy(this.prisma, actor);
    if (!expense || !this.canView(actor, expense, covered)) throw new NotFoundException('Expense not found');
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
   * Records the decision of the current approver, or of the person covering for them while they
   * are away. Approving moves the claim to the next step, or approves it when no step is left. Rejecting or sending back at any step ends the chain.
   * The update is compare-and-set on the step, approver and submission, so two decisions cannot
   * both land. `seen` is what the caller was looking at when they decided away from the claim's own
   * page: a claim resubmitted or moved on since then is refused.
   */
  private async decide(
    actor: AuthUser,
    id: string,
    to: ExpenseStatus,
    action: ExpenseAction,
    comment?: string,
    seen?: { submittedAt: Date; position?: number; linkId?: string; via?: 'a notification' | 'an email link' },
  ): Promise<void> {
    const expense = await this.prisma.expense.findFirst({ where: { id, tenantId: actor.tenantId } });
    const covered = await delegatorsCoveredBy(this.prisma, actor);
    if (!expense || !this.canView(actor, expense, covered)) throw new NotFoundException('Expense not found');
    if (expense.userId === actor.id) throw new ForbiddenException('You cannot approve or reject your own expense');
    if (expense.status !== ExpenseStatus.SUBMITTED) {
      throw new ConflictException(`This expense is ${humanStatus(expense.status)} and cannot be changed this way`);
    }
    const ownStep = this.isCurrentApprover(actor, expense);
    if ((!ownStep && !covered.some((d) => d.id === expense.approverId)) || expense.currentStep === null) {
      throw new ForbiddenException('This expense is not waiting for your approval');
    }
    if (seen && expense.submittedAt?.getTime() !== seen.submittedAt.getTime()) {
      throw new ConflictException(
        `This expense was changed and submitted again since ${seen.linkId ? 'you were asked' : 'you loaded the list'}. Open it to review it.`,
      );
    }
    const at = expense.currentStep;
    if (seen?.position !== undefined && seen.position !== at) {
      throw new ConflictException('This expense has moved to another step since you were asked. Open it to review it.');
    }
    let finished = false;

    // Serializable, so a deactivation moving the next step cannot interleave with this decision.
    await serializable(this.prisma, async (tx) => {
      // The caller's access is read again here: a bulk approval runs long enough for an admin to
      // deactivate them or take away a role partway through.
      const me = await tx.user.findFirst({ where: { id: actor.id, tenantId: actor.tenantId, status: UserStatus.ACTIVE }, select: { roles: true } });
      if (!me) throw new ForbiddenException('Your account is no longer active');
      if (seen?.linkId && !(await liveLink(tx, actor.tenantId, seen.linkId))) {
        throw new ForbiddenException('This approval link no longer works. Sign in to see what is waiting for you.');
      }
      if (ownStep && !this.isCurrentApprover({ ...actor, roles: me.roles }, expense)) {
        throw new ForbiddenException('This expense is not waiting for your approval');
      }
      const steps = await tx.expenseApproval.findMany({ where: { expenseId: id, tenantId: actor.tenantId }, orderBy: { position: 'asc' } });
      const current = steps.find((step) => step.position === at);
      // No longer pending when the same decision landed a moment ago, as when a button is pressed twice.
      if (current?.status !== ApprovalStepStatus.PENDING) throw new ConflictException('This expense was changed by someone else. Reload and try again.');
      if (hasOtherStep(actor.id, steps)) {
        throw new ForbiddenException('You approve another step of this claim, so someone else must decide this one');
      }
      const onBehalfOf = ownStep ? undefined : await this.assertCanCover(tx, actor, expense, steps, to);
      let next = to === ExpenseStatus.APPROVED ? steps.find((step) => step.position > at && step.status === ApprovalStepStatus.WAITING) : undefined;
      const inFinance = me.roles.includes(Role.FINANCE);
      const fromNotification = seen?.via === 'a notification';
      const over = to === ExpenseStatus.APPROVED && (!next || inFinance || fromNotification) ? await budgetsOver(tx, expense) : [];
      // It had room when the notification was sent, and a notification cannot say that it no longer does.
      if (fromNotification && over.length > 0) throw new ConflictException('This claim now goes over a budget. Open it to review it.');
      const extra = needsFinance(over);
      // Finance approving a claim that is over budget is the extra approval such a budget asks for.
      const signedOff = inFinance ? extra.map((b) => b.id) : [];
      let sentToFinance = false;
      let forRule = false;
      const toSignOff = to === ExpenseStatus.APPROVED ? needsSignOff(breachesOf(expense)) : [];
      if (toSignOff.length > 0 && inFinance && seen) {
        throw new ConflictException('This claim breaks a spending rule that finance signs off. Open it to approve it.');
      }
      if (signedOff.length > 0 && seen) {
        throw new ConflictException(`This claim goes over the ${budgetNames(extra)} budget. Open it to approve it.`);
      }
      if (to === ExpenseStatus.APPROVED && !next) {
        assertNotBlocked(over);
        // Approving one budget's overrun says nothing about another that filled up since.
        const cleared = new Set([...signedOff, ...steps.filter((step) => step.status === ApprovalStepStatus.APPROVED).flatMap((step) => step.overBudgetIds)]);
        const open = extra.filter((b) => !cleared.has(b.id));
        // The step for a spending rule can have left finance since: handed on when it waited too long, or decided by a stand-in.
        const finance = toSignOff.length > 0 && !inFinance ? await activeFinanceIds(tx, actor.tenantId) : [];
        const byFinance = inFinance || steps.some((step) => step.status === ApprovalStepStatus.APPROVED && (step.awaitingRole === Role.FINANCE || finance.includes(step.decidedById!)));
        const reasons: Reasons = { over: open, breaches: byFinance ? [] : toSignOff };
        if (reasons.over.length + reasons.breaches.length > 0) {
          next = await this.addFinanceStep(tx, actor, expense, steps, current.id, reasons);
          sentToFinance = true;
          forRule = reasons.breaches.length > 0;
        }
      }
      const finalStatus = next ? ExpenseStatus.SUBMITTED : to;

      const res = await tx.expense.updateMany({
        where: {
          id,
          tenantId: actor.tenantId,
          status: ExpenseStatus.SUBMITTED,
          currentStep: at,
          approverId: expense.approverId,
          awaitingRole: expense.awaitingRole,
          submittedAt: expense.submittedAt,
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
        data: { status: stepStatus, decidedById: actor.id, decidedAt: new Date(), note: comment ?? null, overBudgetIds: signedOff },
      });
      if (next) await tx.expenseApproval.update({ where: { id: next.id }, data: { status: ApprovalStepStatus.PENDING, pendingSince: new Date() } });

      const counted = steps.filter((step) => step.status !== ApprovalStepStatus.SKIPPED);
      const stepNo = counted.findIndex((step) => step.id === current.id) + 1;
      const where = [
        counted.length > 1 && `${current.label}, step ${stepNo} of ${counted.length}`,
        onBehalfOf && `on behalf of ${onBehalfOf}`,
      ]
        .filter(Boolean)
        .join(', ');
      const budgetNote = over.length > 0 && `Over the ${budgetNames(over)} budget${sentToFinance && needsFinance(over).length > 0 ? ', so finance must approve it too' : ''}`;
      const text = [[where, comment].filter(Boolean).join(': '), seen?.via && `Approved from ${seen.via}`, budgetNote, forRule && 'Breaks a spending rule, so finance must approve it too'].filter(Boolean).join('\n') || undefined;
      await this.log(tx, actor, id, action, ExpenseStatus.SUBMITTED, finalStatus, text);
      finished = finalStatus === ExpenseStatus.APPROVED;
    });
    await this.notifications.expenseChanged(actor, id, action, comment);
    if (finished) await this.budgets.claimApproved(actor.tenantId, id);
  }

  /**
   * Adds a finance step to a claim whose last approver is not in finance, when the budget filled
   * up after it was submitted or a spending rule still needs finance. Refused if nobody in finance could take it.
   */
  private async addFinanceStep(
    tx: Tx,
    actor: AuthUser,
    expense: { id: string; userId: string },
    steps: (CoverageStep & { id: string; position: number })[],
    currentId: string,
    reasons: Reasons,
  ) {
    const step = { ...financeStep(steps, reasons), status: ApprovalStepStatus.WAITING };
    const after = steps.map((s) => (s.id === currentId ? { ...s, status: ApprovalStepStatus.APPROVED, decidedById: actor.id } : s));
    const claim = { userId: expense.userId, steps: [...after, { ...step, decidedById: null }] };
    if (!chainCanFinish(claim, await activeFinanceIds(tx, actor.tenantId))) throw nobodyInFinanceNow(reasons);
    return tx.expenseApproval.create({ data: { ...step, tenantId: actor.tenantId, expenseId: expense.id } });
  }

  /**
   * Checks, inside the decision's transaction, that the caller is still covering for the current
   * approver and may act on this claim. Returns the name of the person they act for.
   */
  private async assertCanCover(
    tx: Tx,
    actor: AuthUser,
    expense: { userId: string; approverId: string | null; currentStep: number | null },
    steps: (CoverageStep & StepParty & { position: number })[],
    to: ExpenseStatus,
  ): Promise<string> {
    const delegator = (await delegatorsCoveredBy(tx, actor)).find((d) => d.id === expense.approverId);
    if (!delegator) throw new ForbiddenException('This expense is not waiting for your approval');
    if (cannotCover(actor.id, steps)) {
      throw new ForbiddenException(`This claim moved on from you to ${delegator.name}, so you cannot also decide it for them`);
    }
    // Approving uses up this person for the claim; later finance steps must still have someone.
    if (to === ExpenseStatus.APPROVED) {
      const after = steps.map((s) =>
        s.position === expense.currentStep ? { ...s, status: ApprovalStepStatus.APPROVED, decidedById: actor.id } : s,
      );
      if (!chainCanFinish({ userId: expense.userId, steps: after }, await activeFinanceIds(tx, actor.tenantId))) {
        throw new ForbiddenException(
          `You are needed for a finance step of this claim that nobody else could approve, so you cannot also approve it for ${delegator.name}`,
        );
      }
    }
    return delegator.name;
  }

  /** Who can decide a waiting claim while its approver is away, if anyone; shown on the claim. */
  private async coveredBy(expense: { tenantId: string; userId: string; status: ExpenseStatus; approverId: string | null }, steps: StepParty[]) {
    if (expense.status !== ExpenseStatus.SUBMITTED || !expense.approverId) return null;
    const row = await this.prisma.delegation.findFirst({
      where: { ...(await inForceToday(this.prisma, expense.tenantId)), delegatorId: expense.approverId },
      select: { endDate: true, delegate: { select: { id: true, name: true } } },
    });
    if (!row || row.delegate.id === expense.userId || cannotCover(row.delegate.id, steps)) return null;
    return { ...row.delegate, until: toDateString(row.endDate) };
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

  /** Not the caller's own claim, and not one that a payment batch is paying. */
  private async assertPayableAlone(actor: AuthUser, id: string) {
    const expense = await this.prisma.expense.findFirst({
      where: { id, tenantId: actor.tenantId },
      include: { payout: { select: { batch: { select: { number: true } } } } },
    });
    if (!expense) throw new NotFoundException('Expense not found');
    if (expense.userId === actor.id) throw new ForbiddenException('You cannot process payment for your own expense');
    if (expense.payout) throw new ConflictException(`This expense is in payment batch ${expense.payout.batch.number}`);
  }

  private canPay(actor: AuthUser, expense: { userId: string }) {
    return (actor.roles.includes(Role.FINANCE) || actor.roles.includes(Role.ADMIN)) && expense.userId !== actor.id;
  }

  isOrgWide(actor: AuthUser) {
    return actor.roles.some((r) => ORG_WIDE.includes(r));
  }

  private canView(
    actor: AuthUser,
    expense: { userId: string; approverId: string | null; status: ExpenseStatus; events?: { actorId?: string | null; actor?: { id: string } | null }[] },
    covered: { id: string }[] = [],
  ) {
    if (expense.userId === actor.id || expense.approverId === actor.id || this.isOrgWide(actor)) return true;
    // Covering for the approver: only while the claim is waiting on them.
    if (expense.status === ExpenseStatus.SUBMITTED && covered.some((d) => d.id === expense.approverId)) return true;
    // Someone who acted on it earlier (a past approver) keeps read access.
    return (expense.events ?? []).some((e) => (e.actorId ?? e.actor?.id) === actor.id);
  }

  /** Checks the sub-category and the category's own fields. `current` is the claim when it stays in its category. */
  private async detailsFor(
    tenantId: string,
    categoryId: string,
    dto: { subcategoryId?: string | null; details?: Record<string, unknown> },
    current?: { subcategoryId: string | null; details: Prisma.JsonValue },
  ): Promise<{ details?: Details }> {
    // One that went out of use stays valid on a claim that has it.
    if (dto.subcategoryId && dto.subcategoryId !== current?.subcategoryId) {
      const found = await this.prisma.expenseSubcategory.count({ where: { id: dto.subcategoryId, tenantId, categoryId, active: true } });
      if (found === 0) throw new BadRequestException('Choose a sub-category of this category');
    }
    if (!dto.details) return {};
    const fields = fieldsOf(await this.prisma.expenseCategory.findFirstOrThrow({ where: { id: categoryId, tenantId }, select: { fields: true } }));
    const stored = current ? detailsOf(current) : {};
    const details = checkDetails(fields, dto.details, stored);
    // The form does not show answers to fields that went out of use, so it cannot clear them either.
    const kept = fields.filter((f) => !f.active && stored[f.key] !== undefined).map((f) => [f.key, stored[f.key]]);
    return { details: { ...(Object.fromEntries(kept) as Details), ...details } };
  }

  /** Their own report, with room for `adding` more claims. It cannot be deleted before this transaction ends. */
  async assertReport(tx: Tx, actor: AuthUser, reportId: string, adding = 1): Promise<void> {
    await tx.$queryRaw`SELECT 1 FROM "ExpenseReport" WHERE "id" = ${reportId}::uuid AND "tenantId" = ${actor.tenantId}::uuid FOR KEY SHARE`;
    const report = await tx.expenseReport.findFirst({ where: { id: reportId, tenantId: actor.tenantId, userId: actor.id }, select: { _count: { select: { expenses: true } } } });
    if (!report) throw new BadRequestException('Expense report not found');
    if (report._count.expenses + adding > MAX_IN_REPORT) throw new BadRequestException(`An expense report holds at most ${MAX_IN_REPORT} claims`);
  }

  /** Claims this person may decide, as alternatives for a filter that also asks for the status. */
  async waitingFor(actor: AuthUser): Promise<Prisma.ExpenseWhereInput[]> {
    // Waiting on me by name, on a role I hold (a finance step), or on someone I am covering
    // for. Never my own claims.
    const covered = await delegatorsCoveredBy(this.prisma, actor);
    return [
      { approverId: actor.id },
      {
        status: ExpenseStatus.SUBMITTED,
        userId: { not: actor.id },
        OR: [{ awaitingRole: { in: actor.roles } }, { approverId: { in: covered.map((d) => d.id) } }],
        // The same rule as hasOtherStep() and cannotCover(); role steps are never escalated.
        approvalSteps: {
          none: {
            OR: [
              { decidedById: actor.id, status: ApprovalStepStatus.APPROVED },
              { approverId: actor.id, status: ApprovalStepStatus.WAITING },
              { escalatedFrom: { has: actor.id }, status: ApprovalStepStatus.PENDING },
            ],
          },
        },
      },
    ];
  }

  /** What canView() allows, as a filter. */
  async visibleTo(actor: AuthUser): Promise<Prisma.ExpenseWhereInput> {
    if (this.isOrgWide(actor)) return { tenantId: actor.tenantId };
    const covered = await delegatorsCoveredBy(this.prisma, actor);
    return {
      tenantId: actor.tenantId,
      OR: [
        { userId: actor.id },
        { approverId: actor.id },
        { status: ExpenseStatus.SUBMITTED, approverId: { in: covered.map((d) => d.id) } },
        { events: { some: { actorId: actor.id } } },
      ],
    };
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

/** Rejects impossible dates (2026-02-30) and dates after today in the company's time zone. */
function assertExpenseDate(date: string, timezone: string) {
  if (!isRealDate(date)) throw new BadRequestException('expenseDate is not a real date');
  if (date > todayIn(timezone)) throw new BadRequestException('An expense cannot be dated in the future');
}

function humanStatus(s: ExpenseStatus): string {
  return s.toLowerCase().replace('_', ' ');
}

function gstFrom(dto: GstDto | null | undefined): GstDetails {
  const tax = (value?: number | null) => new Prisma.Decimal((value ?? 0).toFixed(2));
  return { supplierGstin: dto?.supplierGstin ?? null, invoiceNumber: dto?.invoiceNumber ?? null, cgst: tax(dto?.cgst), sgst: tax(dto?.sgst), igst: tax(dto?.igst) };
}

function gstText(g: GstDetails): string {
  const parts = [
    g.supplierGstin && `supplier ${g.supplierGstin}`,
    g.invoiceNumber && `invoice ${g.invoiceNumber}`,
    ...(['cgst', 'sgst', 'igst'] as const).map((tax) => g[tax].gt(0) && `${tax.toUpperCase()} ${g[tax].toFixed(2)}`),
  ].filter(Boolean);
  return parts.join(', ') || 'none';
}
