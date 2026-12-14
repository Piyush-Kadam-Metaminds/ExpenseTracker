import { BadRequestException, Injectable } from '@nestjs/common';
import { ExpenseStatus, PaymentMode, Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { NONE, RegisterQuery, SliceQuery } from './analytics.dto';
import { AnalyticsService, Breakdown, RegisterRow } from './analytics.service';
import { toCsv } from './csv';
import { Bars, registerPdf, summaryPdf } from './pdf';
import { About, Column, countText, madeBy, MAX_PDF, MAX_SHEET, moneyText, periodText as period, STATUS, Table, Value } from './report';
import { Scope } from './slice';
import { toXlsx } from './xlsx';

/** A spreadsheet has room for what the page folds into "the rest". */
const ALL = { each: 1_000, vendors: 1_000, budgets: 1_000 };
const AS_SHOWN = { each: 10, vendors: 5, budgets: 10 };

const PAID_WITH: Record<PaymentMode, string> = { CASH: 'Cash', PERSONAL_CARD: 'Personal card', CORPORATE_CARD: 'Corporate card', UPI: 'UPI', BANK_TRANSFER: 'Bank transfer', OTHER: 'Other' };

const REGISTER = {
  expenses: { title: 'Expense register', counts: 'Approved claims, by expense date' },
  reimbursements: { title: 'Reimbursement register', counts: 'Claims paid back to people, by payment date. Corporate cards are paid by the company, so they are not here.' },
};
const COVERS: Record<Scope['kind'], (name: string) => string> = {
  org: () => 'The whole company',
  team: (name) => `${name}, their team, and the departments and projects they run`,
  own: (name) => `Claims filed by ${name}`,
};
const BREAKDOWNS = [
  ['category', 'Categories', 'Category'],
  ['department', 'Departments', 'Department'],
  ['project', 'Projects', 'Project'],
  ['employee', 'Employees', 'Employee'],
  ['merchant', 'Merchants', 'Merchant'],
  ['client', 'Billable to clients', 'Client'],
] as const;

type Key = keyof RegisterRow;
type Field = [key: Key, column: Column, inPdf?: number];

/** What the reader sees on the Analytics page, as files to keep or pass on. */
@Injectable()
export class ReportsService {
  constructor(private readonly analytics: AnalyticsService) {}

  async registerCsv(actor: AuthUser, q: RegisterQuery): Promise<string> {
    const { rows, scope } = await this.claims(actor, q, MAX_SHEET);
    const fields = fieldsFor(scope);
    return toCsv(fields.map(([, c]) => c.heading), rows.map((r) => fields.map(([key]) => r[key])));
  }

  async registerXlsx(actor: AuthUser, q: RegisterQuery): Promise<Buffer> {
    const { rows, scope, company, filters } = await this.claims(actor, q, MAX_SHEET);
    const { title } = REGISTER[q.report ?? 'expenses'];
    const fields = fieldsFor(scope);
    const table = { title, columns: fields.map(([, c]) => c), rows: rows.map((r) => fields.map(([key]) => readable(r, key))) };
    return toXlsx([table], [['Company', company.name], ...registerAbout(actor, q, scope, company, filters, rows)], company.baseCurrency);
  }

  async registerPdf(actor: AuthUser, q: RegisterQuery): Promise<Buffer> {
    const { rows, scope, company, filters } = await this.claims(actor, q, MAX_PDF, 'Choose a shorter period, add a filter, or download Excel instead.');
    const reimbursed = q.report === 'reimbursements';
    const { title } = REGISTER[q.report ?? 'expenses'];
    const first: Field[] = reimbursed ? [['paid', { heading: 'Paid on', kind: 'date', width: 13 }]] : [];
    const last: Field[] = reimbursed
      ? scope === 'org' ? [['reference', { heading: 'Payment reference', kind: 'text', width: 18 }]] : []
      : [['status', { heading: 'Status', kind: 'text', width: 14 }]];
    const fields: Field[] = [
      ...first,
      ['date', { heading: reimbursed ? 'Expense date' : 'Date', kind: 'date', width: 13 }],
      ['employee', { heading: 'Employee', kind: 'text', width: 18 }],
      ['merchant', { heading: 'Merchant', kind: 'text', width: 24 }],
      ['category', { heading: 'Category', kind: 'text', width: 18 }],
      ['department', { heading: 'Department', kind: 'text', width: 14 }],
      ['projectCode', { heading: 'Project', kind: 'text', width: 10 }],
      ['paidWith', { heading: 'Paid with', kind: 'text', width: 13 }],
      ...last,
      ['amount', { heading: 'Amount', kind: 'money', width: 16 }],
    ];
    const table = { title, columns: fields.map(([, c]) => c), rows: rows.map((r) => fields.map(([key]) => readable(r, key))) };
    return registerPdf(company.name, title, registerAbout(actor, q, scope, company, filters, rows), table, company.baseCurrency);
  }

  async summaryXlsx(actor: AuthUser, q: SliceQuery): Promise<Buffer> {
    const { spend, budgets, company, filters } = await this.analytics.summary(actor, q, ALL);
    const lines = (title: string, heading: string, share: string, b: Breakdown): Table => ({
      title,
      columns: [
        { heading, kind: 'text', width: 40 },
        { heading: 'Claims', kind: 'count', width: 10 },
        { heading: `Spend (${spend.currency})`, kind: 'money', width: 18 },
        { heading: share, kind: 'percent', width: 22 },
      ],
      rows: [...b.top, ...(b.rest ? [{ name: countText(b.rest.groups, 'other', 'others'), ...b.rest }] : [])].map((l): Value[] => [l.name, l.count, l.total.toFixed(2), b.total.gt(0) ? l.total.div(b.total).toNumber() : null]),
    });
    const tables: Table[] = [
      {
        title: 'Summary',
        columns: [
          { heading: 'Figure', kind: 'text', width: 40 },
          { heading: 'Claims', kind: 'count', width: 10 },
          { heading: `Amount (${spend.currency})`, kind: 'money', width: 18 },
          { heading: 'Hours', kind: 'hours', width: 10 },
        ],
        rows: [
          ['Spend', spend.count, spend.total.toFixed(2), null],
          [`Spend, ${period(spend.previous)}`, spend.previous.count, spend.previous.total.toFixed(2), null],
          ['Awaiting approval, not counted as spend', spend.awaiting.count, spend.awaiting.total.toFixed(2), null],
          ['Typical time to approve (median)', spend.times.approvals, null, spend.times.approvalHours],
          ['Typical time to pay (median)', spend.times.payments, null, spend.times.paymentHours],
          ['Broke a spending rule when submitted', spend.outsideRules, null, null],
        ],
      },
      {
        title: spend.overTime.unit === 'day' ? 'Per day' : 'Per month',
        columns: [
          { heading: 'From', kind: 'date', width: 14 },
          { heading: 'To', kind: 'date', width: 14 },
          { heading: 'Claims', kind: 'count', width: 10 },
          { heading: `Spend (${spend.currency})`, kind: 'money', width: 18 },
        ],
        rows: spend.overTime.points.map((p) => [p.from, p.to, p.count, p.total.toFixed(2)]),
      },
      ...BREAKDOWNS.filter(([d]) => spend.by[d].top.length > 0 && !(spend.scope === 'own' && d === 'employee')).map(([d, title, heading]) => lines(title, heading, d === 'client' ? 'Share of billable spend' : 'Share of spend', spend.by[d])),
      ...spend.it.map((c) => lines(vendorsTitle(c.code), 'Merchant', 'Share of this category', c.vendors)),
      ...(budgets.items.length > 0 ? [budgetTable(budgets)] : []),
    ];
    const about = aboutOf(actor, q, spend.scope, company, named(filters, spend.by.employee), 'Approved claims, by expense date. Budgets cover their own full periods.');
    return toXlsx(tables, [['Company', company.name], ...about], spend.currency);
  }

  async summaryPdf(actor: AuthUser, q: SliceQuery): Promise<Buffer> {
    const { spend, budgets, company, filters } = await this.analytics.summary(actor, q, AS_SHOWN);
    const { currency } = spend;
    const bars = (title: string, b: Breakdown): Bars => ({
      title,
      total: moneyText(b.total, currency),
      bars: b.top.map((l) => ({ name: l.name, amount: Number(l.total), plain: l.key === NONE })),
      rest: b.rest ? { name: countText(b.rest.groups, 'other', 'others'), amount: Number(b.rest.total) } : undefined,
    });
    const before = Number(spend.previous.total);
    const change = before > 0 ? Math.round(((Number(spend.total) - before) / before) * 100) : null;
    const compared = change === null ? 'nothing' : `${moneyText(before, currency)} (${change === 0 ? 'about the same' : `${Math.abs(change).toLocaleString('en-IN')}% ${change > 0 ? 'more' : 'less'} now`})`;
    const daily = spend.overTime.unit === 'day';
    const about = aboutOf(actor, q, spend.scope, company, named(filters, spend.by.employee), 'Approved claims, by expense date');
    return summaryPdf(
      company.name,
      'Spend summary',
      about,
      {
        figures: [
          { label: 'Spend', value: moneyText(spend.total, currency), note: `${countText(spend.count)}. ${period(spend.previous)}: ${compared}` },
          { label: 'Awaiting approval', value: moneyText(spend.awaiting.total, currency), note: `${countText(spend.awaiting.count)}, not counted as spend yet` },
          { label: 'Typical time to approve', value: duration(spend.times.approvalHours), note: spend.times.approvals === 0 ? 'Nothing approved yet' : `Half of ${countText(spend.times.approvals)} were quicker, from the last submission` },
          { label: 'Typical time to pay', value: duration(spend.times.paymentHours), note: spend.times.payments === 0 ? 'Nothing paid yet' : `Half of ${countText(spend.times.payments)} were quicker, after approval, without corporate cards` },
          { label: 'Broke a spending rule', value: countText(spend.outsideRules), note: `Of ${countText(spend.count)}, as found when submitted` },
        ],
        overTime: {
          title: daily ? 'Spend per day' : 'Spend per month',
          points: spend.overTime.points.map((p) => ({ name: (daily ? DAY : MONTH).format(new Date(`${p.from}T00:00:00Z`)), amount: Number(p.total) })),
        },
        sections: [
          ...BREAKDOWNS.filter(([d]) => spend.by[d].top.length > 0 && !(spend.scope === 'own' && d === 'employee')).map(([d, title]) => bars(title, spend.by[d])),
          ...spend.it.map((c) => bars(vendorsTitle(c.code), c.vendors)),
        ],
        budgets: budgets.items.length > 0 ? withoutColumns(budgetTable(budgets), ['From', 'To']) : undefined,
      },
      currency,
    );
  }

  private async claims(actor: AuthUser, q: RegisterQuery, max: number, instead = 'Choose a shorter period or add a filter.') {
    const data = await this.analytics.register(actor, q, max);
    if (data.rows.length > max) throw new BadRequestException(`That is more than ${max.toLocaleString('en-IN')} claims. ${instead}`);
    return data;
  }
}

const text = (heading: string, width: number): Column => ({ heading, kind: 'text', width });
const date = (heading: string): Column => ({ heading, kind: 'date', width: 14 });

/** Outside finance, only what the page shows: a description or reference can be personal. */
function fieldsFor(scope: Scope['kind']): Field[] {
  const org = scope === 'org';
  return [
    ['date', date('Date')],
    ['employee', text('Employee', 22)],
    ['employeeCode', text('Employee ID', 13)],
    ['department', text('Department', 18)],
    ['category', text('Category', 26)],
    ['subcategory', text('Sub-category', 20)],
    ['glCode', text('GL code', 12)],
    ['projectCode', text('Project code', 13)],
    ['project', text('Project', 22)],
    ['billable', text('Billable', 9)],
    ['client', text('Client', 18)],
    ['merchant', text('Merchant', 26)],
    ...(org ? ([['description', text('Description', 36)], ['details', text('Details', 40)], ['rules', text('Spending rules broken', 40)], ['noReceipt', text('Why there is no receipt', 36)]] as Field[]) : []),
    ['amount', { heading: 'Amount', kind: 'money', width: 16 }],
    ['currency', text('Currency', 10)],
    ['billedAmount', text('Billed amount', 14)],
    ['billedCurrency', text('Billed in', 10)],
    ['dayRate', text("Day's rate", 12)],
    ['paidWith', text('Paid with', 16)],
    ['status', text('Status', 22)],
    ['submitted', date('Submitted')],
    ['approved', date('Approved')],
    ['paid', date('Paid on')],
    ...(org ? ([['reference', text('Payment reference', 24)]] as Field[]) : []),
    ['id', text('Claim ID', 38)],
    // Last, so that the columns of files that other programs read stay where they were.
    ['costCenter', text('Cost centre', 13)],
  ];
}

/** Words instead of codes, for files that people read. The CSV keeps the codes, for other programs. */
function readable(r: RegisterRow, key: Key): Value {
  const value = r[key];
  if (value === null) return null;
  if (key === 'status') return STATUS[value as ExpenseStatus] ?? value;
  if (key === 'paidWith') return PAID_WITH[value as PaymentMode] ?? value;
  return value;
}

type Company = { name: string; baseCurrency: string; timezone: string };

function registerAbout(actor: AuthUser, q: RegisterQuery, scope: Scope['kind'], company: Company, filters: About, rows: RegisterRow[]): About {
  const totals = new Map<string, Prisma.Decimal>();
  for (const r of rows) totals.set(r.currency!, (totals.get(r.currency!) ?? new Prisma.Decimal(0)).add(r.amount!));
  const total = [...totals].map(([currency, sum]) => moneyText(sum, currency)).join(' + ') || moneyText(0, company.baseCurrency);
  return [['Total', `${total} in ${countText(rows.length)}`], ...aboutOf(actor, q, scope, company, filters, REGISTER[q.report ?? 'expenses'].counts)];
}

function aboutOf(actor: AuthUser, q: SliceQuery, scope: Scope['kind'], company: Company, filters: About, counts: string): About {
  return [
    ['Period', period(q)],
    ['Counts', counts],
    ['Covers', COVERS[scope](actor.name)],
    ...filters.map(([label, value]): [string, string] => [`Only ${label.toLowerCase()}`, value]),
    ['Made', madeBy(actor, company.timezone)],
  ];
}

/** A person's name is known only when the reader may see a claim of theirs. */
const named = (filters: About, employees: Breakdown): About => filters.map(([label, value]) => [label, label === 'Employee' ? (employees.top[0]?.name ?? value) : value]);

const vendorsTitle = (code: string) => ({ CLOUD: 'Cloud, by provider', SOFTWARE: 'Software, by vendor', HARDWARE: 'Hardware, by vendor' })[code] ?? code;

function budgetTable({ items, total }: Awaited<ReturnType<AnalyticsService['budgetsFor']>>): Table {
  return {
    title: 'Budget and actual',
    note: `${total > items.length ? `The ${items.length} fullest of ${total.toLocaleString('en-IN')} budgets` : 'Fullest first'}, each for its own full period. Employee, merchant and client filters do not apply here.`,
    columns: [
      text('Budget', 36),
      date('From'),
      date('To'),
      { heading: 'Allocated', kind: 'money', width: 18 },
      { heading: 'Approved, not paid', kind: 'money', width: 18 },
      { heading: 'Paid', kind: 'money', width: 18 },
      { heading: 'Left', kind: 'money', width: 18 },
      { heading: 'Used', kind: 'percent', width: 12 },
    ],
    rows: items.map((b) => [b.name, b.startDate, b.endDate, b.allocated.toFixed(2), b.committed.toFixed(2), b.spent.toFixed(2), b.remaining.toFixed(2), b.committed.add(b.spent).div(b.allocated).toNumber()]),
  };
}

/** For paper, where a budget's name already says its period and amounts need the room. */
function withoutColumns(table: Table, headings: string[]): Table {
  const keep = table.columns.map((c) => !headings.includes(c.heading));
  return { ...table, columns: table.columns.filter((_, i) => keep[i]), rows: table.rows.map((r) => r.filter((_, i) => keep[i])) };
}

const DAY = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const MONTH = new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });

function duration(hours: number | null): string {
  if (hours === null) return '–';
  if (hours < 1) return 'Under an hour';
  return hours < 48 ? countText(Math.round(hours), 'hour', 'hours') : countText(Math.round(hours / 24), 'day', 'days');
}
