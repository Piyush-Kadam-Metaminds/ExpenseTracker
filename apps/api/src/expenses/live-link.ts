import { Prisma, UserStatus } from '@prisma/client';

/**
 * The approval link with its owner, if it may still be used: not expired or deleted, its owner
 * active, email approvals on, and no password change since it was sent. Checked when the link
 * arrives and again inside the decision's transaction.
 */
export async function liveLink(db: Pick<Prisma.TransactionClient, 'approvalLink'>, tenantId: string, id: string) {
  const link = await db.approvalLink.findFirst({
    where: { id, tenantId, expiresAt: { gt: new Date() }, user: { status: UserStatus.ACTIVE }, tenant: { emailApprovals: true } },
    include: { user: { select: { id: true, tenantId: true, name: true, email: true, roles: true, passwordChangedAt: true } } },
  });
  if (!link) return null;
  const { passwordChangedAt } = link.user;
  return passwordChangedAt && passwordChangedAt >= link.createdAt ? null : link;
}
