import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isRealDate } from '../common/dates';
import { CategoryField, Details, fieldsOf } from '../org/category-fields';
import type { Breach } from '../policies/policy-check';
import { PrismaService } from '../prisma/prisma.service';
import { AUDIT_KINDS } from './audit-kinds';
import { AuditQuery } from './audit.dto';

const PAGE = 30;
/** Records shown of one act. A big payment batch changes hundreds at once. */
const MAX_LINES = 50;

type Data = Record<string, Prisma.JsonValue>;
const text = (value: Prisma.JsonValue | undefined) => (typeof value === 'string' || typeof value === 'number' ? `${value}` : '');

interface Row {
  id: bigint;
  at: Date;
  tx: bigint;
  actorId: string | null;
  ip: string | null;
  entity: string;
  entityId: string;
  action: string;
  data: Data;
  was: Data | null;
  total: bigint;
}

export interface Change {
  field: string;
  from: Prisma.JsonValue;
  to: Prisma.JsonValue;
  /** The field's own name, for one a category asks about. */
  label?: string;
  /** A password, a key, bank details or a file layout: that it changed, and no more. */
  hidden?: true;
}

export interface Line {
  entity: string;
  entityId: string;
  action: string;
  label: string;
  amount?: Prisma.JsonValue;
  comment?: Prisma.JsonValue;
  changes: Change[];
}

/** Fields that hold the id of another record, and where its name is found. */
const REFERENCES: Record<string, 'person' | 'department' | 'project' | 'category' | 'subcategory' | 'claim' | 'batch' | 'payout' | 'report' | 'costCenter'> = {
  userId: 'person',
  managerId: 'person',
  headId: 'person',
  approverId: 'person',
  ownerId: 'person',
  delegatorId: 'person',
  delegateId: 'person',
  createdById: 'person',
  paidById: 'person',
  updatedById: 'person',
  departmentId: 'department',
  projectId: 'project',
  categoryId: 'category',
  subcategoryId: 'subcategory',
  otherSubcategoryIds: 'subcategory',
  expenseId: 'claim',
  batchId: 'batch',
  payoutId: 'payout',
  reportId: 'report',
  costCenterId: 'costCenter',
};

/** In the log, but of no use to a reader: ids, and times that repeat the time of the act. */
const UNSHOWN = new Set(['id', 'currentStep', 'submittedAt', 'decidedAt', 'paidAt', 'createdById', 'paidById', 'updatedById', 'sha256', 'sizeBytes', 'fingerprint']);

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** The newest acts first. One act is everything that was saved together, such as a payment batch with its claims. */
  async list(tenantId: string, q: AuditQuery) {
    const dates = [q.from, q.to, q.before?.slice(0, 10)];
    if (dates.some((d) => d && !isRealDate(d))) throw new BadRequestException('There is no such date');
    const company = await this.prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } });
    const rows = await this.prisma.$transaction(async (tx) => {
      const where = [Prisma.sql`"tenantId" = ${tenantId}::uuid`];
      // "at" holds UTC without a zone. A day starts at midnight in the company's zone.
      const midnight = (date: string, days: number) =>
        Prisma.sql`timezone('UTC', timezone(${company.timezone}, ${date}::date + ${days}::int * interval '1 day'))`;
      if (q.from) where.push(Prisma.sql`"at" >= ${midnight(q.from, 0)}`);
      if (q.to) where.push(Prisma.sql`"at" < ${midnight(q.to, 1)}`);
      if (q.userId) where.push(Prisma.sql`"actorId" = ${q.userId}::uuid`);
      if (q.kind) where.push(Prisma.sql`"entity" IN (${Prisma.join([...AUDIT_KINDS[q.kind]])})`);
      if (q.before) {
        const [at, id] = q.before.split('_');
        where.push(Prisma.sql`("at", "tx") < (timezone('UTC', ${at}::timestamptz), ${BigInt(id)}::bigint)`);
      }
      // What the act is about comes first, so a long list of claims cannot push it off the page. Then
      // each claim's step with the change that came with it, then the rest.
      const order = Prisma.sql`"entity" NOT IN ('PaymentBatch', 'ApprovalRule', 'Tenant'), CASE WHEN "entity" IN ('Expense', 'ExpenseEvent') THEN "entityId" END, "entity" DESC, "id"`;
      // Narrowing picks the acts; each is then shown whole.
      return tx.$queryRaw<Row[]>`
        WITH acts AS (
          SELECT "at", "tx" FROM "AuditLog" WHERE ${Prisma.join(where, ' AND ')}
          GROUP BY "at", "tx" ORDER BY "at" DESC, "tx" DESC LIMIT ${PAGE + 1}
        )
        SELECT l.* FROM acts CROSS JOIN LATERAL (
          SELECT "id", "at", "tx", "actorId", "ip", "entity", "entityId", "action", "data", "was", count(*) OVER () AS "total"
          FROM "AuditLog" a WHERE a."tenantId" = ${tenantId}::uuid AND a."at" = acts."at" AND a."tx" = acts."tx"
          ORDER BY ${order} LIMIT ${MAX_LINES}
        ) l ORDER BY l."at" DESC, l."tx" DESC, ${order}`;
    });

    const acts = new Map<string, Row[]>();
    for (const row of rows) {
      const key = `${row.at.toISOString()}_${row.tx}`;
      acts.set(key, [...(acts.get(key) ?? []), row]);
    }
    const page = [...acts.entries()].slice(0, PAGE);
    const names = await this.names(tenantId, page.flatMap(([, r]) => r));
    return {
      items: page.map(([id, r]) => ({
        id,
        at: r[0].at,
        person: r[0].actorId ? { id: r[0].actorId, name: names.get(r[0].actorId) ?? 'Unknown' } : null,
        ip: r[0].ip,
        lines: this.lines(r, names),
        unshown: Number(r[0].total) - r.length,
      })),
      next: acts.size > PAGE ? page[page.length - 1][0] : null,
    };
  }

  /** The records of one act, with what belongs together on one line. */
  private lines(rows: Row[], names: Map<string, string>): Line[] {
    const lines: Line[] = [];
    const stepOf = new Map<string, Line>();
    const steps = new Map<string, { from: string[]; to: string[] }>();
    for (const row of rows) {
      if (row.entity === 'ApprovalRuleStep') {
        const s = steps.get(row.entityId) ?? { from: [], to: [] };
        const name = row.data.kind === 'SPECIFIC_USER' ? (names.get(text(row.data.userId)) ?? 'Unknown') : text(row.data.kind);
        (row.action === 'DELETED' ? s.from : s.to)[Number(row.data.position)] = name;
        steps.set(row.entityId, s);
        continue;
      }
      const line: Line = {
        entity: row.entity === 'ExpenseEvent' ? 'Expense' : row.entity,
        entityId: row.entityId,
        action: row.action,
        label: this.label(row, names),
        changes: row.entity === 'ExpenseEvent' ? [] : this.changes(row, names),
        ...('amount' in row.data && { amount: row.data.amount }),
        ...(row.data.comment && { comment: row.data.comment }),
      };
      // "Approved" says more than "changed": the step a claim took, read first, carries the changes that came with it.
      const step = stepOf.get(row.entityId);
      if (row.entity === 'ExpenseEvent' && !step) stepOf.set(row.entityId, line);
      if (row.entity === 'Expense' && row.action === 'CHANGED' && step) {
        step.changes.push(...line.changes);
        step.amount = line.amount;
        continue;
      }
      lines.push(line);
    }
    for (const [ruleId, { from, to }] of steps) {
      const change = { field: 'steps', from: from.filter(Boolean), to: to.filter(Boolean) };
      if (JSON.stringify(change.from) === JSON.stringify(change.to)) continue;
      const rule = lines.find((l) => l.entity === 'ApprovalRule' && l.entityId === ruleId);
      if (rule) rule.changes.push(change);
      else lines.push({ entity: 'ApprovalRule', entityId: ruleId, action: 'CHANGED', label: names.get(ruleId) ?? '', changes: [change] });
    }
    return lines;
  }

  private changes(row: Row, names: Map<string, string>): Change[] {
    const show = (field: string, value: Prisma.JsonValue | undefined): Prisma.JsonValue => {
      if (value === undefined || value === null) return null;
      if (field === 'fieldKey' || field === 'whenKey') return names.get(`${text(row.data.categoryId)} ${text(value)}`) ?? value;
      if (field in REFERENCES && Array.isArray(value)) return value.map((id) => names.get(text(id)) ?? 'Unknown');
      if (field in REFERENCES) return names.get(text(value)) ?? 'Unknown';
      // Stored in UTC without saying so.
      if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+$/.test(value)) return `${value}Z`;
      return value;
    };
    const isHidden = (value: Prisma.JsonValue | undefined) => typeof value === 'object' && value !== null && !Array.isArray(value);
    const fields = Object.keys(row.action === 'CHANGED' ? (row.was ?? {}) : row.data).filter((f) => !UNSHOWN.has(f) && !(row.entity === 'PaymentBatch' && f === 'cancelledAt'));
    const answers = fields.includes('details') ? this.answers(row, names) : [];
    const asked = (value: Prisma.JsonValue | undefined) => ((value ?? []) as unknown as CategoryField[]).map((f) => `${f.label} (${[f.options ? `one of: ${f.options.join(' / ')}` : f.type.toLowerCase(), f.required && 'required', !f.active && 'not in use'].filter(Boolean).join('; ')})`);
    const broken = (value: Prisma.JsonValue | undefined) => ((value ?? []) as unknown as Breach[]).map((b) => b.message);
    return fields
      .filter((f) => f !== 'details')
      .map((field): Change => {
        const from = row.action === 'CHANGED' ? row.was?.[field] : row.action === 'DELETED' ? row.data[field] : null;
        const to = row.action === 'DELETED' ? null : row.data[field];
        if (field === 'fields') return { field, from: asked(from), to: asked(to) };
        if (field === 'policyFlags') return { field, from: broken(from), to: broken(to) };
        // Whether there was one before and is one now can be said.
        if (isHidden(from) || isHidden(to)) return { field, from: isHidden(from), to: isHidden(to), hidden: true };
        return { field, from: show(field, from), to: show(field, to) };
      })
      .filter((c) => JSON.stringify(c.from) !== JSON.stringify(c.to) || c.hidden)
      .concat(answers);
  }

  /** A claim's answers to its category's own fields, one change for each. */
  private answers(row: Row, names: Map<string, string>): Change[] {
    const before = (row.action === 'CREATED' ? {} : row.action === 'DELETED' ? row.data.details : row.was?.details) as Details;
    const after = (row.action === 'DELETED' ? {} : row.data.details) as Details;
    const categories = [row.data.categoryId, row.was?.categoryId].map(text);
    return [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((key) => before[key] !== after[key])
      .map((key) => ({ field: 'details', label: categories.map((c) => names.get(`${c} ${key}`)).find(Boolean) ?? 'Removed field', from: before[key] ?? null, to: after[key] ?? null }));
  }

  /** What the record is called, for someone who reads only this line. */
  private label({ entity, entityId, data }: Row, names: Map<string, string>): string {
    const name = (id: Prisma.JsonValue | undefined) => (typeof id === 'string' ? (names.get(id) ?? 'Unknown') : '');
    switch (entity) {
      case 'Expense':
        return `${text(data.merchant)} (${name(data.userId)})`;
      case 'ExpenseEvent':
        return names.get(entityId) ?? '';
      case 'Receipt':
        return text(data.fileName);
      case 'ExpenseReport':
        return `${text(data.title)} (${name(data.userId)})`;
      case 'Budget':
        return [name(data.departmentId), name(data.projectId), name(data.categoryId)].filter(Boolean).join(', ') || 'Whole company';
      case 'PaymentBatch':
        return text(data.number);
      case 'BankFile':
        return name(data.batchId);
      case 'TwoStep':
        return name(entityId);
      case 'Payout':
      case 'BankAccount':
      case 'PushDevice':
      case 'ReportSchedule':
        return name(data.userId);
      case 'ProjectMember':
        return `${name(data.userId)} on ${name(data.projectId)}`;
      case 'Delegation':
        return `${name(data.delegatorId)} to ${name(data.delegateId)}`;
      case 'PolicyRule':
        return `${text(data.kind)}${data.categoryId ? ` ${name(data.subcategoryId) || name(data.categoryId)}` : ''}`;
      case 'BankFileSetup':
        return '';
      default:
        return text(data.name);
    }
  }

  /** Today's names of everything these rows refer to by id. */
  private async names(tenantId: string, rows: Row[]): Promise<Map<string, string>> {
    const ids: Record<string, Set<string>> = { person: new Set(), department: new Set(), project: new Set(), category: new Set(), subcategory: new Set(), claim: new Set(), batch: new Set(), payout: new Set(), report: new Set(), rule: new Set(), costCenter: new Set() };
    for (const row of rows) {
      if (row.actorId) ids.person.add(row.actorId);
      if (row.entity === 'TwoStep') ids.person.add(row.entityId);
      if (row.entity === 'ExpenseEvent') ids.claim.add(row.entityId);
      if (row.entity === 'ApprovalRuleStep') ids.rule.add(row.entityId);
      for (const data of [row.data, row.was ?? {}]) {
        for (const [field, value] of Object.entries(data)) {
          if (field in REFERENCES) for (const id of [value].flat()) if (typeof id === 'string') ids[REFERENCES[field]].add(id);
        }
      }
    }
    const where = (kind: string) => ({ tenantId, id: { in: [...ids[kind]] } });
    const named = { id: true, name: true };
    const [people, departments, projects, categories, subcategories, rules, claims, batches, payouts, reports, costCenters] = await Promise.all([
      this.prisma.user.findMany({ where: where('person'), select: named }),
      this.prisma.department.findMany({ where: where('department'), select: named }),
      this.prisma.project.findMany({ where: where('project'), select: named }),
      this.prisma.expenseCategory.findMany({ where: where('category'), select: { ...named, fields: true } }),
      this.prisma.expenseSubcategory.findMany({ where: where('subcategory'), select: named }),
      this.prisma.approvalRule.findMany({ where: where('rule'), select: named }),
      this.prisma.expense.findMany({ where: where('claim'), select: { id: true, merchant: true, user: { select: { name: true } } } }),
      this.prisma.paymentBatch.findMany({ where: where('batch'), select: { id: true, number: true } }),
      this.prisma.payout.findMany({ where: where('payout'), select: { id: true, batch: { select: { number: true } } } }),
      this.prisma.expenseReport.findMany({ where: where('report'), select: { id: true, title: true } }),
      this.prisma.costCenter.findMany({ where: where('costCenter'), select: named }),
    ]);
    return new Map([
      // One deleted since has its title in the log itself, when it is on the same page.
      ...rows.filter((r) => r.entity === 'ExpenseReport').map((r): [string, string] => [r.entityId, text(r.data.title)]),
      ...[...people, ...departments, ...projects, ...categories, ...subcategories, ...rules, ...costCenters].map((r): [string, string] => [r.id, r.name]),
      ...categories.flatMap((c) => fieldsOf(c).map((f): [string, string] => [`${c.id} ${f.key}`, f.label])),
      ...claims.map((c): [string, string] => [c.id, `${c.merchant} (${c.user.name})`]),
      ...batches.map((b): [string, string] => [b.id, String(b.number)]),
      ...payouts.map((p): [string, string] => [p.id, String(p.batch.number)]),
      ...reports.map((r): [string, string] => [r.id, r.title]),
    ]);
  }
}
