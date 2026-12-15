import { ACTION_LABEL, BATCH_STATUS_LABEL, BUDGET_CONTROL_LABEL, BUDGET_PERIOD_LABEL, day, money, PAYMENT_MODE_LABEL, PAYOUT_MODE_LABEL, POLICY_EFFECT_LABEL, POLICY_KIND_LABEL, STATUS_LABEL, STEP_KIND_LABEL } from './format';
import type { PolicyKind } from './types';

export interface AuditChange { field: string; label?: string; from: unknown; to: unknown; hidden?: true }
export interface AuditLine { entity: string; entityId: string; action: string; label: string; amount?: number; comment?: string; changes: AuditChange[] }
export interface AuditAct { id: string; at: string; person: { id: string; name: string } | null; ip: string | null; lines: AuditLine[]; unshown: number }

export const AUDIT_KIND_LABEL = { claims: 'Claims and receipts', payments: 'Payments', budgets: 'Budgets', people: 'People and sign-ins', settings: 'Company settings' } as const;

const ENTITY_LABEL: Record<string, string> = {
  Tenant: 'company',
  User: 'person',
  TwoStep: 'two-step sign-in of',
  Department: 'department',
  Project: 'project',
  ProjectMember: 'member of a project:',
  CostCenter: 'cost centre',
  ExpenseCategory: 'category',
  ExpenseSubcategory: 'sub-category',
  Expense: 'claim',
  ExpenseReport: 'expense report',
  Receipt: 'receipt',
  Budget: 'budget for',
  PaymentBatch: 'payment batch',
  Payout: 'payout to',
  Delegation: 'handover of approvals from',
  ApprovalRule: 'approval rule',
  PolicyRule: 'spending rule',
  ReportSchedule: 'emailed report of',
  BankAccount: 'bank details of',
  PushDevice: 'device that gets the notifications of',
  BankFileSetup: 'bank file layout',
  BankFile: 'bank file for payment batch',
};

const FIELD_LABEL: Record<string, string> = {
  active: 'In use',
  address: 'Address',
  allocated: 'Amount',
  auth: 'Second key',
  appSecret: 'Authenticator app',
  approvalSlaHours: 'Hours an approval may wait',
  answers: 'Allowed answers',
  approverId: 'Waiting for',
  awaitingRole: 'Waiting for the team',
  baseCurrency: 'Currency',
  batchId: 'Payment batch',
  billable: 'Billable to a client',
  billedAmount: 'Amount on the bill',
  billedCurrency: 'Currency on the bill',
  cancelledAt: 'Cancelled',
  categoryId: 'Category',
  cgst: 'CGST',
  control: 'When it runs over',
  costCenterId: 'Cost centre',
  currency: 'Currency',
  delegateId: 'Given to',
  delegatorId: 'Given by',
  departmentId: 'Department',
  emailApprovals: 'Approving from email',
  days: 'Days',
  dayRate: "Day's exchange rate",
  effect: 'When a claim breaks it',
  employeeCode: 'Employee code',
  endDate: 'Last day',
  endsOn: 'Last day',
  entraTenantId: 'Microsoft Entra tenant ID',
  expenseDate: 'Date of expense',
  expenseId: 'Claim',
  fieldKey: 'Field',
  fields: 'Asks for',
  fiscalYearStartMonth: 'First month of the fiscal year',
  fromTime: 'From',
  glCode: 'GL code',
  googleDomain: 'Google Workspace domain',
  gstCredit: 'GST credit',
  gstin: 'GSTIN',
  endpoint: 'Address for notifications',
  headId: 'Head',
  igst: 'IGST',
  inviteTokenHash: 'Invite link',
  invoiceNumber: 'Invoice number',
  kind: 'Kind',
  lastSignInAt: 'Last signed in',
  layout: 'File layout',
  legalName: 'Registered name',
  lockedUntil: 'Sign-in blocked until',
  managerId: 'Manager',
  limit: 'Limit',
  merchants: 'Approved merchants',
  mimeType: 'File type',
  minAmount: 'From amount',
  missingReceiptReason: 'Why there is no receipt',
  mode: 'Paid by',
  otherSubcategoryIds: 'And sub-categories',
  ownerId: 'Owner',
  p256dh: 'First key',
  passwordHash: 'Password',
  payDate: 'Expected payment date',
  paymentMode: 'Paid with',
  paymentReference: 'Payment reference',
  payoutId: 'Payment batch',
  people: 'Number of people',
  pan: 'PAN',
  percent: 'Percent above the month before',
  policyFlags: 'Spending rules broken',
  projectId: 'Project',
  receiptDeclarationUpTo: 'Reason instead of a receipt up to',
  receiptRequiredAbove: 'Receipt needed above',
  recoveryCodes: 'Recovery codes',
  reportId: 'Expense report',
  resetTokenHash: 'Password reset link',
  sealed: 'Account',
  sealedAccount: 'Company account',
  setupDoneAt: 'Setup finished',
  sgst: 'SGST',
  startDate: 'First day',
  startsOn: 'First day',
  steps: 'Approved by',
  subcategoryId: 'Sub-category',
  supplierGstin: "Supplier's GSTIN",
  thresholds: 'Alert at',
  timezone: 'Time zone',
  toTime: 'To',
  userId: 'Person',
  whenAnswers: 'These answers',
  whenKey: 'Depends on',
  whenNot: 'For every other answer',
};
/** Where the claim's own history says it in a way that does not fit before "claim". */
const CLAIM_VERB: Record<string, string> = { CREATED: 'Added', CHANGED: 'Changed', DELETED: 'Removed', SCHEDULED: 'Scheduled payment of' };
const AMOUNTS = new Set(['amount', 'allocated', 'cgst', 'igst', 'limit', 'minAmount', 'receiptDeclarationUpTo', 'receiptRequiredAbove', 'sgst', 'total']);
const words = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/([A-Z])/g, (c) => ` ${c.toLowerCase()}`);
const sentence = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replaceAll('_', ' ');
export const fieldLabel = (field: string) => FIELD_LABEL[field] ?? words(field);

export const isSignIn = ({ entity, action, changes }: AuditLine) => entity === 'User' && action === 'CHANGED' && changes.length === 1 && changes[0].field === 'lastSignInAt';

/** "Approved claim Uber (Dev Kumar)", such as it is said of the person who did it. */
export function auditTitle(line: AuditLine): string {
  const { entity, action } = line;
  // Its kind comes as a code, before the category.
  const label = entity === 'PolicyRule' ? line.label.replace(/^[A-Z_]+/, (kind) => `“${POLICY_KIND_LABEL[kind as PolicyKind] ?? kind}”`) : line.label;
  if (isSignIn(line)) return `${label} signed in`;
  if (entity === 'Expense' && action === 'UNSCHEDULED') return `Took claim ${label} out of payment`;
  if (entity === 'Delegation' && line.changes.some((c) => c.field === 'cancelledAt' && c.from === null && action === 'CHANGED')) return `Cancelled handover of approvals from ${label}`;
  const did = (entity === 'Expense' && (CLAIM_VERB[action] ?? ACTION_LABEL[action])) || { CREATED: 'Added', CHANGED: 'Changed', DELETED: 'Removed' }[action] || sentence(action);
  return [did, ENTITY_LABEL[entity] ?? entity, label].filter(Boolean).join(' ');
}

const CODES: Record<string, Record<string, string>> = {
  control: BUDGET_CONTROL_LABEL,
  effect: POLICY_EFFECT_LABEL,
  kind: POLICY_KIND_LABEL,
  period: BUDGET_PERIOD_LABEL,
  mode: PAYOUT_MODE_LABEL,
  paymentMode: PAYMENT_MODE_LABEL,
  steps: STEP_KIND_LABEL,
};

export interface Company { baseCurrency: string; timezone: string }
export const auditTime = (iso: string, { timezone }: Company) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: timezone }).format(new Date(iso));

/** One value as a person reads it. `entity` settles what a status belongs to. */
export function auditValue(entity: string, field: string, value: unknown, company: Company): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (Array.isArray(value)) {
    if (value.length === 0) return 'none';
    const list = value.map((v) => auditValue(entity, field, v, company));
    return field === 'steps' ? list.join(', then ') : list.join(', ');
  }
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (field === 'thresholds') return `${String(value)}%`;
  if (AMOUNTS.has(field)) return money(value as number, company.baseCurrency);
  const s = String(value);
  if (field === 'status') return (entity === 'Expense' ? STATUS_LABEL : entity === 'PaymentBatch' ? BATCH_STATUS_LABEL : ({} as Record<string, string>))[s as never] ?? sentence(s);
  if (CODES[field]?.[s]) return CODES[field][s];
  if (/^\d{4}-\d\d-\d\dT/.test(s)) return auditTime(s, company);
  if (/^\d{4}-\d\d-\d\d$/.test(s)) return day(s);
  if (['roles', 'awaitingRole', 'report', 'frequency'].includes(field)) return sentence(s);
  return s;
}

export function auditChange(entity: string, c: AuditChange, company: Company): string {
  if (c.hidden) return c.to ? (c.from ? 'changed' : 'set') : 'removed';
  return `${auditValue(entity, c.field, c.from, company)} → ${auditValue(entity, c.field, c.to, company)}`;
}
