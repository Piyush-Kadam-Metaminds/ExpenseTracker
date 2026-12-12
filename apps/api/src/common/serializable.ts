import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { currentDbContext } from '../prisma/tenant-context';

const ATTEMPTS = 6;
/** Longer than any healthy queue; a stuck transaction ends after Prisma's 5 seconds. */
const MAX_WAIT_MS = 10_000;

/**
 * Runs fn in a SERIALIZABLE transaction, so check-then-write races (submit vs. deactivate,
 * submit vs. receipt removal) fail one side instead of both succeeding. Postgres also fails
 * transactions that only looked as if they might clash, so a failed one is tried again; every
 * check in fn then runs on fresh data. After that it becomes a 409 the client can retry.
 * fn may run more than once: it must reset anything it assigns outside itself.
 *
 * A company's transactions take turns, because they nearly always look like a clash: approving
 * adds up the budget that everyone else's approvals change. The turns are per API instance, so
 * trying again still matters when there are several. fn must not call serializable() itself: it
 * would wait for its own turn to end.
 */
export function serializable<T>(prisma: PrismaService, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const { tenantId } = currentDbContext();
  return tenantId ? inTurn(tenantId, () => attempt(prisma, fn)) : attempt(prisma, fn);
}

async function attempt<T>(prisma: PrismaService, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (e) {
      if (!isClash(e)) throw e;
      if (tries === ATTEMPTS) throw tooBusy();
      // A random, growing pause, so two that clashed do not clash again in step.
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * 2 ** tries));
    }
  }
}

const tooBusy = () => new ConflictException('Someone else changed this at the same moment. Please try again.');

/** The end of each company's queue. */
const queues = new Map<string, Promise<void>>();

/**
 * Runs work after everything this company queued before it, whether that worked or not. Waiting
 * happens here, before a transaction starts, so it holds no database connection, and the
 * transaction sees what the ones before it changed.
 */
async function inTurn<T>(tenantId: string, work: () => Promise<T>): Promise<T> {
  let waiting = true;
  let timer: NodeJS.Timeout | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Once it has started it must finish: its caller has to learn whether it was saved.
      if (!waiting) return;
      waiting = false;
      reject(tooBusy());
    }, MAX_WAIT_MS);
  });
  const result = (queues.get(tenantId) ?? Promise.resolve()).then(() => {
    if (!waiting) throw tooBusy();
    waiting = false;
    return work();
  });
  const end = result.then(
    () => undefined,
    () => undefined,
  );
  queues.set(tenantId, end);
  void end.then(() => {
    if (queues.get(tenantId) === end) queues.delete(tenantId);
  });
  try {
    return await Promise.race([result, tooLong]);
  } finally {
    clearTimeout(timer);
  }
}

/** Prisma reports a clash as P2034, except from a raw query: there it is P2010 with Postgres's own code. */
function isClash(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return e.code === 'P2034' || (e.code === 'P2010' && (e.meta?.code === '40001' || e.meta?.code === '40P01'));
}
