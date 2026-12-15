export type Role = 'EMPLOYEE' | 'MANAGER' | 'FINANCE' | 'ADMIN' | 'AUDITOR';
export type ExpenseStatus = 'DRAFT' | 'SUBMITTED' | 'SENT_BACK' | 'REJECTED' | 'APPROVED' | 'SCHEDULED' | 'PAID';
export type PaymentMode = 'CASH' | 'PERSONAL_CARD' | 'CORPORATE_CARD' | 'UPI' | 'BANK_TRANSFER' | 'OTHER';

export interface Ref { id: string; name: string }

export interface Me {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  designation: string | null;
  department: Ref | null;
  manager: Ref | null;
  tenant: { id: string; name: string; baseCurrency: string; timezone: string; fiscalYearStartMonth: number };
  /** Whether the Approvals page is of use: by role, by covering someone, or by a claim waiting on them. */
  approves: boolean;
  /** Whether the Budgets page is of use: by role, or because they answer for a budget. */
  seesBudgets: boolean;
  /** The company pays by bank file and this person has not added their bank details. */
  needsBankDetails: boolean;
  /** They are an admin, and nobody has finished the setup guide yet. */
  needsSetup: boolean;
}

/** The signed-in person's own; never the full account number. */
export interface BankDetails { holderName: string; ending: string; ifsc: string; updatedAt: string }

export interface Company {
  id: string;
  name: string;
  legalName: string | null;
  pan: string | null;
  gstin: string | null;
  address: string | null;
  baseCurrency: string;
  fiscalYearStartMonth: number;
  timezone: string;
  approvalSlaHours: number;
  emailApprovals: boolean;
  receiptDeclarationUpTo: string;
  googleDomain: string | null;
  entraTenantId: string | null;
}

/** A company's receipts read with AI in one month. */
export interface ReadingUse {
  month: string;
  readings: number;
  read: number;
  unreadable: number;
  failed: number;
  started: number;
  inputTokens: number;
  outputTokens: number;
  people: { id: string | null; name: string; readings: number }[];
  limits: { perPersonHour: number; perCompanyDay: number };
}

/** Which ways of signing in besides a password this installation has apps for. */
export interface SsoOffered {
  google: boolean;
  microsoft: boolean;
}

/** What an Approve link shows before the claim is approved. */
export interface ApprovalLinkView {
  approver: string;
  onBehalfOf: string | null;
  expense: {
    id: string;
    filedBy: string;
    merchant: string;
    description: string | null;
    amount: string;
    currency: string;
    expenseDate: string;
    category: string;
    department: string | null;
    project: string | null;
    receipts: number;
    missingReceiptReason: string | null; billedNote: BilledNote | null;
  };
  /** Why approving here would be refused: finance signs off an overrun in the app, or a budget has no room. */
  mustOpen: 'SIGN_OFF' | 'BLOCKED' | null;
  brokenRules: { message: string; effect: PolicyEffect }[];
  overBudget: { name: string; control: BudgetControl; by: string }[];
}
export interface Delegation { id: string; startDate: string; endDate: string; delegator: Ref; delegate: Ref }

export type FieldType = 'TEXT' | 'NUMBER' | 'DATE' | 'MONTH' | 'TIME' | 'CHOICE';
/** Something a category asks about its claims. One out of use still names earlier answers. */
export interface CategoryField { key: string; label: string; type: FieldType; required: boolean; options?: string[]; active: boolean }
export interface Subcategory { id: string; name: string; glCode: string | null; active: boolean }
export interface Category {
  id: string;
  code: string;
  name: string;
  receiptRequiredAbove: string;
  gstCredit: boolean;
  glCode: string | null;
  billable: boolean;
  active: boolean;
  updatedAt: string;
  fields: CategoryField[];
  subcategories: Subcategory[];
}
export type Details = Record<string, string | number>;
export interface CostCenter { id: string; code: string; name: string; active: boolean }
export interface Department { id: string; name: string; code: string; head?: Ref | null; costCenter?: Omit<CostCenter, 'active'> | null }
export interface Project {
  id: string;
  code: string;
  name: string;
  client: string | null;
  billable: boolean;
  active: boolean;
  manager?: Ref | null;
  /** YYYY-MM-DD, if known. */
  startsOn: string | null;
  endsOn: string | null;
  /** The reader works on it. */
  mine: boolean;
}

export type ApprovalStepKind = 'REPORTING_MANAGER' | 'PROJECT_MANAGER' | 'DEPARTMENT_HEAD' | 'FINANCE' | 'SPECIFIC_USER';
export type ApprovalStepStatus = 'WAITING' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'SENT_BACK' | 'SKIPPED';

export interface ApprovalStep {
  id: string;
  position: number;
  kind: ApprovalStepKind;
  label: string;
  status: ApprovalStepStatus;
  note: string | null;
  awaitingRole: Role | null;
  /** When the current approver's clock started. */
  pendingSince: string | null;
  decidedAt: string | null;
  approver: Ref | null;
  decidedBy: Ref | null;
}

export interface ApprovalRule {
  id: string;
  name: string;
  priority: number;
  active: boolean;
  minAmount: string | null;
  grade: string | null;
  categoryId: string | null;
  departmentId: string | null;
  projectId: string | null;
  category: Ref | null;
  department: Ref | null;
  project: { id: string; code: string; name: string } | null;
  steps: { position: number; kind: ApprovalStepKind; user: Ref | null }[];
}

export type BudgetPeriod = 'MONTH' | 'QUARTER' | 'YEAR';
export type BudgetControl = 'WARN' | 'EXTRA_APPROVAL' | 'BLOCK';

export interface Budget {
  id: string;
  name: string;
  period: BudgetPeriod;
  startDate: string;
  endDate: string;
  allocated: string;
  awaiting: string;
  committed: string;
  spent: string;
  remaining: string;
  control: BudgetControl;
  thresholds: number[];
  owner: Ref | null;
}

/** One line of a breakdown. `key` is what to filter by to see only its claims. */
export interface SpendLine { key: string; name: string; total: string; count: number }
export interface SpendBreakdown { total: string; top: SpendLine[]; rest: { groups: number; total: string; count: number } | null }
export interface SpendPoint { from: string; to: string; total: string; count: number }
export type SpendDimension = 'category' | 'department' | 'project' | 'employee' | 'merchant' | 'client';

export interface Spend {
  /** Whose claims the figures cover. */
  scope: 'org' | 'team' | 'own';
  currency: string;
  total: string;
  count: number;
  /** The same number of days just before. */
  previous: { from: string; to: string; total: string; count: number };
  awaiting: { total: string; count: number };
  times: { approvalHours: number | null; approvals: number; paymentHours: number | null; payments: number };
  /** Claims of the total that broke a spending rule when they were submitted. */
  outsideRules: number;
  overTime: { unit: 'day' | 'month'; points: SpendPoint[] };
  by: Record<SpendDimension, SpendBreakdown>;
  it: { id: string; code: string; name: string; vendors: SpendBreakdown }[];
}

export interface AnalyticsClaim {
  id: string;
  expenseDate: string;
  merchant: string;
  amount: string;
  currency: string;
  status: ExpenseStatus;
  employee: string;
  category: string;
  department: string | null;
  project: string | null;
  /** Whether the reader may open the claim itself. */
  canOpen: boolean;
}

/** What approving a waiting claim would do to a budget it counts towards. */
export interface BudgetImpact {
  id: string;
  name: string;
  control: BudgetControl;
  allocated: string;
  used: string;
  remainingAfter: string;
}

export type PolicyKind = 'CLAIM_LIMIT' | 'DAY_LIMIT' | 'MONTH_LIMIT' | 'YEAR_LIMIT' | 'UNIT_LIMIT' | 'ONCE_A_MONTH' | 'MONTH_JUMP' | 'TIME_OF_DAY' | 'ALLOWED_ANSWERS' | 'PROJECT_REQUIRED' | 'APPROVED_MERCHANTS' | 'WEEKEND' | 'TOO_OLD';
export type PolicyEffect = 'WARN' | 'EXTRA_APPROVAL' | 'BLOCK';
export interface PolicyRule {
  id: string;
  kind: PolicyKind;
  effect: PolicyEffect;
  active: boolean;
  categoryId: string | null;
  category: (Ref & { active: boolean }) | null;
  subcategoryId: string | null;
  subcategory: (Ref & { active: boolean }) | null;
  /** More of the same category, which count together with that one. */
  otherSubcategoryIds: string[];
  grade: string | null;
  limit: string | null;
  days: number | null;
  percent: number | null;
  fromTime: string | null;
  toTime: string | null;
  fieldKey: string | null;
  merchants: string[];
  answers: string[];
  /** Only for claims with, or with whenNot without, one of whenAnswers in this field. */
  whenKey: string | null;
  whenAnswers: string[];
  whenNot: boolean;
  advice: string | null;
  updatedAt: string;
}
/** A spending rule that a claim breaks. */
export interface Breach { ruleId: string; kind: PolicyKind; effect: PolicyEffect; message: string }

/** Where a converted amount comes from. `look`: it should be compared with the bill. */
export interface BilledNote { text: string; byRate: boolean; look: boolean }

export interface ExpenseListItem {
  id: string;
  expenseDate: string;
  merchant: string;
  amount: string;
  currency: string;
  /** Set when the bill is in another currency; `amount` is always in the company's. */
  billedAmount: string | null;
  billedCurrency: string | null;
  billedNote: BilledNote | null;
  status: ExpenseStatus;
  billable: boolean;
  submittedAt: string | null;
  category: Ref;
  project: { id: string; code: string; name: string } | null;
  user: Ref;
  approver: Ref | null;
  /** While it is in a payment batch that has not been paid yet. */
  expectedPayDate: string | null;
  /** Spending rules it broke when it was submitted. */
  brokenRules: number;
  missingReceiptReason: string | null;
  report: ReportRef | null;
  _count: { receipts: number };
}

export interface ReportRef { id: string; title: string }

/** One person's claims for a trip or a month, added up. */
export interface ExpenseReportSummary extends ReportRef {
  currency: string;
  count: number;
  total: string;
  statuses: Partial<Record<ExpenseStatus, number>>;
  firstDate: string | null;
  lastDate: string | null;
}

/** With the claims the reader may open; the figures are of those only. */
export interface ExpenseReport extends ExpenseReportSummary {
  user: Ref;
  items: ExpenseListItem[];
  complete: boolean;
  waitingForMe: number;
  permissions: { canEdit: boolean; canSubmit: boolean; canRename: boolean; canDelete: boolean };
}

export interface Receipt { id: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string; createdAt: string }

export interface ExpenseEvent {
  id: string;
  action: string;
  fromStatus: ExpenseStatus | null;
  toStatus: ExpenseStatus | null;
  comment: string | null;
  createdAt: string;
  /** Null when the app itself acted, such as an escalation. */
  actor: Ref | null;
}

/** What a receipt says, to fill in a claim. Amounts are on the bill, in `currency`. */
export interface ReceiptReading {
  merchant: string | null;
  expenseDate: string | null;
  amount: string | null;
  currency: string | null;
  categoryId: string | null;
  description: string | null;
  supplierGstin: string | null;
  invoiceNumber: string | null;
  cgst: string | null;
  sgst: string | null;
  igst: string | null;
  lineItems: { description: string; amount: string | null }[];
}

export interface Expense {
  id: string;
  expenseDate: string;
  merchant: string;
  description: string | null;
  amount: string;
  currency: string;
  /** Set when the bill is in another currency; `amount` is always in the company's. */
  billedAmount: string | null;
  billedCurrency: string | null;
  /** What one unit of billedCurrency was worth that day, if known. */
  dayRate: string | null;
  billedNote: BilledNote | null;
  status: ExpenseStatus;
  billable: boolean;
  paymentMode: PaymentMode;
  paymentReference: string | null;
  supplierGstin: string | null;
  invoiceNumber: string | null;
  cgst: string;
  sgst: string;
  igst: string;
  categoryId: string;
  departmentId: string | null;
  projectId: string | null;
  category: Ref & { receiptRequiredAbove: string; fields: CategoryField[] };
  subcategory: Ref | null;
  details: Details;
  /** Names of the fields still needed to submit. */
  missingDetails: string[];
  missingReceiptReason: string | null;
  /** Spending rules it breaks: as it stands while its owner can change it, else as it was submitted. */
  breaches: Breach[];
  department: Ref | null;
  report: ReportRef | null;
  project: { id: string; code: string; name: string } | null;
  user: Ref & { email: string };
  approver: Ref | null;
  awaitingRole: Role | null;
  /** Who can decide it today because the approver is away. */
  coveredBy: (Ref & { until: string }) | null;
  approvalSteps: ApprovalStep[];
  /** Empty unless the claim is waiting and the reader may decide it or sees every budget. */
  budgets: BudgetImpact[];
  receipts: Receipt[];
  events: ExpenseEvent[];
  /** The payment batch that is paying or has paid it. */
  batch: { id: string; number: number; mode: PayoutMode; payDate: string } | null;
  permissions: { canEdit: boolean; canDecide: boolean; canSchedule: boolean; canPay: boolean; canEditGst: boolean; canDeclareReceipt: boolean };
}

export type PayoutMode = 'NEFT' | 'IMPS' | 'UPI' | 'CHEQUE' | 'PAYROLL';
export type PaymentBatchStatus = 'OPEN' | 'PAID' | 'CANCELLED';

export interface QueueClaim {
  id: string;
  expenseDate: string;
  merchant: string;
  amount: string;
  currency: string;
  category: Ref;
}

/** One employee's approved claims waiting to be paid. */
export interface QueueGroup {
  user: Ref & { employeeCode: string | null; status: Person['status']; hasBankDetails: boolean };
  /** The reader's own claims, which someone else must pay. */
  own: boolean;
  total: string;
  currency: string;
  claims: QueueClaim[];
}

export interface PayQueue { groups: QueueGroup[]; shown: number; total: number; corporateCard: number; bankFiles: boolean }

export type BankFileField =
  | 'NAME' | 'ACCOUNT_NUMBER' | 'IFSC' | 'AMOUNT' | 'MODE' | 'PAY_DATE' | 'DEBIT_ACCOUNT' | 'REFERENCE' | 'NARRATION' | 'SERIAL' | 'EMPLOYEE_CODE' | 'EMAIL' | 'TEXT';

export interface BankFileColumn { field: BankFileField; heading: string; text?: string }

export interface BankFileLayout {
  delimiter: ',' | ';' | '|' | '#';
  headingRow: boolean;
  dateFormat: 'DD/MM/YYYY' | 'DD-MM-YYYY' | 'YYYY-MM-DD' | 'DD-MMM-YYYY' | 'DDMMYYYY';
  modeText: { NEFT: string; IMPS: string; sameBank: string };
  columns: BankFileColumn[];
}

export interface BankFileSetup {
  saved: boolean;
  layout: BankFileLayout;
  account: { ending: string; ifsc: string } | null;
  updatedAt: string | null;
  updatedBy: Ref | null;
}

interface BatchBase {
  id: string;
  number: number;
  mode: PayoutMode;
  status: PaymentBatchStatus;
  payDate: string;
  total: string;
  currency: string;
  reference: string | null;
  createdAt: string;
  paidAt: string | null;
  cancelledAt: string | null;
  createdBy: Ref | null;
  paidBy: Ref | null;
}

export interface PaymentBatchListItem extends BatchBase { people: number }

export interface PaymentBatch extends BatchBase {
  payouts: {
    id: string;
    amount: string;
    reference: string | null;
    user: Ref & { employeeCode: string | null };
    /** When their bank details last changed; null when there are none. */
    bankDetailsAt: string | null;
    expenses: { id: string; merchant: string; expenseDate: string; amount: string }[];
  }[];
  /** The reader is paid by this batch, so cannot mark it as paid. */
  paysYou: boolean;
  /** The company has set up its bank file layout. */
  bankFiles: boolean;
  files: { id: string; createdAt: string; people: number; total: string; createdBy: Ref | null }[];
  /** When the bank file layout last changed, and who changed it. */
  layoutChange: { at: string; by: Ref | null } | null;
  /** The last bank file no longer matches the batch. */
  fileOutdated: boolean;
}

export interface Person {
  id: string;
  name: string;
  email: string;
  employeeCode: string | null;
  designation: string | null;
  grade: string | null;
  roles: Role[];
  status: 'INVITED' | 'ACTIVE' | 'DEACTIVATED';
  department: Ref | null;
  manager: Ref | null;
  phone: string | null;
  /** In place of the department's. */
  costCenter: Omit<CostCenter, 'active'> | null;
  projects: { id: string; code: string; name: string }[];
  /** Signs in with an authenticator app. */
  authenticatorApp: boolean;
}

/** One row of a file with people, and what adding the file would do with it. HERE: already in the company. */
export interface ImportRow {
  row: number;
  state: 'ADD' | 'HERE' | 'PROBLEM';
  deactivated: boolean;
  problems: string[];
  name: string;
  email: string;
  employeeCode: string | null;
  designation: string | null;
  grade: string | null;
  department: Ref | null;
  phone: string | null;
  costCenter: Ref | null;
  projects: Ref[];
  manager: { name: string; email: string } | null;
  roles: Role[];
}

export interface ImportPlan {
  rows: ImportRow[];
  /** People who are here already and become managers. */
  newManagers: { id: string; name: string; email: string }[];
  /** Headings of columns that are not used. */
  ignored: string[];
  /** Sent back to add exactly what was shown. */
  checked: string;
}

export interface ImportResult {
  added: number;
  notAdded: { row: number; name: string; email: string }[];
  withoutManager: { row: number; name: string; email: string }[];
}

/** A report this person gets by email. */
export interface EmailReport {
  id: string;
  report: 'SUMMARY' | 'EXPENSES' | 'REIMBURSEMENTS';
  format: 'XLSX' | 'PDF';
  frequency: 'WEEKLY' | 'MONTHLY';
  nextOn: string;
  sentAt: string | null;
  /** The last period, if its report could not be sent. */
  missed: { from: string; to: string } | null;
}

export type GstCredit = 'READY' | 'CHECK' | 'NO_CREDIT' | 'NO_DETAILS';
export type GstIssue = 'CATEGORY' | 'GSTIN' | 'OWN_GSTIN' | 'INVOICE' | 'TAX' | 'RECEIPT' | 'OTHER_STATE' | 'REPEATED';
interface GstAmounts { amount: string; cgst: string; sgst: string; igst: string }

export interface GstReport {
  company: { gstin: string | null; currency: string };
  /** One for each kind of credit, also when there are none. */
  totals: (GstAmounts & { credit: GstCredit; count: number })[];
  items: (GstAmounts & { id: string; date: string; supplier: string; supplierGstin: string | null; invoiceNumber: string | null; employee: string; category: string; issues: GstIssue[]; credit: GstCredit })[];
}

interface ItSum { total: string; count: number }

export interface ItSubscription {
  /** Its last claim. */
  id: string;
  merchant: string;
  plan: string | null;
  department: string | null;
  seats: string | null;
  cycle: string | null;
  owner: string | null;
  renewal: string | null;
  lastDate: string;
  amount: string;
  /** How many claims there are for it. */
  claims: number;
  yearly: string | null;
}

export interface HardwareItem {
  id: string;
  date: string;
  merchant: string;
  kind: string | null;
  assetTag: string | null;
  serialNumber: string | null;
  assignedTo: string | null;
  warrantyEnd: string | null;
  department: string | null;
  project: string | null;
  amount: string;
}

export interface ItReport {
  currency: string;
  today: string;
  mapped: ItSum & { withBoth: string; without: number; gaps: { categoryId: string; category: string; noDepartment: number; noProject: number }[] };
  cloud: ItSum & {
    providers: (ItSum & { name: string | null })[];
    months: (ItSum & { month: string; change: number | null })[];
    accounts: (ItSum & { provider: string | null; account: string })[];
    otherAccounts: number;
  };
  subscriptions: { items: ItSubscription[]; total: number; yearly: string; withoutYearly: number; unknown: number; cutOff: boolean };
  hardware: ItSum & { untracked: number; kinds: (ItSum & { name: string | null })[] };
}

/** A claim in the overview of open work. */
interface OpenClaim { id: string; merchant: string; amount: string; status: ExpenseStatus; user: Ref }

/** What waits for someone across the company. The lists hold the first few; the counts are of everything. */
export interface Overview {
  currency: string;
  approvals: { count: number; total: string; limitHours: number; late: number; oldest: (OpenClaim & { approver: Ref | null; since: string | null; late: boolean })[] };
  payouts: {
    people: number;
    claims: number;
    total: string;
    /** When the claim that waits longest was approved. */
    oldest: string | null;
    corporateCard: number;
    batches: { count: number; total: string; late: number; next: { id: string; number: number; payDate: string; total: string; late: boolean }[] };
  };
  budgets: { running: number; over: number; near: number; fullest: Budget[] };
  flagged: { count: number; newest: (OpenClaim & { reasons: string[] })[] };
}
