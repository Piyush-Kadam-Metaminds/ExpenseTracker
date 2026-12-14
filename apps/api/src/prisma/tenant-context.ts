import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Who the database should act for, carried through each request's async work.
 * tenantId comes from the verified session; system marks the few flows that run before a
 * tenant is known. With neither, row-level security returns no rows.
 */
export interface DbContext {
  tenantId?: string;
  system?: boolean;
  /** For the audit log: who is signed in, and where the request came from. Jobs have neither. */
  actorId?: string;
  ip?: string;
}

export const dbContext = new AsyncLocalStorage<DbContext>();

export function currentDbContext(): DbContext {
  return dbContext.getStore() ?? {};
}

/** Starts an empty context for one request; the auth guard fills in the tenant. */
export function runWithDbContext<T>(fn: () => T, ip?: string): T {
  return dbContext.run({ ip }, fn);
}

function requestContext(): DbContext {
  const store = dbContext.getStore();
  if (!store) throw new Error('No database context: runWithDbContext must wrap every request');
  return store;
}

/** Records the signed-in caller's tenant for the rest of this request. */
export function setRequestTenant(tenantId: string): void {
  requestContext().tenantId = tenantId;
}

/** Names the person in the audit log for what the rest of this request changes. Call it once they have proved who they are. */
export function setRequestActor(userId: string): void {
  requestContext().actorId = userId;
}

/**
 * Runs fn with row-level security lifted, for flows that must look across tenants before
 * anyone is signed in: register, sign-in, invite acceptance, password reset, and finding an
 * approval link by its token. Also used to list companies for the approval check
 * and the emailed reports. Keep it rare.
 */
export function asSystem<T>(fn: () => Promise<T>): Promise<T> {
  // Awaited inside the context: Prisma queries are lazy and run when awaited, so returning an
  // unawaited query would run it outside system mode.
  return dbContext.run({ ...currentDbContext(), system: true }, async () => await fn());
}

/** Runs fn as one tenant, outside a request (jobs, scripts, tests). */
export function asTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
  return dbContext.run({ tenantId }, async () => await fn());
}
