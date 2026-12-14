import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { currentDbContext, DbContext } from './tenant-context';

/** The SQL that tells row-level security and the audit log who is asking, for the current transaction only. */
function settings(client: PrismaClient | Prisma.TransactionClient, ctx: DbContext) {
  return client.$executeRaw`SELECT set_config('app.tenant_id', ${ctx.tenantId ?? ''}, true), set_config('app.system', ${ctx.system ? 'on' : ''}, true),
    set_config('app.actor_id', ${ctx.actorId ?? ''}, true), set_config('app.ip', ${ctx.ip ?? ''}, true)`;
}

function withTenantSettings(base: PrismaClient) {
  return base.$extends({
    query: {
      $allModels: {
        // Each standalone model query runs in a short transaction that first applies the settings.
        async $allOperations({ args, query }) {
          const ctx = currentDbContext();
          const [, result] = await base.$transaction([settings(base, ctx), query(args)]);
          return result;
        },
      },
    },
  });
}

type TxOptions = Parameters<PrismaClient['$transaction']>[1];

/**
 * Typed as the plain client, because the extension changes behaviour, not shapes. Only the
 * interactive $transaction form exists: the batched form would skip the tenant settings.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface PrismaService extends Omit<PrismaClient, '$transaction' | '$extends' | '$on' | '$connect' | '$disconnect'> {
  $transaction<R>(fn: (tx: Prisma.TransactionClient) => Promise<R>, options?: TxOptions): Promise<R>;
}

/**
 * Database client for the API. Every model query and every interactive transaction first sets
 * app.tenant_id (and app.system for the few pre-sign-in flows), which the row-level security
 * policies check. Without them the database returns no rows. Raw $queryRaw/$executeRaw calls
 * carry no settings, so on tenant tables they return nothing: use model queries.
 */
@Injectable()
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const base = new PrismaClient();
    const extended = withTenantSettings(base);

    const transaction = (arg: unknown, options?: unknown) => {
      if (typeof arg !== 'function') {
        throw new Error('Use an interactive transaction: batched $transaction([...]) would skip the tenant settings');
      }
      const fn = arg as (tx: Prisma.TransactionClient) => Promise<unknown>;
      // Interactive transactions run on the plain client: the settings are applied once at the
      // start, and every query on tx stays inside the transaction, however the callback is written.
      return base.$transaction(async (tx) => {
        await settings(tx, currentDbContext());
        return fn(tx);
      }, options as TxOptions);
    };

    const lifecycle = {
      onModuleInit: () => base.$connect(),
      onModuleDestroy: () => base.$disconnect(),
    };
    return new Proxy(extended, {
      get(target, prop, receiver) {
        if (prop === '$transaction') return transaction;
        if (prop === 'onModuleInit' || prop === 'onModuleDestroy') return lifecycle[prop];
        return Reflect.get(target, prop, receiver) as unknown;
      },
    }) as unknown as PrismaService;
  }

  onModuleInit(): Promise<void> {
    throw new Error('replaced in the constructor');
  }

  onModuleDestroy(): Promise<void> {
    throw new Error('replaced in the constructor');
  }
}
