import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/** One that is out of use stays where it is, and goes nowhere else. */
export async function assertCostCenter(db: Pick<Prisma.TransactionClient, 'costCenter'>, tenantId: string, id: string, current: string | null): Promise<void> {
  const center = await db.costCenter.findFirst({ where: { id, tenantId } });
  if (!center) throw new BadRequestException('Cost centre not found');
  if (!center.active && id !== current) throw new BadRequestException(`The cost centre ${center.code} is no longer in use`);
}
