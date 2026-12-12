import { todayIn } from './format';

export interface Range { from: string; to: string }

export const PERIOD_LABEL = {
  month: 'This month',
  'last-month': 'Last month',
  'fiscal-year': 'This fiscal year',
  'last-fiscal-year': 'Last fiscal year',
  '12-months': 'Last 12 months',
  custom: 'Other dates',
} as const;
export type Period = keyof typeof PERIOD_LABEL;
export const isPeriod = (v: string | null): v is Period => v !== null && Object.hasOwn(PERIOD_LABEL, v);

const iso = (year: number, month: number, date: number) => new Date(Date.UTC(year, month, date)).toISOString().slice(0, 10);

/** The dates a period covers. One that has not ended runs to today. */
export function rangeOf(period: Exclude<Period, 'custom'>, timezone: string, fiscalYearStartMonth: number): Range {
  const today = todayIn(timezone);
  const [y, m, d] = today.split('-').map(Number);
  const month = m - 1;
  const fiscalYear = m >= fiscalYearStartMonth ? y : y - 1;
  const start = fiscalYearStartMonth - 1;
  switch (period) {
    case 'month':
      return { from: iso(y, month, 1), to: today };
    case 'last-month':
      return { from: iso(y, month - 1, 1), to: iso(y, month, 0) };
    case 'fiscal-year':
      return { from: iso(fiscalYear, start, 1), to: today };
    case 'last-fiscal-year':
      return { from: iso(fiscalYear - 1, start, 1), to: iso(fiscalYear, start, 0) };
    case '12-months':
      // The day after this date last year. On 29 February that is 1 March.
      return { from: iso(y - 1, month, Math.min(d, new Date(Date.UTC(y - 1, month + 1, 0)).getUTCDate()) + 1), to: today };
  }
}
