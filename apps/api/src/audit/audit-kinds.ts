/** What the log can be narrowed to, as the tables behind each. */
export const AUDIT_KINDS = {
  claims: ['Expense', 'ExpenseReport', 'ExpenseEvent', 'Receipt'],
  payments: ['PaymentBatch', 'Payout', 'BankFile'],
  budgets: ['Budget'],
  people: ['User', 'TwoStep', 'BankAccount', 'Delegation', 'ReportSchedule', 'PushDevice', 'ProjectMember'],
  settings: ['Tenant', 'Department', 'CostCenter', 'Project', 'ExpenseCategory', 'ExpenseSubcategory', 'ApprovalRule', 'ApprovalRuleStep', 'PolicyRule', 'BankFileSetup'],
} as const;
export type AuditKind = keyof typeof AUDIT_KINDS;
