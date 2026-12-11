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
  tenant: { id: string; name: string; baseCurrency: string; timezone: string };
}

export interface Category { id: string; code: string; name: string; receiptRequiredAbove: string }
export interface Department { id: string; name: string; code: string }
export interface Project { id: string; code: string; name: string; client: string | null; billable: boolean; active: boolean }

export interface ExpenseListItem {
  id: string;
  expenseDate: string;
  merchant: string;
  amount: string;
  currency: string;
  status: ExpenseStatus;
  billable: boolean;
  submittedAt: string | null;
  category: Ref;
  project: { id: string; code: string; name: string } | null;
  user: Ref;
  approver: Ref | null;
  _count: { receipts: number };
}

export interface Receipt { id: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string; createdAt: string }

export interface ExpenseEvent {
  id: string;
  action: string;
  fromStatus: ExpenseStatus | null;
  toStatus: ExpenseStatus | null;
  comment: string | null;
  createdAt: string;
  actor: Ref;
}

export interface Expense {
  id: string;
  expenseDate: string;
  merchant: string;
  description: string | null;
  amount: string;
  currency: string;
  status: ExpenseStatus;
  billable: boolean;
  paymentMode: PaymentMode;
  paymentReference: string | null;
  categoryId: string;
  departmentId: string | null;
  projectId: string | null;
  category: Ref & { receiptRequiredAbove: string };
  department: Ref | null;
  project: { id: string; code: string; name: string } | null;
  user: Ref & { email: string };
  approver: Ref | null;
  receipts: Receipt[];
  events: ExpenseEvent[];
  permissions: { canEdit: boolean; canDecide: boolean; canSchedule: boolean; canPay: boolean };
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
}
