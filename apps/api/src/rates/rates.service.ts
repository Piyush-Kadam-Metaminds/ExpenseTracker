import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { toDateString } from '../common/dates';
import { APP_ENV, AppEnv } from '../config/env';

/** It usually answers within a second, but now and then takes several. */
const TIMEOUT_MS = 10_000;
/** The rate of a day can still change on that day and shortly after. */
const KEEP_MS = 60 * 60_000;
const MAX_KEPT = 5_000;
/** On a day without trade, the rate of the last one before it. */
const MAX_DAYS_OLD = 7;

/**
 * Daily exchange rates from a service that speaks like frankfurter.dev, which collects them from central
 * banks. It is asked for two currency codes and a date, and learns nothing about who asks.
 */
@Injectable()
export class RatesService {
  private readonly logger = new Logger(RatesService.name);
  private readonly kept = new Map<string, { until: number; rate: Prisma.Decimal | null }>();

  constructor(@Inject(APP_ENV) private readonly env: AppEnv) {}

  /** What one unit of `from` was worth in `to` on that day. Null when it is not known, also when the service does not answer. */
  async rate(from: string, to: string, date: string): Promise<Prisma.Decimal | null> {
    if (!this.env.ratesUrl) return null;
    const key = `${from} ${to} ${date}`;
    const known = this.kept.get(key);
    if (known && known.until > Date.now()) return known.rate;
    try {
      const rate = await this.ask(from, to, date);
      if (this.kept.size >= MAX_KEPT) this.kept.clear();
      this.kept.set(key, { until: Date.now() + KEEP_MS, rate });
      return rate;
    } catch (e) {
      this.logger.warn(`No exchange rate for ${key}: ${String(e)}`);
      return null;
    }
  }

  private async ask(from: string, to: string, date: string): Promise<Prisma.Decimal | null> {
    const url = `${this.env.ratesUrl}/rates?${new URLSearchParams({ base: from, quotes: to, date }).toString()}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error', headers: { accept: 'application/json' } });
    // It does not know the currency.
    if (res.status === 404 || res.status === 422) return null;
    if (!res.ok) throw new Error(`the service answered ${res.status}`);
    const [found] = (await res.json()) as { date?: unknown; base?: unknown; quote?: unknown; rate?: unknown }[];
    if (!found) return null;
    const oldest = toDateString(new Date(Date.parse(date) - MAX_DAYS_OLD * 86_400_000));
    if (found.base !== from || found.quote !== to || typeof found.date !== 'string' || typeof found.rate !== 'number' || !(found.rate > 0) || !Number.isFinite(found.rate)) throw new Error('the answer was not understood');
    if (found.date > date || found.date < oldest) return null;
    // As many decimals as the database keeps. A rial is worth 0.0000005 dollars, and bills in it are long numbers.
    const rate = new Prisma.Decimal(found.rate).toDecimalPlaces(14);
    return rate.gt(0) && rate.lt(1e9) ? rate : null;
  }
}
