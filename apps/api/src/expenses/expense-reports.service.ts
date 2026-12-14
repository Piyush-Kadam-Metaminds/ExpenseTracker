import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { ExpenseAction, ExpenseStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { toDateString } from '../common/dates';
import { FILERS } from '../common/roles';
import { serializable } from '../common/serializable';
import { NotificationsService } from '../notifications/notifications.service';
import { detailsOf, fieldsOf } from '../org/category-fields';
import { monthOf } from '../policies/policy-check';
import { PrismaService } from '../prisma/prisma.service';
import { ListReportsQuery } from './expense-reports.dto';
import { EDITABLE, ExpensesService, LIST_SELECT, listItem, MAX_IN_REPORT } from './expenses.service';

interface Group {
  reportId: string | null;
  status: ExpenseStatus;
  _count: number;
  _sum: { amount: Prisma.Decimal | null };
  _min: { expenseDate: Date | null };
  _max: { expenseDate: Date | null };
}

/** What a report's claims add up to. */
function summaryOf(groups: Group[]) {
  const dates = groups.flatMap((g) => [g._min.expenseDate, g._max.expenseDate]).filter((d) => d !== null).map(toDateString).sort();
  return {
    count: groups.reduce((sum, g) => sum + g._count, 0),
    total: groups.reduce((sum, g) => sum.add(g._sum.amount ?? 0), new Prisma.Decimal(0)),
    statuses: Object.fromEntries(groups.map((g) => [g.status, g._count])) as Partial<Record<ExpenseStatus, number>>,
    firstDate: dates[0] ?? null,
    lastDate: dates.at(-1) ?? null,
  };
}

/** Fifty claims take about a second here, and several with a slow connection to the database. The web app waits 30. */
const SUBMIT_MS = 20_000;

const NOT_FOUND = 'Expense report not found';

/**
 * Expense reports: one person's claims for a trip or a month under one title, which they can submit
 * together. Each claim still has its own approvals, rules and payment.
 */
@Injectable()
export class ExpenseReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly expenses: ExpensesService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(actor: AuthUser, q: ListReportsQuery) {
    const where = { tenantId: actor.tenantId, userId: actor.id };
    return this.prisma.$transaction(async (tx) => {
      const [reports, total, { baseCurrency }] = await Promise.all([
        tx.expenseReport.findMany({ where, select: { id: true, title: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: q.limit ?? 50, skip: q.offset ?? 0 }),
        tx.expenseReport.count({ where }),
        tx.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { baseCurrency: true } }),
      ]);
      const groups = await this.groups(tx, { tenantId: actor.tenantId, reportId: { in: reports.map((r) => r.id) } });
      return { items: reports.map((r) => ({ ...r, currency: baseCurrency, ...summaryOf(groups.filter((g) => g.reportId === r.id)) })), total };
    });
  }

  /** With the claims this person may open. Someone who may open none of them does not find it, unless it is their own. */
  async get(actor: AuthUser, id: string) {
    const visible = await this.expenses.visibleTo(actor);
    const waitingFor = await this.expenses.waitingFor(actor);
    return this.prisma.$transaction(async (tx) => {
      const report = await tx.expenseReport.findFirst({ where: { id, tenantId: actor.tenantId }, select: { id: true, title: true, user: { select: { id: true, name: true } }, tenant: { select: { baseCurrency: true } } } });
      if (!report) throw new NotFoundException(NOT_FOUND);
      const where = { AND: [visible, { reportId: id }] };
      const items = await tx.expense.findMany({ where, select: LIST_SELECT, orderBy: [{ expenseDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
      const mine = report.user.id === actor.id;
      if (!mine && items.length === 0) throw new NotFoundException(NOT_FOUND);
      const canEdit = mine && actor.roles.some((r) => FILERS.includes(r));
      const open = items.filter((e) => EDITABLE.includes(e.status)).length;
      const { tenant, ...rest } = report;
      return {
        ...rest,
        currency: tenant.baseCurrency,
        ...summaryOf(await this.groups(tx, where)),
        items: items.map(listItem),
        /** Whether the reader sees every claim in it, however many there are. */
        complete: mine || this.expenses.isOrgWide(actor),
        /** How many of them this reader can decide now. */
        waitingForMe: await tx.expense.count({ where: { tenantId: actor.tenantId, reportId: id, status: ExpenseStatus.SUBMITTED, OR: waitingFor } }),
        permissions: {
          canEdit,
          canSubmit: canEdit && open > 0,
          // Once a claim is submitted, its approvers know the report by this title.
          canRename: canEdit && open === items.length,
          canDelete: canEdit && open === items.length,
        },
      };
    });
  }

  async create(actor: AuthUser, title: string) {
    const { id } = await this.prisma.expenseReport.create({ data: { tenantId: actor.tenantId, userId: actor.id, title } });
    return this.get(actor, id);
  }

  async rename(actor: AuthUser, id: string, title: string) {
    const { tenantId } = actor;
    await this.owned(actor, id);
    await serializable(this.prisma, async (tx) => {
      const res = await tx.expenseReport.updateMany({ where: { id, tenantId, userId: actor.id, expenses: { every: { status: { in: EDITABLE } } } }, data: { title } });
      if (res.count !== 1) throw new ConflictException('A claim in this report is submitted, so its title stays');
    });
    return this.get(actor, id);
  }

  async remove(actor: AuthUser, id: string): Promise<void> {
    const { tenantId } = actor;
    await this.owned(actor, id);
    await serializable(this.prisma, async (tx) => {
      const res = await tx.expenseReport.deleteMany({ where: { id, tenantId, userId: actor.id, expenses: { every: { status: { in: EDITABLE } } } } });
      if (res.count !== 1) throw new ConflictException('A claim in this report is submitted, so the report stays');
    });
  }

  /** Puts claims of their own that are not submitted into the report, also from another one. */
  async add(actor: AuthUser, id: string, expenseIds: string[]) {
    const { tenantId } = actor;
    await this.owned(actor, id);
    await serializable(this.prisma, async (tx) => {
      const moving = await tx.expense.findMany({
        where: { id: { in: expenseIds }, tenantId, userId: actor.id, status: { in: EDITABLE } },
        select: { id: true, status: true, reportId: true },
      });
      if (moving.length !== expenseIds.length) throw new ConflictException('One of these claims was submitted or deleted. Nothing was changed. Choose again');
      const added = moving.filter((e) => e.reportId !== id);
      await this.expenses.assertReport(tx, actor, id, added.length);
      await tx.expense.updateMany({ where: { id: { in: added.map((e) => e.id) }, tenantId }, data: { reportId: id } });
      for (const e of added) await this.expenses.log(tx, actor, e.id, ExpenseAction.UPDATED, e.status, e.status, 'Put in an expense report');
    });
    return this.get(actor, id);
  }

  /**
   * All or nothing, in one transaction: each claim gets the same checks as when it is submitted alone,
   * and the ones before it already count, as for a monthly limit.
   */
  async submit(actor: AuthUser, id: string) {
    await this.owned(actor, id);
    const { title, submitted } = await serializable(this.prisma, async (tx) => {
      const report = await tx.expenseReport.findFirst({ where: { id, tenantId: actor.tenantId, userId: actor.id }, select: { title: true, _count: { select: { expenses: true } } } });
      if (!report) throw new NotFoundException(NOT_FOUND);
      if (report._count.expenses === 0) throw new ConflictException('There are no claims in this report yet');
      const claims = await tx.expense.findMany({
        where: { reportId: id, tenantId: actor.tenantId, userId: actor.id, status: { in: EDITABLE } },
        select: { id: true, merchant: true, expenseDate: true, details: true, category: { select: { fields: true } } },
        orderBy: [{ expenseDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        take: MAX_IN_REPORT + 1,
      });
      if (claims.length === 0) throw new ConflictException('Every claim in this report is submitted already');
      if (claims.length > MAX_IN_REPORT) throw new BadRequestException(`An expense report holds at most ${MAX_IN_REPORT} claims. Take some out first`);
      // Two bills paid together go in the order of the months they are for, because a rule may compare the later one with the earlier.
      const monthFor = new Map(claims.map((c) => [c.id, monthOf(fieldsOf(c.category), { expenseDate: c.expenseDate, details: detailsOf(c) })]));
      claims.sort((a, b) => monthFor.get(a.id)!.localeCompare(monthFor.get(b.id)!));
      const failed: { id: string; merchant: string; reason: string }[] = [];
      for (const { id: expenseId, merchant } of claims) {
        try {
          await this.expenses.submitIn(tx, actor, expenseId);
        } catch (e) {
          if (!(e instanceof HttpException)) throw e;
          failed.push({ id: expenseId, merchant, reason: e.message });
        }
      }
      // Throwing undoes the ones that went well.
      if (failed.length > 0) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'Bad Request',
          message: `Nothing was submitted, because ${failed.length === 1 ? 'one claim is' : `${failed.length} claims are`} not ready`,
          failed,
        });
      }
      return { title: report.title, submitted: claims.map((c) => c.id) };
    }, SUBMIT_MS);
    if (submitted.length === 1) await this.notifications.expenseChanged(actor, submitted[0], ExpenseAction.SUBMITTED);
    else await this.notifications.reportSubmitted(actor, { id, title }, submitted);
    return this.get(actor, id);
  }

  private async owned(actor: AuthUser, id: string): Promise<void> {
    const found = await this.prisma.expenseReport.count({ where: { id, tenantId: actor.tenantId, userId: actor.id } });
    if (!found) throw new NotFoundException(NOT_FOUND);
  }

  private async groups(tx: Prisma.TransactionClient, where: Prisma.ExpenseWhereInput): Promise<Group[]> {
    const groups = await tx.expense.groupBy({ by: ['reportId', 'status'], where, _count: true, _sum: { amount: true }, _min: { expenseDate: true }, _max: { expenseDate: true } });
    return groups;
  }
}
