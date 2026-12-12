import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ApprovalStepStatus, ExpenseAction, ExpenseStatus, Prisma, Role, UserStatus } from '@prisma/client';
import { FILERS } from '../common/roles';
import { QueueTimeout, serializable } from '../common/serializable';
import { APP_ENV, AppEnv } from '../config/env';
import { hasOtherStep } from '../delegations/active-delegations';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { asSystem, asTenant } from '../prisma/tenant-context';
import { activeFinanceIds, chainCanFinish, CoverageStep } from './finance-coverage';

const HOUR = 3_600_000;
const FIRST_CHECK_MS = 30_000;

type Outcome = { kind: 'gone' } | { kind: 'overdue' } | { kind: 'moved'; from: { id: string; name: string }; to: { id: string; name: string } };

/**
 * Chases approvals nobody has acted on. Halfway through the company's limit (48 hours by
 * default) the approver gets a reminder. At the limit the step moves to their manager, or
 * further up, or to an admin, but never before half a limit has passed since the reminder. A finance step stays with finance, and admins are told.
 * Every change is conditional on the step not having moved, so several API instances can run
 * this at once.
 */
@Injectable()
export class EscalationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EscalationService.name);
  private timer?: NodeJS.Timeout;
  private firstRun?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  onModuleInit() {
    if (this.env.approvalCheckMinutes <= 0) return;
    this.timer = setInterval(() => void this.tick(), this.env.approvalCheckMinutes * 60_000);
    this.timer.unref();
    // Soon after starting too, so frequent restarts cannot keep it from ever running.
    this.firstRun = setTimeout(() => void this.tick(), FIRST_CHECK_MS);
    this.firstRun.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    clearTimeout(this.firstRun);
  }

  private async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.runOnce();
    } catch (e) {
      this.logger.error(`Approval check failed: ${String(e)}`);
    } finally {
      this.running = false;
    }
  }

  /** Checks every company once. `now` is a parameter so tests can move time forward. */
  async runOnce(now = new Date()): Promise<void> {
    const tenants = await asSystem(() => this.prisma.tenant.findMany({ select: { id: true, approvalSlaHours: true } }));
    for (const t of tenants) {
      try {
        await asTenant(t.id, () => this.runTenant(t.id, t.approvalSlaHours, now));
      } catch (e) {
        this.logger.error(`Approval check for company ${t.id} failed: ${String(e)}`);
      }
    }
  }

  private async runTenant(tenantId: string, hours: number, now: Date) {
    const overdueBefore = new Date(now.getTime() - hours * HOUR);
    const remindBefore = new Date(now.getTime() - (hours * HOUR) / 2);
    // A claim submitted by an older API during a deploy has no start time; start it now.
    await this.prisma.expenseApproval.updateMany({
      where: { tenantId, status: ApprovalStepStatus.PENDING, pendingSince: null },
      data: { pendingSince: now },
    });
    await this.prisma.approvalLink.deleteMany({ where: { tenantId, expiresAt: { lte: now } } });
    const steps = await this.prisma.expenseApproval.findMany({
      where: {
        tenantId,
        status: ApprovalStepStatus.PENDING,
        expense: { status: ExpenseStatus.SUBMITTED },
        OR: [
          { pendingSince: { lte: remindBefore }, remindedAt: null },
          // Nothing moves until its approver has had half the limit since the reminder.
          { pendingSince: { lte: overdueBefore }, remindedAt: { lte: remindBefore }, overdueAt: null },
          // Still stuck: chase again once per limit.
          { overdueAt: { lte: overdueBefore } },
        ],
      },
      select: { id: true, expenseId: true, pendingSince: true, remindedAt: true },
      orderBy: { pendingSince: 'asc' },
    });
    for (const step of steps) {
      try {
        if (step.remindedAt === null) await this.remind(tenantId, step.id, step.expenseId, step.pendingSince!, now);
        else await this.escalate(tenantId, step.id, step.expenseId, hours, now);
      } catch (e) {
        // This company is too busy; the others should not wait for it.
        if (e instanceof QueueTimeout) throw e;
        // Usually a decision landing at the same moment; the next run looks again.
        this.logger.warn(`Approval check for expense ${step.expenseId} skipped: ${String(e)}`);
      }
    }
  }

  private async remind(tenantId: string, id: string, expenseId: string, pendingSince: Date, now: Date) {
    const res = await this.prisma.expenseApproval.updateMany({
      where: { id, tenantId, status: ApprovalStepStatus.PENDING, pendingSince, remindedAt: null },
      data: { remindedAt: now },
    });
    if (res.count === 1) await this.notifications.approvalReminder(tenantId, expenseId);
  }

  private async escalate(tenantId: string, id: string, expenseId: string, hours: number, now: Date) {
    const overdueBefore = new Date(now.getTime() - hours * HOUR);
    const remindBefore = new Date(now.getTime() - (hours * HOUR) / 2);
    const outcome = await serializable(this.prisma, async (tx): Promise<Outcome> => {
      const expense = await tx.expense.findFirst({
        where: { id: expenseId, tenantId, status: ExpenseStatus.SUBMITTED },
        include: { approvalSteps: true, approver: { select: { id: true, name: true, managerId: true } } },
      });
      const step = expense?.approvalSteps.find((s) => s.id === id);
      const due =
        step?.status === ApprovalStepStatus.PENDING &&
        step.pendingSince !== null &&
        step.pendingSince <= overdueBefore &&
        step.remindedAt !== null &&
        (step.overdueAt === null ? step.remindedAt <= remindBefore : step.overdueAt <= overdueBefore);
      if (!expense || !step || !due) return { kind: 'gone' };

      const from = expense.approver;
      const to = from ? await this.nextApprover(tx, tenantId, { ...expense, steps: expense.approvalSteps }, step, from) : undefined;
      if (!from || !to) {
        await tx.expenseApproval.update({ where: { id }, data: { overdueAt: now, remindedAt: now } });
        return { kind: 'overdue' };
      }

      const why = `no decision in ${hours} hours`;
      await tx.expense.update({ where: { id: expenseId }, data: { approverId: to.id } });
      await tx.expenseApproval.update({
        where: { id },
        data: {
          approverId: to.id,
          pendingSince: now,
          remindedAt: null,
          overdueAt: null,
          escalatedFrom: { push: from.id },
          note: `Moved from ${from.name}: ${why}`,
        },
      });
      await tx.expenseEvent.create({
        data: {
          tenantId,
          expenseId,
          actorId: null,
          action: ExpenseAction.ESCALATED,
          fromStatus: ExpenseStatus.SUBMITTED,
          toStatus: ExpenseStatus.SUBMITTED,
          comment: `Moved from ${from.name} to ${to.name}: ${why}`,
        },
      });
      return { kind: 'moved', from, to };
    });
    if (outcome.kind === 'moved') await this.notifications.approvalEscalated(tenantId, expenseId, outcome.from, outcome.to, hours);
    if (outcome.kind === 'overdue') await this.notifications.approvalOverdue(tenantId, expenseId, hours);
  }

  /**
   * The nearest person above the current approver who may decide this claim, else an admin.
   * Skips anyone inactive or read-only, the filer, anyone on another step, anyone it already
   * moved from, and anyone whose approval would leave a later finance step with nobody.
   */
  private async nextApprover(
    tx: Prisma.TransactionClient,
    tenantId: string,
    claim: {
      userId: string;
      steps: (CoverageStep & { id: string })[];
    },
    step: { id: string; escalatedFrom: string[] },
    from: { id: string; managerId: string | null },
  ): Promise<{ id: string; name: string } | undefined> {
    const finance = await activeFinanceIds(tx, tenantId);
    const tried = new Set([from.id, ...step.escalatedFrom]);
    const suitable = (p: { id: string; status: UserStatus; roles: Role[] }) => {
      if (tried.has(p.id) || p.id === claim.userId || p.status !== UserStatus.ACTIVE) return false;
      if (!p.roles.some((r) => FILERS.includes(r)) || hasOtherStep(p.id, claim.steps)) return false;
      // Named on a step someone approved for them: that level of review would be theirs twice.
      if (claim.steps.some((s) => s.status === ApprovalStepStatus.APPROVED && s.approverId === p.id)) return false;
      const steps = claim.steps.map((s) => (s.id === step.id ? { ...s, approverId: p.id } : s));
      return chainCanFinish({ userId: claim.userId, steps }, finance);
    };

    const seen = new Set([from.id]);
    let managerId = from.managerId;
    while (managerId && !seen.has(managerId)) {
      seen.add(managerId);
      const manager = await tx.user.findFirst({ where: { id: managerId, tenantId } });
      if (!manager) break;
      if (suitable(manager)) return manager;
      managerId = manager.managerId;
    }
    const admins = await tx.user.findMany({
      where: { tenantId, status: UserStatus.ACTIVE, roles: { has: Role.ADMIN } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return admins.find(suitable);
  }
}
