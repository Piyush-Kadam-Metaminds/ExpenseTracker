import { ExpenseStatus } from '@prisma/client';

/** What a report file says, before it becomes a spreadsheet or a PDF. */

export const MAX_SHEET = 50_000;
/** Often around 300 pages. Longer lists are no use on paper, and take long to lay out. */
export const MAX_PDF = 5_000;

export const STATUS: Partial<Record<ExpenseStatus, string>> = { APPROVED: 'Approved', SCHEDULED: 'Scheduled for payment', PAID: 'Paid' };

export type Kind = 'text' | 'date' | 'money' | 'count' | 'percent' | 'hours';
/** Dates are YYYY-MM-DD and amounts are decimal text, exactly as stored. */
export type Value = string | number | null;

export interface Column {
  heading: string;
  kind: Kind;
  /** In characters, roughly. */
  width: number;
}

export interface Table {
  title: string;
  columns: Column[];
  rows: Value[][];
  note?: string;
}

/** Says what the file covers, so it still makes sense once it has been passed on. */
export type About = [label: string, value: string][];

export const moneyText = (amount: { toString(): string }, currency: string) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(amount));

export const countText = (n: number, one = 'claim', many = 'claims') => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

const dayFormat = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const dayText = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`));
export const periodText = (r: { from: string; to: string }) => `${dayText(r.from)} to ${dayText(r.to)}`;
export const madeBy = (actor: { name: string }, timezone: string) =>
  `${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date())}, by ${actor.name}`;

/** Characters that XML does not allow and that no font draws. */
// eslint-disable-next-line no-control-regex
export const withoutControls = (text: string) => text.replace(/\p{Surrogate}/gu, '\uFFFD').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
