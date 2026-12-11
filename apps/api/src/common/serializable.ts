import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Runs fn in a SERIALIZABLE transaction, so check-then-write races (submit vs. deactivate,
 * submit vs. receipt removal) fail one side instead of both succeeding. A serialization
 * failure becomes a 409 the client can retry.
 */
export async function serializable<T>(prisma: PrismaService, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034') {
      throw new ConflictException('Someone else changed this at the same moment. Please try again.');
    }
    throw e;
  }
}
