import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { BudgetControl, Prisma, Role, UserStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { fromDateString, isRealDate, toDateString, todayIn } from '../common/dates';
import { NotificationsService } from '../notifications/notifications.service';
import { serializable } from '../common/serializable';
import { PrismaService } from '../prisma/prisma.service';
import { answersFor, BUDGET_INCLUDE, BudgetRow, budgetName, budgetsFor, ClaimForBudget, levelReached, periodBounds, Usage, usageOf, usageOfMany, used } from './budget-usage';
import { CreateBudgetDto, ListBudgetsQuery, UpdateBudgetDto } from './budgets.dto';

/** Roles that see every budget. */
const ORG_WIDE: Role[] = [Role.FINANCE, Role.ADMIN, Role.AUDITOR];

const sorted = (thresholds: number[]) => [...thresholds].sort((a, b) => a - b);

@Injectable()
export class BudgetsService {
  private readonly logger = new Logger(BudgetsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(actor: AuthUser, q: ListBudgetsQuery) {
    const { timezone } = await this.prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { timezone: true } });
    const today = fromDateString(todayIn(timezone));
    const where: Prisma.BudgetWhereInput = {
      tenantId: actor.tenantId,
      endDate: q.past ? { lt: today } : { gte: today },
      ...(await this.visibleTo(actor)),
    };
    // One transaction, so the figures and the total come from the same moment.
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.budget.findMany({
        where,
        include: BUDGET_INCLUDE,
        orderBy: [{ startDate: q.past ? 'desc' : 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        take: q.limit ?? 50,
        skip: q.offset ?? 0,
      });
      const usage = await usageOf(tx, actor.tenantId, rows.map((b) => b.id));
      return { items: rows.map((b) => present(b, usage.get(b.id)!)), total: await tx.budget.count({ where }) };
    });
  }

  /**
   * The budgets whose period overlaps a range, fullest first, optionally for one department,
   * project or category. All of them are ranked, so an overspent one is never left out.
   */
  async overlapping(tx: Prisma.TransactionClient, actor: AuthUser, q: { from: string; to: string; departmentId?: string; projectId?: string; categoryId?: string }, limit = 10) {
    const only = (id?: string) => (id === undefined ? undefined : id === 'none' ? null : id);
    const all = await tx.budget.findMany({
      where: {
        tenantId: actor.tenantId,
        startDate: { lte: fromDateString(q.to) },
        endDate: { gte: fromDateString(q.from) },
        departmentId: only(q.departmentId),
        projectId: only(q.projectId),
        categoryId: q.categoryId,
        AND: await this.visibleTo(actor, tx),
      },
      orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
    });
    const usage = await usageOfMany(tx, actor.tenantId, all);
    const share = new Map(all.map((b) => [b.id, used(usage.get(b.id)!).div(b.allocated)]));
    const ids = all.map((b) => b.id).sort((a, b) => share.get(b)!.comparedTo(share.get(a)!)).slice(0, limit);
    const rows = await tx.budget.findMany({ where: { tenantId: actor.tenantId, id: { in: ids } }, include: BUDGET_INCLUDE });
    rows.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    return { items: rows.map((b) => present(b, usage.get(b.id)!)), total: all.length };
  }

  /** Of the company's budgets that run today: how many are overspent or past an alert, and the fullest of those. */
  async needingAttention(tx: Prisma.TransactionClient, tenantId: string, today: Date, limit: number) {
    const all = await tx.budget.findMany({ where: { tenantId, startDate: { lte: today }, endDate: { gte: today } }, include: BUDGET_INCLUDE });
    const usage = await usageOfMany(tx, tenantId, all);
    const share = (b: BudgetRow) => used(usage.get(b.id)!).div(b.allocated);
    const over = all.filter((b) => used(usage.get(b.id)!).gt(b.allocated));
    const near = all.filter((b) => !over.includes(b) && levelReached(b.thresholds, b.allocated, usage.get(b.id)!) > 0);
    const fullest = [...over, ...near].sort((a, b) => share(b).comparedTo(share(a))).slice(0, limit);
    return { running: all.length, over: over.length, near: near.length, fullest: fullest.map((b) => present(b, usage.get(b.id)!)) };
  }

  async create(actor: AuthUser, dto: CreateBudgetDto) {
    if (!isRealDate(dto.date)) throw new BadRequestException('date is not a real date');
    await this.assertRefs(actor.tenantId, dto);
    try {
      // Takes turns with a change of the fiscal year, which looks for budgets first.
      const { id } = await serializable(this.prisma, async (tx) => {
        const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: actor.tenantId } });
        return tx.budget.create({
          data: {
            tenantId: actor.tenantId,
            departmentId: dto.departmentId ?? null,
            projectId: dto.projectId ?? null,
            categoryId: dto.categoryId ?? null,
            period: dto.period,
            ...periodBounds(dto.period, dto.date, tenant.fiscalYearStartMonth),
            allocated: new Prisma.Decimal(dto.allocated.toFixed(2)),
            control: dto.control,
            thresholds: dto.thresholds && sorted(dto.thresholds),
            ownerId: dto.ownerId ?? null,
          },
        });
      });
      // A budget set partway through its period may already be past a threshold.
      await this.alert(actor.tenantId, [id], actor.id);
      return await this.get(actor.tenantId, id);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('There is already a budget for exactly this and the same period. Edit that one instead.');
      }
      throw e;
    }
  }

  async update(actor: AuthUser, id: string, dto: UpdateBudgetDto) {
    const budget = await this.find(actor.tenantId, id);
    // Leaving the owner as they are is fine, even if they have since left.
    if (dto.ownerId && dto.ownerId !== budget.ownerId) await this.assertRefs(actor.tenantId, { ownerId: dto.ownerId });
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.budget.update({
        where: { id: budget.id },
        data: {
          allocated: dto.allocated === undefined ? undefined : new Prisma.Decimal(dto.allocated.toFixed(2)),
          control: dto.control,
          thresholds: dto.thresholds && sorted(dto.thresholds),
          ownerId: dto.ownerId,
        },
      });
      // With more room, or other thresholds, the ones no longer reached can alert again.
      const usage = (await usageOf(tx, actor.tenantId, [id])).get(id)!;
      await tx.budget.updateMany({
        where: { id, tenantId: actor.tenantId, alertedLevel: { gt: levelReached(updated.thresholds, updated.allocated, usage) } },
        data: { alertedLevel: levelReached(updated.thresholds, updated.allocated, usage) },
      });
    });
    await this.alert(actor.tenantId, [id], actor.id);
    return this.get(actor.tenantId, id);
  }

  async remove(actor: AuthUser, id: string) {
    await this.find(actor.tenantId, id);
    await this.prisma.budget.deleteMany({ where: { id, tenantId: actor.tenantId } });
  }

  /** What a waiting claim would do to its budgets, for the people deciding it. */
  async impact(claim: ClaimForBudget) {
    return this.prisma.$transaction(async (tx) => {
      const budgets = await budgetsFor(tx, claim);
      const usage = await usageOf(tx, claim.tenantId, budgets.map((b) => b.id));
      return budgets.map((b) => {
        const before = used(usage.get(b.id)!);
        return {
          id: b.id,
          name: budgetName(b),
          control: b.control,
          allocated: b.allocated,
          used: before,
          remainingAfter: b.allocated.sub(before).sub(claim.amount),
        };
      });
    });
  }

  /** Called after a claim is finally approved. Never fails the approval that caused it. */
  async claimApproved(tenantId: string, expenseId: string): Promise<void> {
    try {
      const claim = await this.prisma.expense.findFirst({ where: { id: expenseId, tenantId } });
      if (!claim) return;
      const budgets = await this.prisma.$transaction((tx) => budgetsFor(tx, claim));
      await this.alert(tenantId, budgets.map((b) => b.id));
    } catch (e) {
      this.logger.error(`Budget alerts for expense ${expenseId} failed: ${String(e)}`);
    }
  }

  /**
   * Tells the owner and finance about the highest threshold reached, once. Raising alertedLevel
   * is conditional, so two approvals finishing together send one alert.
   */
  private async alert(tenantId: string, budgetIds: string[], exceptId?: string): Promise<void> {
    try {
      const due = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.budget.findMany({ where: { tenantId, id: { in: budgetIds } }, include: BUDGET_INCLUDE });
        const usage = await usageOf(tx, tenantId, rows.map((b) => b.id));
        const reached: { budget: BudgetRow; usage: Usage; level: number }[] = [];
        for (const budget of rows) {
          const u = usage.get(budget.id)!;
          const level = levelReached(budget.thresholds, budget.allocated, u);
          if (level <= budget.alertedLevel) continue;
          const res = await tx.budget.updateMany({ where: { id: budget.id, tenantId, alertedLevel: { lt: level } }, data: { alertedLevel: level } });
          if (res.count === 1) reached.push({ budget, usage: u, level });
        }
        return reached;
      });
      if (due.length === 0) return;
      const [finance, tenant] = await Promise.all([
        this.prisma.user.findMany({ where: { tenantId, status: UserStatus.ACTIVE, roles: { has: Role.FINANCE } }, select: { id: true } }),
        this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { baseCurrency: true } }),
      ]);
      for (const { budget, usage, level } of due) {
        // Someone who has left cannot act on it, so it goes to the next person who answers for it.
        const owner = [budget.owner, budget.project?.manager, budget.department?.head].find((p) => p?.status === UserStatus.ACTIVE);
        const to = new Set([...(owner ? [owner.id] : []), ...finance.map((f) => f.id)]);
        if (exceptId) to.delete(exceptId);
        const money = (d: Prisma.Decimal) => `${tenant.baseCurrency} ${d.toFixed(2)}`;
        const left = budget.allocated.sub(used(usage));
        await this.notifications.budgetAlert(tenantId, [...to], {
          title: `${budgetName(budget)} budget has reached ${level}%`,
          lines: [
            `${money(used(usage))} of ${money(budget.allocated)} is used: ${money(usage.spent)} paid and ${money(usage.committed)} approved but not yet paid.`,
            left.isNegative() ? `It is over by ${money(left.abs())}.` : `${money(left)} is left.`,
          ],
        });
      }
    } catch (e) {
      this.logger.error(`Budget alerts failed: ${String(e)}`);
    }
  }

  private async get(tenantId: string, id: string) {
    const budget = await this.find(tenantId, id);
    const usage = await this.prisma.$transaction((tx) => usageOf(tx, tenantId, [id]));
    return present(budget, usage.get(id)!);
  }

  private async find(tenantId: string, id: string) {
    const budget = await this.prisma.budget.findFirst({ where: { id, tenantId }, include: BUDGET_INCLUDE });
    if (!budget) throw new NotFoundException('Budget not found');
    return budget;
  }

  /**
   * Finance, admins and auditors see every budget. Everyone else sees the ones they answer for:
   * as owner, department head or project manager, and for managers their own department's.
   */
  private async visibleTo(actor: AuthUser, db: Pick<Prisma.TransactionClient, 'user'> = this.prisma): Promise<Prisma.BudgetWhereInput> {
    if (actor.roles.some((r) => ORG_WIDE.includes(r))) return {};
    const mine = answersFor(actor.id);
    if (actor.roles.includes(Role.MANAGER)) {
      const me = await db.user.findFirstOrThrow({ where: { id: actor.id, tenantId: actor.tenantId }, select: { departmentId: true } });
      if (me.departmentId) mine.push({ departmentId: me.departmentId });
    }
    return { OR: mine };
  }

  private async assertRefs(
    tenantId: string,
    refs: { categoryId?: string | null; departmentId?: string | null; projectId?: string | null; ownerId?: string | null },
  ) {
    const { categoryId, departmentId, projectId, ownerId } = refs;
    if (categoryId && !(await this.prisma.expenseCategory.findFirst({ where: { id: categoryId, tenantId } }))) throw new BadRequestException('Category not found');
    if (departmentId && !(await this.prisma.department.findFirst({ where: { id: departmentId, tenantId } }))) throw new BadRequestException('Department not found');
    if (projectId && !(await this.prisma.project.findFirst({ where: { id: projectId, tenantId } }))) throw new BadRequestException('Project not found');
    if (ownerId && !(await this.prisma.user.findFirst({ where: { id: ownerId, tenantId, status: UserStatus.ACTIVE } }))) {
      throw new BadRequestException('Choose an active person from your company as the owner');
    }
  }
}

function present(b: BudgetRow, usage: Usage) {
  return {
    id: b.id,
    name: budgetName(b),
    department: b.department && { id: b.department.id, name: b.department.name },
    project: b.project && { id: b.project.id, code: b.project.code, name: b.project.name },
    category: b.category,
    period: b.period,
    startDate: toDateString(b.startDate),
    endDate: toDateString(b.endDate),
    allocated: b.allocated,
    awaiting: usage.awaiting,
    committed: usage.committed,
    spent: usage.spent,
    remaining: b.allocated.sub(used(usage)),
    control: b.control satisfies BudgetControl,
    thresholds: b.thresholds,
    owner: b.owner && { id: b.owner.id, name: b.owner.name },
  };
}
