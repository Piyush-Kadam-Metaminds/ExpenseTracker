import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalLink, ApprovalStepStatus } from '@prisma/client';
import { mustOpenToApprove } from '../budgets/budget-control';
import { AuthUser } from '../common/auth-user';
import { sha256Hex } from '../common/security';
import { PrismaService } from '../prisma/prisma.service';
import { asSystem, setRequestActor, setRequestTenant } from '../prisma/tenant-context';
import { ExpensesService } from './expenses.service';
import { liveLink } from './live-link';

/**
 * Turns the token in an approval email or notification into the one thing it allows: seeing and approving one
 * step of one submission, as the person it was sent to. It never signs anyone in.
 */
@Injectable()
export class ApprovalLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly expenses: ExpensesService,
  ) {}

  /** What the person needs to see before approving. */
  async view(token: string) {
    const { actor, link } = await this.open(token);
    const e = await this.expenses.get(actor, link.expenseId).catch(this.hiddenIsNotWaiting);
    const current = e.submittedAt?.getTime() === link.submittedAt.getTime() && e.currentStep === link.position;
    if (!current || !e.permissions.canDecide) throw this.notWaiting();
    const over = e.budgets.filter((b) => b.remainingAfter.lt(0));
    const last = !e.approvalSteps.some((s) => s.status === ApprovalStepStatus.WAITING);
    return {
      approver: actor.name,
      onBehalfOf: e.approver && e.approver.id !== actor.id ? e.approver.name : null,
      expense: {
        id: e.id,
        filedBy: e.user.name,
        merchant: e.merchant,
        description: e.description,
        amount: e.amount,
        currency: e.currency,
        expenseDate: e.expenseDate,
        category: e.category.name,
        department: e.department?.name ?? null,
        project: e.project?.name ?? null,
        receipts: e.receipts.length,
        missingReceiptReason: e.missingReceiptReason,
        billedNote: e.billedNote,
      },
      // Set when pressing Approve here would be refused, so the page can send them to the claim instead.
      mustOpen: mustOpenToApprove(over, e.breaches, actor.roles, last),
      brokenRules: e.breaches.map((b) => ({ message: b.message, effect: b.effect })),
      overBudget: over.map((b) => ({ name: b.name, control: b.control, by: b.remainingAfter.neg() })),
    };
  }

  async approve(token: string) {
    const { actor, link } = await this.open(token);
    await this.expenses.approveByLink(actor, link.expenseId, link).catch(this.hiddenIsNotWaiting);
    return { approved: true };
  }

  /** The link's owner, if the link may still be used. From here on row-level security applies as for a session. */
  private async open(token: string): Promise<{ actor: AuthUser; link: ApprovalLink }> {
    // Nobody is signed in, so the company is only known once the link is found.
    const found = await asSystem(() =>
      this.prisma.approvalLink.findUnique({ where: { tokenHash: sha256Hex(token) }, select: { id: true, tenantId: true } }),
    );
    if (!found) throw this.invalid();
    setRequestTenant(found.tenantId);
    const link = await liveLink(this.prisma, found.tenantId, found.id);
    if (!link) throw this.invalid();
    const { user } = link;
    setRequestActor(user.id);
    const mine = await this.prisma.expenseApproval.count({
      where: {
        tenantId: link.tenantId,
        expenseId: link.expenseId,
        position: link.position,
        status: ApprovalStepStatus.APPROVED,
        decidedById: user.id,
        expense: { submittedAt: link.submittedAt },
      },
    });
    if (mine > 0) throw new ConflictException('You have already approved this claim.');
    return { actor: { id: user.id, tenantId: user.tenantId, roles: user.roles, name: user.name, email: user.email }, link };
  }

  /** They could see the claim when the email was sent, so "not found" would only confuse. */
  private readonly hiddenIsNotWaiting = (err: unknown): never => {
    throw err instanceof NotFoundException ? this.notWaiting() : err;
  };

  private invalid() {
    return new BadRequestException('This approval link is invalid or has expired. Sign in to see what is waiting for you.');
  }

  private notWaiting() {
    return new ConflictException('This claim is no longer waiting for your approval, or it was changed since you were asked. Sign in to see it.');
  }
}
