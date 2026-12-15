import type { BudgetControl, BudgetPeriod, ExpenseStatus, PaymentBatchStatus, PaymentMode, PayoutMode, PolicyEffect, PolicyKind } from './types';

/** A bill in another currency can have three decimals, as in Kuwait. */
export function money(amount: string | number, currency: string, decimals = 2): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: decimals }).format(Number(amount));
}

/** Short amounts for axes: ₹50K, ₹12L, ₹3Cr. The browser's own Indian short form writes thousands as T. */
export function shortMoney(amount: number, currency: string): string {
  if (currency !== 'INR') return new Intl.NumberFormat('en', { style: 'currency', currency, notation: 'compact' }).format(amount);
  const [size, unit] = amount >= 1e7 ? [1e7, 'Cr'] : amount >= 1e5 ? [1e5, 'L'] : amount >= 1e4 ? [1e3, 'K'] : [1, ''];
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(amount / size)}${unit}`;
}

export function day(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(
    new Date(iso.length === 10 ? `${iso}T00:00:00` : iso),
  );
}

export function dateTime(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

export const STATUS_LABEL: Record<ExpenseStatus, string> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Awaiting approval',
  SENT_BACK: 'Sent back',
  REJECTED: 'Rejected',
  APPROVED: 'Approved',
  SCHEDULED: 'Scheduled for payment',
  PAID: 'Paid',
};

export const PAYMENT_MODE_LABEL: Record<PaymentMode, string> = {
  CASH: 'Cash',
  PERSONAL_CARD: 'Personal card',
  CORPORATE_CARD: 'Corporate card',
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
  OTHER: 'Other',
};

export const ACTION_LABEL: Record<string, string> = {
  CREATED: 'Created',
  UPDATED: 'Edited',
  RECEIPT_ADDED: 'Added receipt',
  RECEIPT_REMOVED: 'Removed receipt',
  SUBMITTED: 'Submitted',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  SENT_BACK: 'Sent back',
  SCHEDULED: 'Scheduled for payment',
  PAID: 'Paid',
  ESCALATED: 'Escalated',
  UNSCHEDULED: 'Back to approved',
};

export const PAYOUT_MODE_LABEL: Record<PayoutMode, string> = {
  NEFT: 'NEFT',
  IMPS: 'IMPS',
  UPI: 'UPI',
  CHEQUE: 'Cheque',
  PAYROLL: 'Payroll',
};

export const BATCH_STATUS_LABEL: Record<PaymentBatchStatus, string> = { OPEN: 'To be paid', PAID: 'Paid', CANCELLED: 'Cancelled' };

export const BUDGET_CONTROL_LABEL: Record<BudgetControl, string> = {
  WARN: 'Warn only',
  EXTRA_APPROVAL: 'Finance must also approve',
  BLOCK: 'Block the claim',
};

export const POLICY_KIND_LABEL: Record<PolicyKind, string> = {
  CLAIM_LIMIT: 'Limit for one claim',
  DAY_LIMIT: 'Limit a day for each person',
  MONTH_LIMIT: 'Limit a month for each person',
  YEAR_LIMIT: 'Limit a year for each person or client',
  UNIT_LIMIT: 'Limit for each person, night or seat',
  ONCE_A_MONTH: 'One claim a month',
  MONTH_JUMP: 'Not much more than the month before',
  PROJECT_REQUIRED: 'Project needed',
  ALLOWED_ANSWERS: 'Only certain answers, such as the travel class',
  APPROVED_MERCHANTS: 'Approved merchants only',
  WEEKEND: 'Not on weekends',
  TIME_OF_DAY: 'Only at certain times, such as late cabs',
  TOO_OLD: 'Claim in time',
};

export const POLICY_EFFECT_LABEL: Record<PolicyEffect, string> = {
  WARN: 'Warn only',
  EXTRA_APPROVAL: 'Finance must also approve',
  BLOCK: 'Cannot be submitted',
};

export const BUDGET_PERIOD_LABEL: Record<BudgetPeriod, string> = {
  MONTH: 'Month',
  QUARTER: 'Fiscal quarter',
  YEAR: 'Fiscal year',
};

export const STEP_KIND_LABEL: Record<string, string> = {
  REPORTING_MANAGER: 'Reporting manager',
  PROJECT_MANAGER: 'Project manager',
  DEPARTMENT_HEAD: 'Department head',
  FINANCE: 'Finance team',
  SPECIFIC_USER: 'A named person',
};

export const STEP_STATUS_LABEL: Record<string, string> = {
  WAITING: 'Up next',
  PENDING: 'Waiting for decision',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  SENT_BACK: 'Sent back',
  SKIPPED: 'Skipped',
};

export function todayIn(timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
}

/** What being over a budget does to a claim. */
export const OVER_EFFECT: Record<BudgetControl, string> = {
  WARN: 'This is a warning only.',
  EXTRA_APPROVAL: 'Someone in finance must approve it.',
  BLOCK: 'It cannot be approved until finance raises the budget.',
};

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "1 Apr 2026 to 31 Mar 2027", with one or both days known. */
export const projectDays = ({ startsOn, endsOn }: { startsOn: string | null; endsOn: string | null }) =>
  startsOn && endsOn ? `${day(startsOn)} to ${day(endsOn)}` : startsOn ? `From ${day(startsOn)}` : endsOn ? `Until ${day(endsOn)}` : '';
