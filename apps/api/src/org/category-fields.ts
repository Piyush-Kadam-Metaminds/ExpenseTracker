import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { isRealDate } from '../common/dates';

export const FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'MONTH', 'TIME', 'CHOICE'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** Something a category asks about its claims, such as the seats of a subscription. Stored in ExpenseCategory.fields. */
export interface CategoryField {
  /** Names the answer in Expense.details. It never changes, so old claims keep theirs when the label does. */
  key: string;
  label: string;
  type: FieldType;
  /** Needed to submit, not to save a draft. */
  required: boolean;
  /** For CHOICE. */
  options?: string[];
  /** One out of use is no longer asked for, but names the answers given before. */
  active: boolean;
}

export type Details = Record<string, string | number>;

// Both columns are written only through the checks below.
export const fieldsOf = (category: { fields: Prisma.JsonValue }) => category.fields as unknown as CategoryField[];
export const detailsOf = (expense: { details: Prisma.JsonValue }) => expense.details as Details;

// No control characters, and no half characters, which the database refuses.
const TEXT = /^[^\p{Cc}\p{Cs}]{1,200}$/u;
const MONTH = /^(19|20)\d{2}-(0[1-9]|1[0-2])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^(19|20)\d{2}-\d{2}-\d{2}$/;

/**
 * The answers as they will be stored, or an error that says which one is wrong. Empty ones are left out.
 * One that the claim already has stays good, also when its choice has since left the list.
 */
export function checkDetails(fields: CategoryField[], sent: Record<string, unknown>, stored: Details = {}): Details {
  const details: Details = {};
  const known = new Map(fields.map((f) => [f.key, f]));
  for (const [key, raw] of Object.entries(sent)) {
    const field = known.get(key);
    if (!field) throw new BadRequestException('The fields of this category have changed. Open the form again');
    // Taken out of use while the form was open: no longer asked.
    if (!field.active) continue;
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (value === null || value === undefined || value === '') continue;
    const problem = value === stored[key] ? null : problemWith(field, value);
    if (problem) throw new BadRequestException(`${field.label}: ${problem}`);
    details[key] = value as string | number;
  }
  return details;
}

/** Only the answers that are fine so far, for a form that is still being filled in. */
export function usableDetails(fields: CategoryField[], sent: Record<string, unknown>): Details {
  const usable = fields.flatMap((f) => {
    const raw = sent[f.key];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    return f.active && value !== undefined && value !== null && value !== '' && problemWith(f, value) === null ? [[f.key, value as string | number]] : [];
  });
  return Object.fromEntries(usable) as Details;
}

function problemWith({ type, options }: CategoryField, value: unknown): string | null {
  if (type === 'NUMBER') {
    const ok = typeof value === 'number' && value >= 0 && value <= 1_000_000_000 && Number(value.toFixed(2)) === value;
    return ok ? null : 'enter a number from 0, with at most 2 decimals';
  }
  if (typeof value !== 'string') return 'enter text';
  if (type === 'DATE') return DATE.test(value) && isRealDate(value) ? null : 'enter a date';
  if (type === 'MONTH') return MONTH.test(value) ? null : 'enter a month';
  if (type === 'TIME') return TIME.test(value) ? null : 'enter a time';
  if (type === 'CHOICE') return options?.includes(value) ? null : 'choose one from the list';
  return TEXT.test(value) ? null : 'use at most 200 characters on one line';
}

/** What must still be filled in before the claim can be submitted. */
export function missingDetails(fields: CategoryField[], details: Details): string[] {
  return fields.filter((f) => f.active && f.required && details[f.key] === undefined).map((f) => f.label);
}

/** "Seats: 5; Renewal date: 2027-03-01", in the category's order. */
export function detailsText(fields: CategoryField[], details: Details): string {
  return fields.filter((f) => details[f.key] !== undefined).map((f) => `${f.label}: ${details[f.key]}`).join('; ');
}
