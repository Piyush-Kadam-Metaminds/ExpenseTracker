import { ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { PrismaService } from '../prisma/prisma.service';
import { currentDbContext } from '../prisma/tenant-context';

const ATTEMPTS = 6;
/** How long to wait for a turn before giving up. */
const MAX_WAIT_MS = 10_000;
/**
 * After this long the next one may start alongside, so one stuck on a lock does not stop the
 * company. That is safe: turns only avoid clashes, and Postgres still catches any there are.
 */
const MAX_TURN_MS = 2_000;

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
 *
 * Anything read before calling this can be seconds old by the time fn runs. fn must read again
 * whatever it decides on, including whether the caller may still do this.
 *
 * timeoutMs is for the rare fn that has much to do; Prisma stops others after 5 seconds.
 */
export function serializable<T>(prisma: PrismaService, fn: (tx: Prisma.TransactionClient) => Promise<T>, timeoutMs?: number): Promise<T> {
  if (insideTurn.getStore()) throw new Error('serializable() was called inside another serializable()');
  const { tenantId } = currentDbContext();
  return tenantId ? inTurn(tenantId, () => attempt(prisma, fn, timeoutMs)) : attempt(prisma, fn, timeoutMs);
}

async function attempt<T>(prisma: PrismaService, fn: (tx: Prisma.TransactionClient) => Promise<T>, timeout?: number): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await prisma.$transaction(fn, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2028') throw new TookTooLong();
      if (!isClash(e)) throw e;
      if (tries === ATTEMPTS) throw tooBusy();
      // A random, growing pause, so two that clashed do not clash again in step.
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * 2 ** tries));
    }
  }
}

const tooBusy = () => new ConflictException('Someone else changed this at the same moment. Please try again.');

/** The transaction ran out of time, so the database undid it. */
export class TookTooLong extends ServiceUnavailableException {
  constructor() {
    super('This took too long, so nothing was saved. Please try again in a moment.');
  }
}

/** The turn never came. Nothing was done, and nothing will be. */
export class QueueTimeout extends ConflictException {
  constructor() {
    super('Too many people are changing claims right now. Nothing was saved. Please try again in a moment.');
  }
}

/** The end of each company's queue. */
const queues = new Map<string, Promise<void>>();
const insideTurn = new AsyncLocalStorage<true>();
const logger = new Logger('Serializable');

/**
 * Runs work after everything this company queued before it, whether that worked or not. Waiting
 * happens here, before a transaction starts, so it holds no database connection, and the
 * transaction sees what the ones before it changed.
 */
async function inTurn<T>(tenantId: string, work: () => Promise<T>): Promise<T> {
  const before = queues.get(tenantId);
  let pass!: () => void;
  const turn = new Promise<void>((resolve) => (pass = resolve));
  const end = (before ?? Promise.resolve()).then(() => turn);
  queues.set(tenantId, end);
  void end.then(() => {
    if (queues.get(tenantId) === end) queues.delete(tenantId);
  });
  let limit: NodeJS.Timeout | undefined;
  try {
    if (before && !(await endsWithin(before, MAX_WAIT_MS))) {
      logger.warn(`Company ${tenantId}: a change was refused after waiting ${MAX_WAIT_MS / 1000} s for its turn`);
      throw new QueueTimeout();
    }
    limit = setTimeout(pass, MAX_TURN_MS);
    return await insideTurn.run(true, work);
  } finally {
    clearTimeout(limit);
    pass();
  }
}

async function endsWithin(promise: Promise<void>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<false>((resolve) => (timer = setTimeout(resolve, ms, false)));
  try {
    return await Promise.race([promise.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Prisma reports a clash as P2034, except from a raw query: there it is P2010 with Postgres's own code. */
function isClash(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError)) return false;
  return e.code === 'P2034' || (e.code === 'P2010' && (e.meta?.code === '40001' || e.meta?.code === '40P01'));
}
