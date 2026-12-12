import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalLink, ApprovalStepStatus, UserStatus } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { sha256Hex } from '../common/security';
import { PrismaService } from '../prisma/prisma.service';
import { asSystem, setRequestTenant } from '../prisma/tenant-context';
import { ExpensesService } from './expenses.service';

/**
 * Turns the token in an approval email into the one thing it allows: seeing and approving one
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
    const e = await this.expenses.get(actor, link.expenseId).catch((err: unknown) => {
      if (err instanceof NotFoundException) throw this.notWaiting();
      throw err;
    });
    const current = e.submittedAt?.getTime() === link.submittedAt.getTime() && e.currentStep === link.position;
    if (!current || !e.permissions.canDecide) throw this.notWaiting();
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
      },
      overBudget: e.budgets.filter((b) => b.remainingAfter.lt(0)).map((b) => ({ name: b.name, control: b.control, by: b.remainingAfter.neg() })),
    };
  }

  async approve(token: string) {
    const { actor, link } = await this.open(token);
    await this.expenses.approveFromEmail(actor, link.expenseId, link);
    return { approved: true };
  }

  /** The link's owner, if the link may still be used. From here on row-level security applies as for a session. */
  private async open(token: string): Promise<{ actor: AuthUser; link: ApprovalLink }> {
    // Nobody is signed in, so the company is only known once the link is found.
    const link = await asSystem(() => this.prisma.approvalLink.findUnique({ where: { tokenHash: sha256Hex(token) } }));
    if (!link || link.expiresAt <= new Date()) throw this.invalid();
    setRequestTenant(link.tenantId);
    const user = await this.prisma.user.findFirst({
      where: { id: link.userId, tenantId: link.tenantId, status: UserStatus.ACTIVE },
      include: { tenant: { select: { emailApprovals: true } } },
    });
    // A password change ends links sent before it, as it ends sessions.
    if (!user?.tenant.emailApprovals || (user.passwordChangedAt && user.passwordChangedAt >= link.createdAt)) throw this.invalid();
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

  private invalid() {
    return new BadRequestException('This approval link is invalid or has expired. Sign in to see what is waiting for you.');
  }

  private notWaiting() {
    return new ConflictException('This claim is no longer waiting for your approval, or it was changed since this email was sent. Sign in to see it.');
  }
}
