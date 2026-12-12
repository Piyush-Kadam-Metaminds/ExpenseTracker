import type { Prisma } from '@prisma/client';

/** What a column of the bank's file can hold. */
export const BANK_FILE_FIELDS = [
  'NAME',
  'ACCOUNT_NUMBER',
  'IFSC',
  'AMOUNT',
  'MODE',
  'PAY_DATE',
  'DEBIT_ACCOUNT',
  'REFERENCE',
  'NARRATION',
  'SERIAL',
  'EMPLOYEE_CODE',
  'EMAIL',
  'TEXT',
] as const;
export type BankFileField = (typeof BANK_FILE_FIELDS)[number];
/** Without these the bank cannot pay anyone. */
export const REQUIRED_FIELDS: BankFileField[] = ['NAME', 'ACCOUNT_NUMBER', 'IFSC', 'AMOUNT'];
export const DELIMITERS = [',', ';', '|', '#'] as const;
export const DATE_FORMATS = ['DD/MM/YYYY', 'DD-MM-YYYY', 'YYYY-MM-DD', 'DD-MMM-YYYY', 'DDMMYYYY'] as const;

export interface BankFileColumn {
  field: BankFileField;
  heading: string;
  /** For a TEXT column: the same text on every line, or nothing for an empty column. */
  text?: string;
}

/** How one bank wants its file. Every company sets its own, from its bank's sample. */
export interface BankFileLayout {
  delimiter: (typeof DELIMITERS)[number];
  headingRow: boolean;
  dateFormat: (typeof DATE_FORMATS)[number];
  modeText: {
    NEFT: string;
    IMPS: string;
    /** For accounts at the company's own bank; empty when the bank does not treat them differently. */
    sameBank: string;
  };
  columns: BankFileColumn[];
}

export const DEFAULT_LAYOUT: BankFileLayout = {
  delimiter: ',',
  headingRow: true,
  dateFormat: 'DD/MM/YYYY',
  modeText: { NEFT: 'NEFT', IMPS: 'IMPS', sameBank: '' },
  columns: [
    { field: 'MODE', heading: 'Payment mode' },
    { field: 'NAME', heading: 'Beneficiary name' },
    { field: 'ACCOUNT_NUMBER', heading: 'Beneficiary account number' },
    { field: 'IFSC', heading: 'Beneficiary IFSC' },
    { field: 'AMOUNT', heading: 'Amount' },
    { field: 'PAY_DATE', heading: 'Payment date' },
    { field: 'REFERENCE', heading: 'Reference' },
    { field: 'NARRATION', heading: 'Narration' },
  ],
};

export interface BankFilePayment {
  payoutId: string;
  holderName: string;
  accountNumber: string;
  ifsc: string;
  amount: Prisma.Decimal;
  employeeCode: string | null;
  email: string;
}

export interface BankFileInput {
  layout: BankFileLayout;
  company: { accountNumber: string; ifsc: string } | null;
  number: number;
  mode: 'NEFT' | 'IMPS';
  /** YYYY-MM-DD */
  payDate: string;
  payments: BankFilePayment[];
}

/**
 * The file's text. Nothing is ever quoted, because banks disagree on quoting: layouts may not
 * contain the delimiter, and every value below is limited to characters that cannot be one.
 */
export function renderBankFile(f: BankFileInput): string {
  const { layout } = f;
  const lines = f.payments.map((p, i) => layout.columns.map((c) => valueOf(c, f, p, i + 1)).join(layout.delimiter));
  if (layout.headingRow) lines.unshift(layout.columns.map((c) => c.heading).join(layout.delimiter));
  return lines.map((line) => `${line}\r\n`).join('');
}

function valueOf(column: BankFileColumn, f: BankFileInput, p: BankFilePayment, serial: number): string {
  switch (column.field) {
    case 'NAME':
      return p.holderName;
    case 'ACCOUNT_NUMBER':
      return p.accountNumber;
    case 'IFSC':
      return p.ifsc;
    case 'AMOUNT':
      return p.amount.toFixed(2);
    case 'MODE': {
      const sameBank = f.company !== null && f.company.ifsc.slice(0, 4) === p.ifsc.slice(0, 4);
      return (sameBank && f.layout.modeText.sameBank) || f.layout.modeText[f.mode];
    }
    case 'PAY_DATE':
      return formatDate(f.payDate, f.layout.dateFormat);
    case 'DEBIT_ACCOUNT':
      return f.company?.accountNumber ?? '';
    case 'REFERENCE':
      // From the payout, not its place in the list, so it stays the same when others are taken out.
      return `EXP${f.number}X${p.payoutId.slice(0, 8).toUpperCase()}`;
    case 'NARRATION':
      return `Expenses batch ${f.number}`;
    case 'SERIAL':
      return String(serial);
    case 'EMPLOYEE_CODE':
      return plain(p.employeeCode ?? '');
    case 'EMAIL':
      // Addresses may legally hold delimiters or start like a spreadsheet formula; those few are left out.
      return /^[A-Za-z0-9_][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+$/.test(p.email) ? p.email : '';
    case 'TEXT':
      return column.text ?? '';
  }
}

/** Free text typed by an admin, cut down to characters that are safe in any file and in a spreadsheet. */
const plain = (value: string) => value.replace(/[^A-Za-z0-9 ./_-]/g, ' ').replace(/^[^A-Za-z0-9]+/, '').trim();

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDate(date: string, format: BankFileLayout['dateFormat']): string {
  const [year, month, day] = date.split('-');
  return format.replace('YYYY', year).replace('MMM', MONTHS[Number(month) - 1]).replace('MM', month).replace('DD', day);
}
