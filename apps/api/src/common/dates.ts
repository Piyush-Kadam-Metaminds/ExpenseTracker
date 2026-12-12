/** Today's calendar date in the given time zone, as YYYY-MM-DD. */
export function todayIn(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
}

/** A date-only column value as YYYY-MM-DD. */
export function toDateString(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** YYYY-MM-DD as a date-only column value. */
export function fromDateString(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

/** False for impossible dates such as 2026-02-30. */
export function isRealDate(date: string): boolean {
  const parsed = fromDateString(date);
  return !Number.isNaN(parsed.getTime()) && toDateString(parsed) === date;
}
