import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ApprovalStepStatus, ExpenseAction, ExpenseStatus, NotificationType, Prisma, Role, UserStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { billedNote } from '../common/billed';
import { oneLine } from '../common/text';
import { APPROVAL_LINK_DAYS, newToken } from '../common/security';
import { mustOpenToApprove } from '../budgets/budget-control';
import { BudgetRow, budgetsOver } from '../budgets/budget-usage';
import { APP_ENV, AppEnv } from '../config/env';
import { cannotCover, inForceToday } from '../delegations/active-delegations';
import { Breach, breachesOf } from '../policies/policy-check';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from './mail.service';
import { PushService } from './push.service';
import { renderEmail } from './templates';

/** A waiting claim that can be approved from email, with the budgets it would overrun and the spending rules it breaks. */
interface Approvable {
  claim: { id: string; tenantId: string; position: number; submittedAt: Date };
  over: BudgetRow[];
  breaches: Breach[];
  /** Its receipt is declared missing. */
  noReceipt: boolean;
  /** Its converted amount should be compared with the bill. */
  oddRate: boolean;
  lastStep: boolean;
}

interface Notice {
  tenantId: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  link: string;
  actionLabel: string;
  /** Set when this person is asked to approve a claim and their email may carry an Approve link. */
  approve?: Approvable;
}

const CLAIM_INCLUDE = {
  user: { select: { id: true, name: true } },
  category: { select: { name: true } },
  approver: { select: { name: true } },
} satisfies Prisma.ExpenseInclude;
type Claim = Prisma.ExpenseGetPayload<{ include: typeof CLAIM_INCLUDE }>;

const describe = (e: Claim) => `${e.currency} ${e.amount.toFixed(2)} at ${oneLine(e.merchant)} (${e.category.name})`;

/**
 * Tells people when something needs them or has happened to their claim: an in-app entry and
 * an email. It runs after the change has been saved, and never fails the request that caused it.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly push: PushService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  /** Called after an expense changes status. The person who acted is never notified. */
  async expenseChanged(actor: AuthUser, expenseId: string, action: ExpenseAction, comment?: string): Promise<void> {
    try {
      const e = await this.prisma.expense.findFirst({
        where: { id: expenseId, tenantId: actor.tenantId },
        include: CLAIM_INCLUDE,
      });
      if (!e) return;
      const what = describe(e);
      const link = `/expenses/${e.id}`;
      const note = comment ? [`Comment from ${actor.name}: ${comment}`] : [];
      const toOwner = (type: NotificationType, title: string, lines: string[]): Notice => ({
        tenantId: e.tenantId,
        userId: e.userId,
        type,
        title,
        body: [what, ...lines].join('\n'),
        link,
        actionLabel: 'Open the expense',
      });

      const toApprovers = (title: string, lines: string[]) =>
        this.notifyApprovers(e, { type: NotificationType.EXPENSE_SUBMITTED, title, lines }, actor.id);

      let notice: Notice | undefined;
      switch (action) {
        case ExpenseAction.SUBMITTED:
          await toApprovers(`${e.user.name} sent you an expense to approve`, []);
          return;
        case ExpenseAction.APPROVED:
          if (e.status === ExpenseStatus.SUBMITTED) {
            // Approved at one step and moved on to the next.
            await toApprovers(`${e.user.name}'s expense needs your approval`, [`Already approved by ${actor.name}.`]);
            return;
          }
          notice = toOwner(NotificationType.EXPENSE_APPROVED, 'Your expense was approved', [`Approved by ${actor.name}.`, ...note]);
          break;
        case ExpenseAction.REJECTED:
          notice = toOwner(NotificationType.EXPENSE_REJECTED, 'Your expense was rejected', [`Rejected by ${actor.name}.`, ...note]);
          break;
        case ExpenseAction.SENT_BACK:
          notice = toOwner(NotificationType.EXPENSE_SENT_BACK, 'Your expense was sent back for changes', [
            `${actor.name} asked for changes. Edit it and submit again.`,
            ...note,
          ]);
          break;
        case ExpenseAction.PAID:
          notice = toOwner(NotificationType.EXPENSE_PAID, 'Your expense has been paid', [
            e.paymentReference ? `Payment reference: ${e.paymentReference}` : 'Payment recorded.',
          ]);
          break;
        default:
          return;
      }
      if (notice && notice.userId !== actor.id) await this.deliver(notice);
    } catch (err) {
      this.logger.error(`Notification for expense ${expenseId} failed: ${String(err)}`);
    }
  }

  /** Tells a manager that approvals moved to them when someone on their team was deactivated. */
  async approvalsReassigned(tenantId: string, toUserId: string, count: number, fromName: string): Promise<void> {
    try {
      const notice = {
        tenantId,
        type: NotificationType.APPROVALS_REASSIGNED,
        link: '/approvals',
        actionLabel: 'Open approvals',
      };
      const what = `${count} approval${count === 1 ? '' : 's'}`;
      await this.deliver({
        ...notice,
        userId: toUserId,
        title: `${what} moved to you`,
        body: `${fromName} was deactivated, so the expenses waiting for their approval now wait for yours.`,
      });
      const cover = await this.prisma.delegation.findFirst({
        where: { ...(await inForceToday(this.prisma, tenantId)), delegatorId: toUserId },
        select: { delegateId: true, delegator: { select: { name: true } } },
      });
      if (cover) {
        await this.deliver({
          ...notice,
          userId: cover.delegateId,
          title: `${what} moved to ${cover.delegator.name}, whom you are covering`,
          body: `${fromName} was deactivated, so the expenses waiting for their approval moved to ${cover.delegator.name}. You can decide the ones that are not your own.`,
        });
      }
    } catch (err) {
      this.logger.error(`Reassignment notification failed: ${String(err)}`);
    }
  }

  /** Halfway to the limit: nudges whoever can decide the waiting step. */
  approvalReminder(tenantId: string, expenseId: string): Promise<void> {
    return this.aboutWaitingClaim(tenantId, expenseId, async (e) => {
      await this.notifyApprovers(e, {
        type: NotificationType.APPROVAL_REMINDER,
        title: `Reminder: ${e.user.name}'s expense is waiting for your approval`,
        lines: [],
      });
    });
  }

  /** Past the limit and moved on: tells the new approver and the person it moved from. */
  approvalEscalated(
    tenantId: string,
    expenseId: string,
    from: { id: string; name: string },
    to: { id: string; name: string },
    hours: number,
  ): Promise<void> {
    return this.aboutWaitingClaim(tenantId, expenseId, async (e) => {
      await this.notifyApprovers(e, {
        type: NotificationType.APPROVAL_ESCALATED,
        title: `${e.user.name}'s expense moved to you for approval`,
        lines: [`${from.name} did not decide it within ${hours} hours.`],
      });
      await this.deliver({
        tenantId,
        userId: from.id,
        type: NotificationType.APPROVAL_ESCALATED,
        title: `${e.user.name}'s expense moved to ${to.name}`,
        body: [describe(e), `It waited more than ${hours} hours for your decision.`].join('\n'),
        link: '/approvals',
        actionLabel: 'Open approvals',
      });
    });
  }

  /** Past the limit with nobody to move it to: chases the approvers and tells the admins. */
  approvalOverdue(tenantId: string, expenseId: string, hours: number): Promise<void> {
    return this.aboutWaitingClaim(tenantId, expenseId, async (e) => {
      const chased = await this.notifyApprovers(e, {
        type: NotificationType.APPROVAL_REMINDER,
        title: `Overdue: ${e.user.name}'s expense is waiting for your approval`,
        lines: [`It has waited more than ${hours} hours.`],
      });
      const admins = await this.prisma.user.findMany({
        where: { tenantId, status: UserStatus.ACTIVE, roles: { has: Role.ADMIN }, id: { notIn: [e.userId, ...chased] } },
        select: { id: true },
      });
      for (const admin of admins) {
        await this.deliver({
          tenantId,
          userId: admin.id,
          type: NotificationType.APPROVAL_REMINDER,
          title: `${e.user.name}'s expense is overdue for approval`,
          body: [describe(e), `Waiting on ${e.approver?.name ?? 'the finance team'} for more than ${hours} hours, with nobody to move it to.`].join('\n'),
          link: `/expenses/${e.id}`,
          actionLabel: 'Open the expense',
        });
      }
    });
  }

  /**
   * Tells each employee in a paid batch once, with their total, however many claims it covers.
   * The in-app notices are saved with the payment itself; the caller emails what this returns.
   */
  async batchPaid(tx: Prisma.TransactionClient, tenantId: string, batchId: string): Promise<Notice[]> {
    const payouts = await tx.payout.findMany({
      where: { batchId, tenantId, user: { status: UserStatus.ACTIVE } },
      select: {
        userId: true,
        amount: true,
        reference: true,
        batch: { select: { currency: true, reference: true } },
        expenses: { include: CLAIM_INCLUDE, orderBy: { expenseDate: 'asc' } },
      },
    });
    const notices = payouts.map((p): Notice => {
      const one = p.expenses.length === 1;
      const listed = p.expenses.slice(0, 10).map(describe);
      if (p.expenses.length > listed.length) listed.push(`and ${p.expenses.length - listed.length} more`);
      return {
        tenantId,
        userId: p.userId,
        type: NotificationType.EXPENSE_PAID,
        title: one ? 'Your expense has been paid' : `${p.expenses.length} of your expenses have been paid`,
        body: [`${p.batch.currency} ${p.amount.toFixed(2)} in total. Payment reference: ${p.reference ?? p.batch.reference}`, ...listed].join('\n'),
        link: one ? `/expenses/${p.expenses[0].id}` : '/expenses',
        actionLabel: one ? 'Open the expense' : 'See your expenses',
      };
    });
    await tx.notification.createMany({ data: notices.map((n) => ({ tenantId, userId: n.userId, type: n.type, title: n.title, body: n.body, link: n.link })) });
    return notices;
  }

  /** Emails notices that are already saved, and sends them to devices. One that fails does not stop the rest. */
  async emailAll(notices: Notice[]): Promise<void> {
    for (const n of notices) {
      try {
        const user = await this.prisma.user.findFirst({ where: { id: n.userId, tenantId: n.tenantId, status: UserStatus.ACTIVE } });
        if (!user) continue;
        await this.email(user.email, n);
        await this.toDevices(user, n);
      } catch (err) {
        this.logger.error(`Email "${n.title}" to user ${n.userId} failed: ${String(err)}`);
      }
    }
  }

  /** Sent to the person themselves, so a change they did not make does not go unnoticed. */
  async bankDetailsChanged(actor: AuthUser, what: string): Promise<void> {
    await this.deliver({
      tenantId: actor.tenantId,
      userId: actor.id,
      type: NotificationType.BANK_DETAILS_CHANGED,
      title: 'Your bank details were changed',
      body: `${what}\nIf you did not do this, change your password and tell your company's admin straight away.`,
      link: '/account',
      actionLabel: 'Check your bank details',
    });
  }

  /**
   * Tells finance and admins, including whoever did it, that the bank file layout changed.
   * Saved with the change itself, so it cannot be lost; the caller emails what this returns.
   */
  async bankFileLayoutChanged(tx: Prisma.TransactionClient, actor: AuthUser, what: string[]): Promise<Notice[]> {
    const { tenantId } = actor;
    const people = await tx.user.findMany({
      where: { tenantId, status: UserStatus.ACTIVE, roles: { hasSome: [Role.FINANCE, Role.ADMIN] } },
      select: { id: true },
    });
    const notices = people.map(({ id }): Notice => ({
      tenantId,
      userId: id,
      type: NotificationType.BANK_FILE_LAYOUT_CHANGED,
      title: `${actor.name} changed the bank file layout`,
      body: [...what, "The layout decides which account the bank pays. Compare it with your bank's sample before you upload the next file. If nobody expected this change, do not upload one."].join('\n'),
      link: '/admin/bank-file',
      actionLabel: 'Check the layout',
    }));
    await tx.notification.createMany({ data: notices.map((n) => ({ tenantId, userId: n.userId, type: n.type, title: n.title, body: n.body, link: n.link })) });
    return notices;
  }

  /** A budget reached one of its alert thresholds. */
  async budgetAlert(tenantId: string, userIds: string[], alert: { title: string; lines: string[] }): Promise<void> {
    for (const userId of userIds) {
      await this.deliver({
        tenantId,
        userId,
        type: NotificationType.BUDGET_ALERT,
        title: alert.title,
        body: alert.lines.join('\n'),
        link: '/budgets',
        actionLabel: 'See budgets',
      });
    }
  }

  private async aboutWaitingClaim(tenantId: string, expenseId: string, fn: (e: Claim) => Promise<void>): Promise<void> {
    try {
      const e = await this.prisma.expense.findFirst({ where: { id: expenseId, tenantId, status: ExpenseStatus.SUBMITTED }, include: CLAIM_INCLUDE });
      if (e) await fn(e);
    } catch (err) {
      this.logger.error(`Approval notification for expense ${expenseId} failed: ${String(err)}`);
    }
  }

  /**
   * Notifies everyone who can decide the step a claim is waiting on: one person and whoever is
   * covering for them, or a role. Returns who was told.
   */
  private async notifyApprovers(
    e: Claim,
    notice: { type: NotificationType; title: string; lines: string[] },
    exceptId?: string,
  ): Promise<string[]> {
    const told = await this.approversOf(e, exceptId);
    await this.askToApprove(e, notice, told);
    return told.map((r) => r.userId);
  }

  /** Asks these people to approve this one claim, with a link to do so where that is allowed. */
  private async askToApprove(e: Claim, notice: { type: NotificationType; title: string; lines: string[] }, told: { userId: string; lines: string[] }[]): Promise<void> {
    const broken = breachesOf(e);
    const rules = broken.length > 0 ? [`Breaks ${broken.length === 1 ? 'a spending rule' : `${broken.length} spending rules`}:`, ...broken.map((b) => oneLine(b.message))] : [];
    const noReceipt = e.missingReceiptReason ? [`No receipt: ${e.missingReceiptReason}`] : [];
    const billed = billedNote(e);
    const approve = told.length > 0 ? await this.approvable(e) : undefined;
    for (const r of told) {
      await this.deliver({
        tenantId: e.tenantId,
        userId: r.userId,
        type: notice.type,
        title: notice.title,
        body: [describe(e), ...(billed ? [billed.text] : []), ...noReceipt, ...notice.lines, ...r.lines, ...rules].join('\n'),
        link: `/expenses/${e.id}`,
        actionLabel: 'Review it',
        approve,
      });
    }
  }

  /** Who can decide the step a claim is waiting on, with what each of them should know about that. */
  private async approversOf(e: Claim, exceptId?: string): Promise<{ userId: string; lines: string[] }[]> {
    const recipients: { userId: string; lines: string[] }[] = [];
    if (e.approverId) {
      recipients.push({ userId: e.approverId, lines: [] });
      const delegateId = await this.delegateFor(e.tenantId, e.id, e.approverId);
      if (delegateId) recipients.push({ userId: delegateId, lines: [`You are covering approvals for ${e.approver?.name ?? 'a colleague'}.`] });
    } else if (e.awaitingRole) {
      const holders = await this.prisma.user.findMany({
        where: {
          tenantId: e.tenantId,
          status: UserStatus.ACTIVE,
          roles: { has: e.awaitingRole },
          // Not the ones who approve another step of this claim.
          approvalSteps: { none: { expenseId: e.id, status: ApprovalStepStatus.WAITING } },
          stepDecisions: { none: { expenseId: e.id, status: ApprovalStepStatus.APPROVED } },
        },
        select: { id: true },
      });
      recipients.push(...holders.map((u) => ({ userId: u.id, lines: [] })));
    }
    return recipients.filter((r) => r.userId !== e.userId && r.userId !== exceptId);
  }

  /** Claims submitted together: one message for each first approver, however many of them are theirs to decide. */
  async reportSubmitted(actor: AuthUser, report: { id: string; title: string }, expenseIds: string[]): Promise<void> {
    try {
      const claims = await this.prisma.expense.findMany({ where: { id: { in: expenseIds }, tenantId: actor.tenantId }, include: CLAIM_INCLUDE, orderBy: [{ expenseDate: 'asc' }, { id: 'asc' }] });
      const theirs = new Map<string, { claims: Claim[]; lines: Set<string> }>();
      for (const e of claims) {
        for (const { userId, lines } of await this.approversOf(e, actor.id)) {
          const mine = theirs.get(userId) ?? { claims: [], lines: new Set<string>() };
          theirs.set(userId, mine);
          mine.claims.push(e);
          for (const line of lines) mine.lines.add(line);
        }
      }
      for (const [userId, mine] of theirs) {
        // Just one is theirs: the message it would get alone, which can be answered from the email.
        if (mine.claims.length === 1) {
          const [e] = mine.claims;
          await this.askToApprove(e, { type: NotificationType.EXPENSE_SUBMITTED, title: `${e.user.name} sent you an expense to approve`, lines: [`Part of the expense report “${report.title}”.`] }, [{ userId, lines: [...mine.lines] }]);
          continue;
        }
        const look = (e: Claim) => [e.missingReceiptReason !== null && 'no receipt', breachesOf(e).length > 0 && 'breaks a spending rule', billedNote(e)?.look && 'check the converted amount'].filter(Boolean).join(', ');
        const listed = mine.claims.slice(0, 10).map((e) => [describe(e), look(e)].filter(Boolean).join(': '));
        if (mine.claims.length > listed.length) listed.push(`and ${mine.claims.length - listed.length} more`);
        const total = mine.claims.reduce((sum, e) => sum.add(e.amount), new Prisma.Decimal(0));
        await this.deliver({
          tenantId: actor.tenantId,
          userId,
          type: NotificationType.EXPENSE_SUBMITTED,
          title: `${actor.name} sent you ${mine.claims.length} expenses to approve: ${report.title}`,
          body: [`${mine.claims[0].currency} ${total.toFixed(2)} in total`, ...mine.lines, ...listed].join('\n'),
          link: `/expense-reports/${report.id}`,
          actionLabel: 'Review the report',
        });
      }
    } catch (err) {
      this.logger.error(`Notification for expense report ${report.id} failed: ${String(err)}`);
    }
  }

  /** Tells the delegate, and the delegator when someone else made the change. */
  async delegationChanged(
    actor: AuthUser,
    d: { startDate: string; endDate: string; delegator: { id: string; name: string }; delegate: { id: string; name: string } },
    change: 'created' | 'cancelled',
  ): Promise<void> {
    const dates = d.startDate === d.endDate ? `on ${d.startDate}` : `from ${d.startDate} to ${d.endDate}`;
    const created = change === 'created';
    const base = { tenantId: actor.tenantId, type: NotificationType.DELEGATION_CHANGED };
    const notices: Notice[] = [
      {
        ...base,
        userId: d.delegate.id,
        title: created ? `You are covering approvals for ${d.delegator.name}` : `You no longer cover approvals for ${d.delegator.name}`,
        body: created
          ? `${d.delegator.name}'s approvals are delegated to you ${dates}.\nClaims waiting on them appear in your Approvals list on those days.`
          : `The delegation ${dates} was cancelled.`,
        link: '/approvals',
        actionLabel: 'Open approvals',
      },
      {
        ...base,
        userId: d.delegator.id,
        title: created ? `${d.delegate.name} is covering your approvals` : `${d.delegate.name} no longer covers your approvals`,
        body: created ? `${actor.name} delegated your approvals ${dates}.` : `The delegation ${dates} was cancelled by ${actor.name}.`,
        link: '/account',
        actionLabel: 'See your delegations',
      },
    ];
    try {
      for (const n of notices) if (n.userId !== actor.id) await this.deliver(n);
    } catch (err) {
      this.logger.error(`Delegation notification failed: ${String(err)}`);
    }
  }

  /** Tells people relying on someone for cover that this person is now away on some of those days too. */
  async coverIsAway(tenantId: string, away: { id: string; name: string }, reliantIds: string[]): Promise<void> {
    try {
      for (const userId of reliantIds) {
        await this.deliver({
          tenantId,
          userId,
          type: NotificationType.DELEGATION_CHANGED,
          title: `${away.name} will also be away while covering your approvals`,
          body: `${away.name} has delegated their own approvals for some of the same days. They can still decide yours, or you can choose someone else.`,
          link: '/account',
          actionLabel: 'See your delegations',
        });
      }
    } catch (err) {
      this.logger.error(`Delegation notification failed: ${String(err)}`);
    }
  }

  /** The person covering this approver today, unless they approve another step of the claim. */
  private async delegateFor(tenantId: string, expenseId: string, approverId: string): Promise<string | undefined> {
    const row = await this.prisma.delegation.findFirst({
      where: { ...(await inForceToday(this.prisma, tenantId)), delegatorId: approverId },
      select: { delegateId: true },
    });
    if (!row) return undefined;
    const steps = await this.prisma.expenseApproval.findMany({ where: { tenantId, expenseId } });
    return cannotCover(row.delegateId, steps) ? undefined : row.delegateId;
  }

  async list(actor: AuthUser, limit: number, unreadOnly: boolean) {
    const where = { tenantId: actor.tenantId, userId: actor.id, ...(unreadOnly ? { readAt: null } : {}) };
    const [items, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        select: { id: true, type: true, title: true, body: true, link: true, readAt: true, createdAt: true },
      }),
      this.unreadCount(actor),
    ]);
    return { items, unread };
  }

  unreadCount(actor: AuthUser) {
    return this.prisma.notification.count({ where: { tenantId: actor.tenantId, userId: actor.id, readAt: null } });
  }

  async markRead(actor: AuthUser, id: string) {
    const res = await this.prisma.notification.updateMany({
      where: { id, tenantId: actor.tenantId, userId: actor.id, readAt: null },
      data: { readAt: new Date() },
    });
    if (res.count === 0) {
      const exists = await this.prisma.notification.count({ where: { id, tenantId: actor.tenantId, userId: actor.id } });
      if (!exists) throw new NotFoundException('Notification not found');
    }
  }

  async markAllRead(actor: AuthUser) {
    await this.prisma.notification.updateMany({
      where: { tenantId: actor.tenantId, userId: actor.id, readAt: null },
      data: { readAt: new Date() },
    });
  }

  /** One person's notification failing must not stop the next person's. */
  private async deliver(n: Notice) {
    try {
      await this.deliverOrThrow(n);
    } catch (err) {
      this.logger.error(`Notification "${n.title}" to user ${n.userId} failed: ${String(err)}`);
    }
  }

  private async deliverOrThrow(n: Notice) {
    const user = await this.prisma.user.findFirst({ where: { id: n.userId, tenantId: n.tenantId } });
    if (!user || user.status !== UserStatus.ACTIVE) return;
    await this.prisma.notification.create({
      data: { tenantId: n.tenantId, userId: n.userId, type: n.type, title: n.title, body: n.body, link: n.link },
    });
    await this.email(user.email, n, n.approve && (await this.approvalToken(user, n.approve)));
    await this.toDevices(user, n);
  }

  /** The same notice on the devices where this person turned notifications on. */
  private async toDevices(user: { id: string; roles: Role[] }, n: Notice) {
    for (const device of await this.push.devicesOf(n.tenantId, user.id)) {
      // A notification has no room to explain an overrun, a broken rule, a missing receipt or an odd amount, so such a claim is opened first.
      const approve = n.approve && n.approve.over.length + n.approve.breaches.length === 0 && !n.approve.noReceipt && !n.approve.oddRate ? await this.approvalToken(user, n.approve, device.id) : undefined;
      this.push.send(device, {
        title: n.title,
        // Push services refuse messages over 4 KB.
        body: n.body.length > 500 ? `${n.body.slice(0, 499)}…` : n.body,
        url: n.link,
        tag: n.link.startsWith('/expenses/') ? n.link : undefined,
        approve,
      });
    }
  }

  /** Looked up once per claim, however many people are told. Undefined leaves the Approve link out. */
  private async approvable(e: Claim): Promise<Approvable | undefined> {
    try {
      const { currentStep, submittedAt } = e;
      if (currentStep === null || submittedAt === null) return undefined;
      const { emailApprovals } = await this.prisma.tenant.findUniqueOrThrow({ where: { id: e.tenantId }, select: { emailApprovals: true } });
      if (!emailApprovals) return undefined;
      const later = await this.prisma.expenseApproval.count({ where: { tenantId: e.tenantId, expenseId: e.id, status: ApprovalStepStatus.WAITING } });
      return {
        claim: { id: e.id, tenantId: e.tenantId, position: currentStep, submittedAt },
        over: await this.prisma.$transaction((tx) => budgetsOver(tx, e)),
        breaches: breachesOf(e),
        noReceipt: e.missingReceiptReason !== null,
        oddRate: billedNote(e)?.look ?? false,
        lastStep: later === 0,
      };
    } catch (err) {
      this.logger.error(`Approval link for expense ${e.id} failed: ${String(err)}`);
      return undefined;
    }
  }

  /**
   * A token that lets this person approve this step of the claim, as submitted now, without
   * signing in. Without one the email or notification still goes out and leads to the app.
   */
  private async approvalToken(user: { id: string; roles: Role[] }, { claim, over, breaches, lastStep }: Approvable, pushDeviceId?: string): Promise<string | undefined> {
    if (mustOpenToApprove(over, breaches, user.roles, lastStep)) return undefined;
    try {
      const { token, hash } = newToken();
      await this.prisma.approvalLink.create({
        data: {
          tenantId: claim.tenantId,
          userId: user.id,
          expenseId: claim.id,
          position: claim.position,
          submittedAt: claim.submittedAt,
          tokenHash: hash,
          pushDeviceId,
          expiresAt: new Date(Date.now() + APPROVAL_LINK_DAYS * 86_400_000),
        },
      });
      return token;
    } catch (err) {
      this.logger.error(`Approval link for expense ${claim.id} failed: ${String(err)}`);
      return undefined;
    }
  }

  private async email(to: string, n: Notice, token?: string) {
    // After the #, so browsers leave the token out of requests, and it stays out of web server logs.
    const approveUrl = token && `${this.env.webAppUrl}/approve#${token}`;
    const open = { label: n.actionLabel, url: `${this.env.webAppUrl}${n.link}` };
    const { text, html } = renderEmail({
      heading: n.title,
      lines: [
        ...n.body.split('\n'),
        ...(approveUrl
          ? [`Approve works without signing in for ${APPROVAL_LINK_DAYS} days. Do not forward this email: anyone who has it can approve this claim as you.`]
          : []),
      ],
      ...(approveUrl ? { action: { label: 'Approve', url: approveUrl }, secondary: open } : { action: open }),
    });
    await this.mail.send({ to, subject: n.title, text, html });
  }
}
