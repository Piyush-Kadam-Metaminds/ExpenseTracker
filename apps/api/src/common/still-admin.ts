import { ForbiddenException } from '@nestjs/common';
import { Prisma, Role, UserStatus } from '@prisma/client';
import { AuthUser } from './auth-user';

/** For inside serializable(): a change can wait its turn for seconds, and the role may be gone by then. */
export async function assertStillAdmin(tx: Prisma.TransactionClient, actor: AuthUser): Promise<void> {
  const admin = await tx.user.count({ where: { id: actor.id, tenantId: actor.tenantId, status: UserStatus.ACTIVE, roles: { has: Role.ADMIN } } });
  if (admin === 0) throw new ForbiddenException('You are no longer an admin here');
}
