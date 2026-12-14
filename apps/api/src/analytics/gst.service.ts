import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth-user';
import { Credit, CREDITS, GstFileQuery, GstQuery } from './analytics.dto';
import { AnalyticsService } from './analytics.service';
import { toCsv } from './csv';
import { registerPdf } from './pdf';
import { About, Column, countText, madeBy, MAX_PDF, MAX_SHEET, moneyText, periodText, STATUS, Table } from './report';
import { assertRange, ORG_WIDE, SPENT, spentIn } from './slice';
import { toXlsx } from './xlsx';

type Tx = Prisma.TransactionClient;

/** Why a claim's GST may not be claimed back as it stands. */
const ISSUE = {
  CATEGORY: 'Category without GST credit',
  GSTIN: 'No supplier GSTIN',
  OWN_GSTIN: "Your own company's GSTIN as the supplier",
  INVOICE: 'No invoice number',
  TAX: 'No GST amount',
  RECEIPT: 'No receipt',
  OTHER_STATE: 'State tax of another state',
  REPEATED: 'Same invoice number on another claim',
} as const;
type Issue = keyof typeof ISSUE;
const CREDIT: Record<Credit, string> = { READY: 'Complete', CHECK: 'To check', NO_CREDIT: 'No credit' };
const TITLE = 'GST input report';

interface GstRow {
  id: string;
  date: string;
  supplier: string;
  supplierGstin: string | null;
  invoiceNumber: string | null;
  employee: string;
  category: string;
  amount: Prisma.Decimal;
  cgst: Prisma.Decimal;
  sgst: Prisma.Decimal;
  igst: Prisma.Decimal;
  status: 'APPROVED' | 'SCHEDULED' | 'PAID';
  issues: Issue[];
  credit: Credit | 'NO_DETAILS';
}

interface Total {
  credit: GstRow['credit'];
  count: number;
  amount: Prisma.Decimal;
  cgst: Prisma.Decimal;
  sgst: Prisma.Decimal;
  igst: Prisma.Decimal;
}

/**
 * GST paid on approved claims, for whoever files the company's return: what is complete, what
 * needs a look first, and what the company does not claim back. It prepares the figures; it does
 * not decide what the law allows. Only for people who see every claim.
 */
@Injectable()
export class GstService {
  constructor(private readonly analytics: AnalyticsService) {}

  async report(actor: AuthUser, q: GstQuery) {
    return this.read(actor, q, async (tx, claims, company) => {
      const wanted = q.credit ? Prisma.sql`"credit" = ${q.credit}` : Prisma.sql`"credit" <> 'NO_DETAILS'`;
      const items = await tx.$queryRaw<GstRow[]>`${claims} SELECT * FROM claims WHERE ${wanted} ORDER BY "date" DESC, "id" LIMIT ${q.limit ?? 50} OFFSET ${q.offset ?? 0}`;
      return { company: { gstin: company.gstin, currency: company.baseCurrency }, totals: await totals(tx, claims), items };
    });
  }

  async csv(actor: AuthUser, q: GstFileQuery): Promise<string> {
    const { rows } = await this.all(actor, q, MAX_SHEET);
    const headings = ['Date', 'Supplier', 'Supplier GSTIN', 'Invoice number', 'Employee', 'Category', 'Amount', 'Before GST', 'CGST', 'SGST or UTGST', 'IGST', 'Total GST', 'Credit', 'To check', 'Status', 'Claim ID'];
    return toCsv(
      headings,
      rows.map((r) => [r.date, r.supplier, r.supplierGstin, r.invoiceNumber, r.employee, r.category, r.amount.toFixed(2), beforeTax(r), r.cgst.toFixed(2), r.sgst.toFixed(2), r.igst.toFixed(2), tax(r).toFixed(2), r.credit, r.issues.join(' '), r.status, r.id]),
    );
  }

  async xlsx(actor: AuthUser, q: GstFileQuery): Promise<Buffer> {
    const { rows, about, company, sums } = await this.all(actor, q, MAX_SHEET);
    const claims: Table = {
      title: TITLE,
      columns: [
        { heading: 'Date', kind: 'date', width: 14 },
        text('Supplier', 28),
        text('Supplier GSTIN', 19),
        text('Invoice number', 19),
        text('Employee', 22),
        text('Category', 28),
        money('Amount'),
        money('Before GST'),
        money('CGST'),
        money('SGST or UTGST'),
        money('IGST'),
        money('Total GST'),
        text('GST credit', 12),
        text('To check', 44),
        text('Status', 22),
        text('Claim ID', 38),
      ],
      rows: rows.map((r) => [r.date, r.supplier, r.supplierGstin, r.invoiceNumber, r.employee, r.category, r.amount.toFixed(2), beforeTax(r), r.cgst.toFixed(2), r.sgst.toFixed(2), r.igst.toFixed(2), tax(r).toFixed(2), CREDIT[r.credit as Credit], issuesText(r), STATUS[r.status]!, r.id]),
    };
    const summary: Table = {
      title: 'Totals',
      columns: [text('GST credit', 36), { heading: 'Claims', kind: 'count', width: 10 }, money('Amount'), money('CGST'), money('SGST or UTGST'), money('IGST'), money('Total GST')],
      rows: sums.map((t) => [t.credit === 'NO_DETAILS' ? 'No GST details, not in this report' : CREDIT[t.credit], t.count, t.amount.toFixed(2), t.cgst.toFixed(2), t.sgst.toFixed(2), t.igst.toFixed(2), tax(t).toFixed(2)]),
    };
    return toXlsx([claims, summary], [['Company', company.name], ...about], company.baseCurrency);
  }

  async pdf(actor: AuthUser, q: GstFileQuery): Promise<Buffer> {
    const { rows, about, company } = await this.all(actor, q, MAX_PDF, 'Choose a shorter period, or download Excel instead.');
    const table: Table = {
      title: TITLE,
      columns: [
        { heading: 'Date', kind: 'date', width: 13 },
        text('Supplier', 22),
        text('Supplier GSTIN', 21),
        text('Invoice number', 17),
        text('Employee', 16),
        money('Amount', 16),
        money('CGST', 14),
        money('SGST or UTGST', 14),
        money('IGST', 14),
        text('GST credit', 22),
      ],
      rows: rows.map((r) => [r.date, r.supplier, r.supplierGstin, r.invoiceNumber, r.employee, r.amount.toFixed(2), r.cgst.toFixed(2), r.sgst.toFixed(2), r.igst.toFixed(2), [CREDIT[r.credit as Credit], issuesText(r)].filter(Boolean).join(': ')]),
    };
    return registerPdf(company.name, TITLE, about, table, company.baseCurrency);
  }

  private async all(actor: AuthUser, q: GstFileQuery, max: number, instead = 'Choose a shorter period.') {
    return this.read(actor, q, async (tx, claims, company) => {
      const rows = await tx.$queryRaw<GstRow[]>`${claims} SELECT * FROM claims WHERE "credit" <> 'NO_DETAILS' ORDER BY "date", "id" LIMIT ${max + 1}`;
      if (rows.length > max) throw new BadRequestException(`That is more than ${max.toLocaleString('en-IN')} claims. ${instead}`);
      const sums = await totals(tx, claims);
      const line = (t: Total) => `${moneyText(tax(t), company.baseCurrency)} GST in ${countText(t.count)}`;
      const without = sums.find((t) => t.credit === 'NO_DETAILS')!;
      const blocked = await tx.expenseCategory.findMany({ where: { tenantId: actor.tenantId, gstCredit: false }, select: { name: true }, orderBy: { name: 'asc' } });
      const about: About = [
        ['Company GSTIN', company.gstin ?? 'Not set, so state tax of another state is not marked'],
        ['Period', periodText(q)],
        ['Counts', 'Approved claims with GST details, by expense date'],
        ...sums.filter((t) => t.credit !== 'NO_DETAILS').map((t): [string, string] => [CREDIT[t.credit as Credit], line(t)]),
        ['Left out', `${countText(without.count)} of ${moneyText(without.amount, company.baseCurrency)} without any GST details, in categories with GST credit`],
        ['Not claimed back', blocked.map((c) => c.name).join('; ') || 'Every category is claimed back'],
        ['Note', 'Prepared from what people entered. Compare it with GSTR-2B and your accountant before claiming credit.'],
        ['Made', madeBy(actor, company.timezone)],
      ];
      return { rows, sums, about, company };
    });
  }

  private async read<R>(actor: AuthUser, q: GstFileQuery, fn: (tx: Tx, claims: Prisma.Sql, company: { name: string; gstin: string | null; baseCurrency: string; timezone: string }) => Promise<R>): Promise<R> {
    if (!actor.roles.some((r) => ORG_WIDE.includes(r))) throw new ForbiddenException('Only finance, admins and auditors can see the GST report');
    assertRange(q);
    return this.analytics.snapshot(async (tx) => {
      const company = await tx.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { name: true, gstin: true, baseCurrency: true, timezone: true } });
      // As for the registers: hashing each small table once is right for any number of claims.
      await tx.$executeRaw`SELECT set_config('enable_nestloop', 'off', true)`;
      return fn(tx, claimsIn(actor.tenantId, q, company.gstin), company);
    });
  }
}

const written = (table: 'e' | 'x') => Prisma.sql`regexp_replace(${Prisma.raw(table)}."invoiceNumber", '[^A-Z0-9]+', '-', 'g')`;
const gstYear = (table: 'e' | 'x') => Prisma.sql`extract(year FROM ${Prisma.raw(table)}."expenseDate" - interval '3 months')::int`;

/**
 * The approved claims of the period as `claims`, each with what to check and what that makes of its
 * credit. An invoice used twice is looked for among all approved claims, also outside the period.
 * Suppliers may start their numbers again each financial year, which for GST is April to March
 * whatever the company's own year is. INV/26-1 and INV 26-1 are the same number typed by two people.
 */
function claimsIn(tenantId: string, range: GstFileQuery, ownGstin: string | null): Prisma.Sql {
  const issue = (code: Issue, when: Prisma.Sql) => Prisma.sql`CASE WHEN ${when} THEN ${code} END`;
  const ownState = ownGstin?.slice(0, 2) ?? null;
  return Prisma.sql`
    WITH repeated AS MATERIALIZED (
      SELECT x."supplierGstin", ${written('x')} AS "number", ${gstYear('x')} AS "year" FROM "Expense" x
      WHERE x."tenantId" = ${tenantId}::uuid AND x."status" = ANY(${SPENT}::"ExpenseStatus"[]) AND x."supplierGstin" IS NOT NULL AND x."invoiceNumber" IS NOT NULL
      GROUP BY 1, 2, 3 HAVING COUNT(*) > 1
    ), receipts AS MATERIALIZED (
      SELECT DISTINCT r."expenseId" FROM "Receipt" r WHERE r."tenantId" = ${tenantId}::uuid
    ), judged AS (
      SELECT e."id"::text AS "id", to_char(e."expenseDate", 'YYYY-MM-DD') AS "date", e."merchant" AS "supplier", e."supplierGstin", e."invoiceNumber",
             u."name" AS "employee", c."name" AS "category", e."amount", e."cgst", e."sgst", e."igst", e."status"::text AS "status",
             (e."supplierGstin" IS NULL AND e."invoiceNumber" IS NULL AND e."cgst" + e."sgst" + e."igst" = 0) AS "bare",
             array_remove(ARRAY[
               ${issue('CATEGORY', Prisma.sql`NOT c."gstCredit"`)},
               ${issue('GSTIN', Prisma.sql`e."supplierGstin" IS NULL`)},
               ${issue('OWN_GSTIN', Prisma.sql`e."supplierGstin" = ${ownGstin}::text`)},
               ${issue('INVOICE', Prisma.sql`e."invoiceNumber" IS NULL`)},
               ${issue('TAX', Prisma.sql`e."cgst" + e."sgst" + e."igst" = 0`)},
               ${issue('RECEIPT', Prisma.sql`r."expenseId" IS NULL`)},
               ${issue('OTHER_STATE', Prisma.sql`e."cgst" + e."sgst" > 0 AND left(e."supplierGstin", 2) <> ${ownState}::text`)},
               ${issue('REPEATED', Prisma.sql`x."supplierGstin" IS NOT NULL`)}
             ]::text[], NULL) AS "issues"
      FROM "Expense" e
      JOIN "User" u ON u."id" = e."userId"
      JOIN "ExpenseCategory" c ON c."id" = e."categoryId"
      LEFT JOIN receipts r ON r."expenseId" = e."id"
      LEFT JOIN repeated x ON x."supplierGstin" = e."supplierGstin" AND x."number" = ${written('e')} AND x."year" = ${gstYear('e')}
      WHERE e."tenantId" = ${tenantId}::uuid AND ${spentIn(range)}
    ), claims AS (
      SELECT "id", "date", "supplier", "supplierGstin", "invoiceNumber", "employee", "category", "amount", "cgst", "sgst", "igst", "status", "issues",
             CASE WHEN "bare" THEN 'NO_DETAILS' WHEN 'CATEGORY' = ANY("issues") THEN 'NO_CREDIT' WHEN cardinality("issues") = 0 THEN 'READY' ELSE 'CHECK' END AS "credit"
      FROM judged
      -- Nobody needs to look for the GST on a meal that is not claimed back anyway.
      WHERE NOT ("bare" AND 'CATEGORY' = ANY("issues"))
    )`;
}

/** One line for each kind of credit, also when there are no claims of that kind. */
async function totals(tx: Tx, claims: Prisma.Sql): Promise<Total[]> {
  const rows = await tx.$queryRaw<Total[]>`${claims}
    SELECT "credit", COUNT(*)::int AS "count", SUM("amount") AS "amount", SUM("cgst") AS "cgst", SUM("sgst") AS "sgst", SUM("igst") AS "igst" FROM claims GROUP BY "credit"`;
  const zero = new Prisma.Decimal(0);
  return [...CREDITS, 'NO_DETAILS' as const].map((credit) => rows.find((r) => r.credit === credit) ?? { credit, count: 0, amount: zero, cgst: zero, sgst: zero, igst: zero });
}

const tax = (r: { cgst: Prisma.Decimal; sgst: Prisma.Decimal; igst: Prisma.Decimal }) => r.cgst.add(r.sgst).add(r.igst);
const beforeTax = (r: GstRow) => r.amount.sub(tax(r)).toFixed(2);
const issuesText = (r: GstRow) => r.issues.map((i) => ISSUE[i]).join('; ');
const text = (heading: string, width: number): Column => ({ heading, kind: 'text', width });
const money = (heading: string, width = 16): Column => ({ heading, kind: 'money', width });
