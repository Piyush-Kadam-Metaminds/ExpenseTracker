import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

const ATTEMPTS = 6;

/**
 * Runs fn in a SERIALIZABLE transaction, so check-then-write races (submit vs. deactivate,
 * submit vs. receipt removal) fail one side instead of both succeeding. Postgres also fails
 * transactions that only looked as if they might clash, so a failed one is tried again; every
 * check in fn then runs on fresh data. After that it becomes a 409 the client can retry.
 * fn may run more than once: it must reset anything it assigns outside itself.
 */
export async function serializable<T>(prisma: PrismaService, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (e) {
      if (!isClash(e)) throw e;
      if (attempt === ATTEMPTS) throw new ConflictException('Someone else changed this at the same moment. Please try again.');
      // A random, growing pause, so two that clashed do not clash again in step.
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * 2 ** attempt));
    }
  }
}

/** Prisma reports a clash as P2034, except from a raw query: there it is P2010 with Postgres's own code. */
function isClash(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return e.code === 'P2034' || (e.code === 'P2010' && (e.meta?.code === '40001' || e.meta?.code === '40P01'));
}
