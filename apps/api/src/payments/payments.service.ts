import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { ExpenseAction, ExpenseStatus, PaymentBatchStatus, PaymentMode, PayoutMode, Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { fromDateString, isRealDate, toDateString, todayIn } from '../common/dates';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { BankFileService } from './bank-file.service';
import { CreateBatchDto, ListBatchesQuery, PayBatchDto, UpdateBatchDto } from './payments.dto';

type Tx = Prisma.TransactionClient;

/** The queue shows the claims that have waited longest, up to this many. */
const QUEUE_LIMIT = 1000;
/** A full batch touches hundreds of rows, more than the default five seconds may allow. */
const TX = { timeout: 30_000 };

/** Approved and not being paid by a batch already. Scheduled on its own still counts. */
/** Approved, and neither paid nor in a batch. */
export const UNPAID = { status: { in: [ExpenseStatus.APPROVED, ExpenseStatus.SCHEDULED] }, payoutId: null } satisfies Prisma.ExpenseWhereInput;

const MODE_LABEL: Record<PayoutMode, string> = { NEFT: 'NEFT', IMPS: 'IMPS', UPI: 'UPI', CHEQUE: 'cheque', PAYROLL: 'payroll' };

const BATCH_SELECT = {
  id: true,
  number: true,
  mode: true,
  status: true,
  payDate: true,
  total: true,
  currency: true,
  reference: true,
  createdAt: true,
  paidAt: true,
  cancelledAt: true,
  createdBy: { select: { id: true, name: true } },
  paidBy: { select: { id: true, name: true } },
} satisfies Prisma.PaymentBatchSelect;

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly bankFiles: BankFileService,
  ) {}

  async queue(actor: AuthUser) {
    const base = { tenantId: actor.tenantId, ...UNPAID } satisfies Prisma.ExpenseWhereInput;
    const where = { ...base, paymentMode: { not: PaymentMode.CORPORATE_CARD } } satisfies Prisma.ExpenseWhereInput;
    return this.prisma.$transaction(async (tx) => {
      const claims = await tx.expense.findMany({
        where,
        select: {
          id: true,
          expenseDate: true,
          merchant: true,
          amount: true,
          currency: true,
          decidedAt: true,
          category: { select: { id: true, name: true } },
          user: { select: { id: true, name: true, employeeCode: true, status: true, bankAccount: { select: { id: true } } } },
        },
        orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }],
        take: QUEUE_LIMIT,
      });
      type Owner = Omit<(typeof claims)[number]['user'], 'bankAccount'> & { hasBankDetails: boolean };
      type Group = { user: Owner; own: boolean; total: Prisma.Decimal; currency: string; claims: unknown[] };
      const groups = new Map<string, Group>();
      for (const { user, ...claim } of claims) {
        const { bankAccount, ...owner } = user;
        const group = groups.get(user.id) ?? { user: { ...owner, hasBankDetails: bankAccount !== null }, own: user.id === actor.id, total: new Prisma.Decimal(0), currency: claim.currency, claims: [] };
        group.total = group.total.add(claim.amount);
        group.claims.push({ ...claim, expenseDate: toDateString(claim.expenseDate) });
        groups.set(user.id, group);
      }
      return {
        groups: [...groups.values()].sort((a, b) => a.user.name.localeCompare(b.user.name)),
        shown: claims.length,
        // Whether missing bank details matter to this company.
        bankFiles: (await tx.bankFileSetup.count({ where: { tenantId: actor.tenantId } })) > 0,
        total: await tx.expense.count({ where }),
        corporateCard: await tx.expense.count({ where: { ...base, paymentMode: PaymentMode.CORPORATE_CARD } }),
      };
    });
  }

  async list(actor: AuthUser, q: ListBatchesQuery) {
    const where: Prisma.PaymentBatchWhereInput = { tenantId: actor.tenantId, status: q.status };
    return this.prisma.$transaction(async (tx) => {
      const items = await tx.paymentBatch.findMany({
        where,
        select: { ...BATCH_SELECT, _count: { select: { payouts: true } } },
        orderBy: { number: 'desc' },
        take: q.limit ?? 50,
        skip: q.offset ?? 0,
      });
      return {
        items: items.map(({ _count, ...b }) => ({ ...b, payDate: toDateString(b.payDate), people: _count.payouts })),
        total: await tx.paymentBatch.count({ where }),
      };
    });
  }

  async get(actor: AuthUser, id: string) {
    const batch = await this.prisma.paymentBatch.findFirst({
      where: { id, tenantId: actor.tenantId },
      select: {
        ...BATCH_SELECT,
        payouts: {
          select: {
            id: true,
            amount: true,
            reference: true,
            user: { select: { id: true, name: true, employeeCode: true, bankAccount: { select: { updatedAt: true } } } },
            expenses: { select: { id: true, merchant: true, expenseDate: true, amount: true }, orderBy: { expenseDate: 'asc' } },
          },
          orderBy: { user: { name: 'asc' } },
        },
        files: {
          select: { id: true, createdAt: true, people: true, total: true, createdBy: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!batch) throw new NotFoundException('Payment batch not found');
    const setup = await this.prisma.bankFileSetup.findFirst({
      where: { tenantId: actor.tenantId },
      select: { updatedAt: true, updatedBy: { select: { id: true, name: true } } },
    });
    return {
      ...batch,
      payDate: toDateString(batch.payDate),
      payouts: batch.payouts.map(({ user: { bankAccount, ...user }, ...p }) => ({
        ...p,
        user,
        // When they last changed, so finance can double-check a recent change. Never the details themselves.
        bankDetailsAt: bankAccount?.updatedAt ?? null,
        expenses: p.expenses.map((e) => ({ ...e, expenseDate: toDateString(e.expenseDate) })),
      })),
      bankFiles: setup !== null,
      // Who last changed what the bank reads from which column, for finance to check before uploading.
      layoutChange: setup && { at: setup.updatedAt, by: setup.updatedBy },
      // The last file no longer matches the batch, the bank details or the layout.
      fileOutdated: batch.status === PaymentBatchStatus.OPEN && batch.files.length > 0 && (await this.fileChanged(actor.tenantId, id)),
      // Nobody records a payment to themselves.
      paysYou: batch.payouts.some((p) => p.user.id === actor.id),
    };
  }

  /** Groups the chosen claims into one payout per employee and schedules them. */
  async create(actor: AuthUser, dto: CreateBatchDto) {
    const payDate = await this.assertPayDate(actor.tenantId, dto.payDate);
    const { tenantId } = actor;
    const batchId = await this.prisma.$transaction(async (tx) => {
      const claims = await tx.expense.findMany({
        where: { id: { in: dto.expenseIds }, tenantId, ...UNPAID },
        select: { id: true, userId: true, amount: true, currency: true, paymentMode: true, status: true },
      });
      const gone = dto.expenseIds.length - claims.length;
      if (gone > 0) throw new ConflictException(`${gone} of the chosen claims can no longer be paid this way. Reload and choose again.`);
      if (claims.some((c) => c.userId === actor.id)) throw new ForbiddenException('You cannot process payment for your own expense');
      if (claims.some((c) => c.paymentMode === PaymentMode.CORPORATE_CARD)) {
        throw new BadRequestException('Corporate card claims were already paid by the company, so they cannot be paid to an employee');
      }
      if (new Set(claims.map((c) => c.currency)).size > 1) throw new BadRequestException('All claims in a batch must be in the same currency');

      const byUser = new Map<string, typeof claims>();
      for (const c of claims) byUser.set(c.userId, [...(byUser.get(c.userId) ?? []), c]);
      const sum = (list: typeof claims) => list.reduce((acc, c) => acc.add(c.amount), new Prisma.Decimal(0));

      // Locks the company's row, so two batches made at once get different numbers.
      const { lastBatchNumber: number } = await tx.tenant.update({
        where: { id: tenantId },
        data: { lastBatchNumber: { increment: 1 } },
        select: { lastBatchNumber: true },
      });
      const batch = await tx.paymentBatch.create({
        data: { tenantId, number, mode: dto.mode, payDate, total: sum(claims), currency: claims[0].currency, createdById: actor.id },
      });
      const payouts = [...byUser].map(([userId, list]) => ({ id: randomUUID(), userId, list }));
      await tx.payout.createMany({ data: payouts.map((p) => ({ id: p.id, tenantId, batchId: batch.id, userId: p.userId, amount: sum(p.list) })) });
      for (const p of payouts) {
        // Conditional, so a claim someone paid or batched a moment ago is not taken twice.
        const res = await tx.expense.updateMany({
          where: { id: { in: p.list.map((c) => c.id) }, tenantId, ...UNPAID },
          data: { status: ExpenseStatus.SCHEDULED, payoutId: p.id },
        });
        if (res.count !== p.list.length) throw new ConflictException('Some of the chosen claims were changed at the same moment. Reload and choose again.');
      }
      await this.logAll(tx, actor, claims, ExpenseAction.SCHEDULED, ExpenseStatus.SCHEDULED, () =>
        `Payment batch ${number}, by ${MODE_LABEL[dto.mode]}, expected ${dto.payDate}`,
      );
      return batch.id;
    }, TX);
    return this.get(actor, batchId);
  }

  async update(actor: AuthUser, id: string, dto: UpdateBatchDto) {
    const payDate = dto.payDate === undefined ? undefined : await this.assertPayDate(actor.tenantId, dto.payDate);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lockOpen(tx, actor, id);
      const after = await tx.paymentBatch.update({ where: { id }, data: { mode: dto.mode, payDate } });
      if (after.mode === before.mode && after.payDate.getTime() === before.payDate.getTime()) return;
      // In each claim's history, which is also where auditors and the employee look.
      const claims = await tx.expense.findMany({ where: { tenantId: actor.tenantId, payout: { batchId: id } }, select: { id: true, status: true } });
      await this.logAll(tx, actor, claims, ExpenseAction.SCHEDULED, ExpenseStatus.SCHEDULED, () =>
        `Payment batch ${after.number} changed: by ${MODE_LABEL[after.mode]}, expected ${toDateString(after.payDate)}`,
      );
    }, TX);
    return this.get(actor, id);
  }

  /** Records that the money went out: every claim in the batch becomes paid. */
  async pay(actor: AuthUser, id: string, dto: PayBatchDto) {
    const { tenantId } = actor;
    const notices = await this.prisma.$transaction(async (tx) => {
      const batch = await this.lockOpen(tx, actor, id);
      const payouts = await tx.payout.findMany({ where: { batchId: id, tenantId }, select: { id: true, userId: true } });
      // Someone taken out after finance sent the money would go back in the queue and be paid twice.
      const seen = new Set(dto.payoutIds);
      if (seen.size !== payouts.length || payouts.some((p) => !seen.has(p.id))) {
        throw new ConflictException('This batch has changed since you opened it, so nothing was recorded. Reload and check who is in it.');
      }
      if (payouts.some((p) => p.userId === actor.id)) {
        throw new ForbiddenException('This batch pays you too, so someone else must mark it as paid');
      }
      const own = new Map((dto.references ?? []).map((r) => [r.payoutId, r.reference]));
      for (const payoutId of own.keys()) {
        if (!payouts.some((p) => p.id === payoutId)) throw new BadRequestException('One of the references is for someone who is not in this batch');
      }
      const claims = await tx.expense.findMany({
        where: { tenantId, payout: { batchId: id } },
        select: { id: true, status: true, payoutId: true },
      });
      const now = new Date();
      await tx.paymentBatch.update({ where: { id }, data: { status: PaymentBatchStatus.PAID, reference: dto.reference, paidById: actor.id, paidAt: now } });

      const settle = async (payoutIds: string[], reference: string) => {
        if (payoutIds.length === 0) return 0;
        const res = await tx.expense.updateMany({
          where: { tenantId, payoutId: { in: payoutIds }, status: ExpenseStatus.SCHEDULED },
          data: { status: ExpenseStatus.PAID, paidAt: now, paymentReference: reference },
        });
        return res.count;
      };
      let settled = await settle(payouts.filter((p) => !own.has(p.id)).map((p) => p.id), dto.reference);
      for (const [payoutId, reference] of own) {
        await tx.payout.update({ where: { id: payoutId }, data: { reference } });
        settled += await settle([payoutId], reference);
      }
      if (settled !== claims.length) throw new ConflictException('This batch was changed by someone else. Reload and try again.');
      await this.logAll(tx, actor, claims, ExpenseAction.PAID, ExpenseStatus.PAID, (c) =>
        `Payment batch ${batch.number}, reference: ${own.get(c.payoutId!) ?? dto.reference}`,
      );
      return this.notifications.batchPaid(tx, tenantId, id);
    }, TX);
    // Not awaited: a large batch means many emails, and everyone already has the notice in the app.
    void this.notifications.emailAll(notices);
    return this.get(actor, id);
  }

  /** The bank's bulk payment file for an open batch, with a record of who took it. */
  async bankFile(actor: AuthUser, id: string) {
    const { tenantId } = actor;
    return this.prisma.$transaction(async (tx) => {
      const batch = await this.lockOpen(tx, actor, id);
      if ((await tx.payout.count({ where: { batchId: id, tenantId, userId: actor.id } })) > 0) {
        throw new ForbiddenException('This batch pays you too, so someone else must download its bank file');
      }
      await this.bankFiles.assertPayDateAhead(tx, tenantId, batch.payDate);
      const { content, record } = await this.bankFiles.compose(tx, tenantId, id);
      await tx.bankFile.create({ data: { ...record, tenantId, batchId: id, createdById: actor.id } });
      return { filename: `payment-batch-${batch.number}.csv`, content };
    }, TX);
  }

  private async fileChanged(tenantId: string, id: string): Promise<boolean> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const last = await tx.bankFile.findFirstOrThrow({ where: { batchId: id, tenantId }, orderBy: { createdAt: 'desc' }, select: { fingerprint: true } });
        return (await this.bankFiles.compose(tx, tenantId, id)).record.fingerprint !== last.fingerprint;
      }, TX);
    } catch (e) {
      // No file can be made any more, for example because someone removed their bank details.
      if (e instanceof HttpException) return true;
      throw e;
    }
  }

  async cancel(actor: AuthUser, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const batch = await this.lockOpen(tx, actor, id);
      await this.release(tx, actor, { batchId: id }, `Payment batch ${batch.number} was cancelled`);
      await tx.paymentBatch.update({ where: { id }, data: { status: PaymentBatchStatus.CANCELLED, cancelledAt: new Date() } });
    }, TX);
    return this.get(actor, id);
  }

  async removePayout(actor: AuthUser, id: string, payoutId: string) {
    await this.prisma.$transaction(async (tx) => {
      const batch = await this.lockOpen(tx, actor, id);
      const payouts = await tx.payout.findMany({ where: { batchId: id, tenantId: actor.tenantId } });
      const payout = payouts.find((p) => p.id === payoutId);
      if (!payout) throw new NotFoundException('That person is not in this batch');
      if (payouts.length === 1) throw new ConflictException('This is the only person in the batch. Cancel the batch instead.');
      await this.release(tx, actor, { id: payoutId }, `Taken out of payment batch ${batch.number}`);
      await tx.payout.delete({ where: { id: payoutId } });
      await tx.paymentBatch.update({ where: { id }, data: { total: { decrement: payout.amount } } });
    }, TX);
    return this.get(actor, id);
  }

  /** Puts claims back in the queue. */
  private async release(tx: Tx, actor: AuthUser, payout: Prisma.PayoutWhereInput, why: string) {
    const claims = await tx.expense.findMany({ where: { tenantId: actor.tenantId, payout }, select: { id: true, status: true } });
    const res = await tx.expense.updateMany({
      where: { id: { in: claims.map((c) => c.id) }, tenantId: actor.tenantId, status: ExpenseStatus.SCHEDULED },
      data: { status: ExpenseStatus.APPROVED, payoutId: null },
    });
    if (res.count !== claims.length) throw new ConflictException('This batch was changed by someone else. Reload and try again.');
    await this.logAll(tx, actor, claims, ExpenseAction.UNSCHEDULED, ExpenseStatus.APPROVED, () => why);
  }

  /**
   * Every change to a batch starts here: the conditional update locks its row, so two people
   * changing one batch take turns, and the second sees what the first did.
   */
  private async lockOpen(tx: Tx, actor: AuthUser, id: string) {
    const where = { id, tenantId: actor.tenantId };
    const res = await tx.paymentBatch.updateMany({ where: { ...where, status: PaymentBatchStatus.OPEN }, data: { updatedAt: new Date() } });
    const batch = await tx.paymentBatch.findFirst({ where });
    if (!batch) throw new NotFoundException('Payment batch not found');
    if (res.count !== 1) throw new ConflictException(`Payment batch ${batch.number} is already ${batch.status.toLowerCase()}`);
    return batch;
  }

  private logAll<C extends { id: string; status: ExpenseStatus }>(
    tx: Tx,
    actor: AuthUser,
    claims: C[],
    action: ExpenseAction,
    toStatus: ExpenseStatus,
    comment: (claim: C) => string,
  ) {
    return tx.expenseEvent.createMany({
      data: claims.map((c) => ({ tenantId: actor.tenantId, expenseId: c.id, actorId: actor.id, action, fromStatus: c.status, toStatus, comment: comment(c) })),
    });
  }

  private async assertPayDate(tenantId: string, payDate: string): Promise<Date> {
    const { timezone } = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
    if (!isRealDate(payDate)) throw new BadRequestException('payDate is not a real date');
    if (payDate < todayIn(timezone)) throw new BadRequestException('The expected payment date cannot be in the past');
    return fromDateString(payDate);
  }
}
