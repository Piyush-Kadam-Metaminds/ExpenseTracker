import { ReportFrequency } from '@prisma/client';
import { fromDateString, toDateString } from '../common/dates';
import { Range } from './slice';

const DAY_MS = 24 * 60 * 60 * 1000;
const utc = (year: number, month: number, day: number) => toDateString(new Date(Date.UTC(year, month, day)));

/** The latest sending date up to and including `today`: a Monday, or the 1st of a month. */
export function latestSending(frequency: ReportFrequency, today: string): string {
  if (frequency === 'MONTHLY') return `${today.slice(0, 7)}-01`;
  const d = fromDateString(today);
  return toDateString(new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY_MS));
}

/** The first sending date after `day`. */
export function nextSending(frequency: ReportFrequency, day: string): string {
  const latest = fromDateString(latestSending(frequency, day));
  return frequency === 'MONTHLY' ? utc(latest.getUTCFullYear(), latest.getUTCMonth() + 1, 1) : toDateString(new Date(latest.getTime() + 7 * DAY_MS));
}

/** The full week or month that ended just before a sending date. */
export function periodBefore(frequency: ReportFrequency, sendingDate: string): Range {
  const d = fromDateString(sendingDate);
  const from = frequency === 'MONTHLY' ? utc(d.getUTCFullYear(), d.getUTCMonth() - 1, 1) : toDateString(new Date(d.getTime() - 7 * DAY_MS));
  return { from, to: toDateString(new Date(d.getTime() - DAY_MS)) };
}
