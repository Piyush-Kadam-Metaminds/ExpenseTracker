import { BudgetPeriod, ExpenseStatus, PolicyEffect, PolicyKind, PolicyRule, Prisma } from '@prisma/client';
import { moneyText } from '../analytics/report';
import { periodBounds } from '../budgets/budget-usage';
import { fromDateString, toDateString, todayIn } from '../common/dates';
import { CategoryField, Details, detailsOf, fieldsOf } from '../org/category-fields';

/** A spending rule that a claim breaks, as it is kept with the claim. */
export interface Breach {
  ruleId: string;
  kind: PolicyKind;
  effect: PolicyEffect;
  message: string;
}

export interface ClaimForPolicy {
  /** Left out of the claims it is compared with. */
  id?: string;
  tenantId: string;
  userId: string;
  expenseDate: Date;
  merchant: string;
  amount: Prisma.Decimal;
  categoryId: string;
  subcategoryId: string | null;
  projectId: string | null;
  details: Details;
}

/** The claims that count towards a month. Drafts, rejected and sent-back ones do not. */
const FILED = [ExpenseStatus.SUBMITTED, ExpenseStatus.APPROVED, ExpenseStatus.SCHEDULED, ExpenseStatus.PAID];
const WORST_FIRST = [PolicyEffect.BLOCK, PolicyEffect.EXTRA_APPROVAL, PolicyEffect.WARN];
const DAY_MS = 86_400_000;
const monthText = (month: string) => new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));
const dayText = (date: Date) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
const lastDayOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0));
const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'UTC' });

export const breachesOf = (claim: { policyFlags: Prisma.JsonValue }) => claim.policyFlags as unknown as Breach[];
export const needsSignOff = (breaches: Breach[]) => breaches.filter((b) => b.effect === PolicyEffect.EXTRA_APPROVAL);

/** "Slack Technologies, Inc." and "slack" compare as words, without capitals and punctuation. */
export const inWords = (name: string) => ` ${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const isBlank = (field: CategoryField, answer: string) => (field.type === 'CHOICE' ? answer : inWords(answer).trim()) === '';
/** The one of `answers` that was given. Typed text may say more, such as "Navi Mumbai, Vashi"; a choice is exact. */
const given = (field: CategoryField, answer: string, answers: string[]) => answers.find((a) => (field.type === 'CHOICE' ? a === answer : inWords(answer).includes(inWords(a))));

const RULE_INCLUDE = { category: { select: { name: true, fields: true, subcategories: { select: { id: true, name: true, active: true }, orderBy: { name: 'asc' } } } } } satisfies Prisma.PolicyRuleInclude;
type FoundRule = Prisma.PolicyRuleGetPayload<{ include: typeof RULE_INCLUDE }>;

/** The sub-categories a rule is about, counted together; none means all. */
const subcategoriesOf = (rule: PolicyRule) => (rule.subcategoryId ? [rule.subcategoryId, ...rule.otherSubcategoryIds] : []);
/** Such as "Team meals, Overtime meals", or the category. */
const scopeName = (rule: FoundRule) => few(rule.category?.subcategories.filter((s) => subcategoriesOf(rule).includes(s.id)).map((s) => s.name) ?? []) || rule.category?.name;
/** A field that went out of use is no longer asked, so a rule about it does nothing until it is back. */
const isResting = (rule: FoundRule) => [rule.fieldKey, rule.whenKey].some((key) => key !== null && !(rule.category && fieldsOf(rule.category).some((f) => f.key === key && f.active)));
const few = (names: string[]) => names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');

/** Every active rule that the claim breaks, the strictest first. */
export async function brokenRules(tx: Prisma.TransactionClient, claim: ClaimForPolicy): Promise<Breach[]> {
  const { tenantId } = claim;
  const found = await tx.policyRule.findMany({
    where: {
      tenantId,
      active: true,
      AND: [{ OR: [{ categoryId: null }, { categoryId: claim.categoryId }] }, ...(claim.subcategoryId ? [{ OR: [{ subcategoryId: null }, { subcategoryId: claim.subcategoryId }, { otherSubcategoryIds: { has: claim.subcategoryId } }] }] : [])],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: RULE_INCLUDE,
  });
  if (found.length === 0) return [];
  const { grade } = await tx.user.findFirstOrThrow({ where: { id: claim.userId, tenantId }, select: { grade: true } });
  const { baseCurrency, timezone, fiscalYearStartMonth } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { baseCurrency: true, timezone: true, fiscalYearStartMonth: true } });

  const breaches: Breach[] = [];
  const forThisGrade = found.filter((rule) => rule.grade === null || rule.grade === grade);
  // Without a sub-category nobody can tell whether its rules are kept, so leaving it out is no way around them.
  const unplaced = claim.subcategoryId ? [] : forThisGrade.filter((rule) => !isResting(rule) && rule.category?.subcategories.some((s) => s.active && subcategoriesOf(rule).includes(s.id)));
  const strictest = unplaced.sort((a, b) => WORST_FIRST.indexOf(a.effect) - WORST_FIRST.indexOf(b.effect))[0];
  if (strictest) {
    const message = `Choose a sub-category, because some have their own rules (${strictest.category!.name}).`;
    breaches.push({ ruleId: strictest.id, kind: strictest.kind, effect: strictest.effect, message });
  }
  /** The strictest rule that this claim may break, depending on an answer which is still empty, by field. */
  const waiting = new Map<string, { rule: (typeof found)[number]; label: string }>();
  for (const rule of forThisGrade) {
    const only = subcategoriesOf(rule);
    if (only.length > 0 && (claim.subcategoryId === null || !only.includes(claim.subcategoryId))) continue;
    if (isResting(rule)) continue;
    const fields = rule.category ? fieldsOf(rule.category) : [];
    const field = fields.find((f) => f.key === rule.whenKey);
    const answer = field && String(claim.details[field.key] ?? '');
    const unanswered = field !== undefined && isBlank(field, answer!);
    let when: string | undefined;
    if (field && !unanswered) {
      const match = given(field, answer!, rule.whenAnswers);
      if ((match === undefined) !== rule.whenNot) continue;
      when = `${field.label}: ${match ?? answer}`;
    }
    const problem = await problemWith(tx, claim, rule, { money: (amount) => moneyText(amount, baseCurrency), today: todayIn(timezone), fiscalYearStartMonth, fields });
    if (!problem) continue;
    if (unanswered) {
      const other = waiting.get(field.key);
      if (!other || WORST_FIRST.indexOf(rule.effect) < WORST_FIRST.indexOf(other.rule.effect)) waiting.set(field.key, { rule, label: field.label });
      continue;
    }
    const about = [scopeName(rule), when].filter(Boolean).join('; ');
    const message = [`${problem}${about ? ` (${about})` : ''}.`, rule.advice].filter(Boolean).join(' ');
    breaches.push({ ruleId: rule.id, kind: rule.kind, effect: rule.effect, message });
  }
  for (const { rule, label } of waiting.values()) {
    const message = `"${label}" is empty, and what is allowed depends on it (${scopeName(rule)}).`;
    breaches.push({ ruleId: rule.id, kind: rule.kind, effect: rule.effect, message });
  }
  return breaches.sort((a, b) => WORST_FIRST.indexOf(a.effect) - WORST_FIRST.indexOf(b.effect));
}

interface Around {
  money: (amount: Prisma.Decimal) => string;
  today: string;
  fiscalYearStartMonth: number;
  fields: CategoryField[];
}

/** What is wrong, for the person filing and for whoever approves. It never names another person. */
async function problemWith(tx: Prisma.TransactionClient, claim: ClaimForPolicy, rule: PolicyRule, { money, today, fiscalYearStartMonth, fields }: Around): Promise<string | null> {
  const limit = rule.limit ?? new Prisma.Decimal(0);
  const field = fields.find((f) => f.key === rule.fieldKey);
  const answer = field && claim.details[field.key];

  switch (rule.kind) {
    case PolicyKind.CLAIM_LIMIT:
      return claim.amount.gt(limit) ? `${money(claim.amount)} is over the limit of ${money(limit)} for one claim` : null;

    case PolicyKind.MONTH_LIMIT: {
      const month = claim.expenseDate.toISOString().slice(0, 7);
      const first = fromDateString(`${month}-01`);
      const { _sum } = await tx.expense.aggregate({
        where: {
          ...sameKind(claim, rule),
          userId: claim.userId,
          expenseDate: { gte: first, lte: lastDayOf(month) },
        },
        _sum: { amount: true },
      });
      const total = claim.amount.add(_sum.amount ?? 0);
      return total.gt(limit) ? `With this claim, ${monthText(month)} comes to ${money(total)}. The limit is ${money(limit)} a month` : null;
    }

    case PolicyKind.DAY_LIMIT: {
      const others = await tx.expense.findMany({ where: { ...sameKind(claim, rule), userId: claim.userId, expenseDate: claim.expenseDate }, select: { amount: true, details: true } });
      // A bill for several people counts with one person's part. Without the number it counts in full.
      const part = ({ amount, details }: { amount: Prisma.Decimal; details: Details }) => {
        const people = field ? Number(details[field.key] ?? 0) : 1;
        return people > 1 ? amount.div(people) : amount;
      };
      // Thirds do not add up exactly: three of 166.666… must not be more than 500.
      const total = others.reduce((sum, e) => sum.add(part({ amount: e.amount, details: detailsOf(e) })), part(claim)).toDecimalPlaces(8);
      if (total.lte(limit)) return null;
      return `With this claim, ${dayText(claim.expenseDate)} comes to ${money(total.toDecimalPlaces(2, Prisma.Decimal.ROUND_UP))}${field ? ' for each person' : ''}. The limit is ${money(limit)} a day`;
    }

    case PolicyKind.YEAR_LIMIT: {
      if (field && isBlank(field, String(answer ?? ''))) return `"${field.label}" is empty. The limit is ${money(limit)} a year for each`;
      const { startDate, endDate } = periodBounds(BudgetPeriod.YEAR, toDateString(claim.expenseDate), fiscalYearStartMonth);
      const year = `the year from ${dayText(startDate)}`;
      if (!field) {
        const { _sum } = await tx.expense.aggregate({ where: { ...sameKind(claim, rule), userId: claim.userId, expenseDate: { gte: startDate, lte: endDate } }, _sum: { amount: true } });
        const total = claim.amount.add(_sum.amount ?? 0);
        return total.gt(limit) ? `With this claim, ${year} comes to ${money(total)}. The limit is ${money(limit)} a year` : null;
      }
      if (claim.amount.gt(limit)) return `${money(claim.amount)} is over the limit of ${money(limit)} a year for the same “${field.label}”`;
      const [{ others }] = await tx.$queryRaw<{ others: Prisma.Decimal }[]>`
        SELECT coalesce(sum(e."amount"), 0) AS "others" FROM "Expense" e
        WHERE e."tenantId" = ${claim.tenantId}::uuid AND e."categoryId" = ${rule.categoryId}::uuid
          AND e."expenseDate" BETWEEN ${startDate}::date AND ${endDate}::date
          AND e."status"::text = ANY(${FILED}::text[]) AND e."id" IS DISTINCT FROM ${claim.id ?? null}::uuid
          AND (${rule.subcategoryId}::uuid IS NULL OR e."subcategoryId" = ANY(${subcategoriesOf(rule)}::uuid[]))
          AND ${plain(Prisma.sql`e."details" ->> ${field.key}`)} = ${plain(Prisma.sql`${String(answer)}::text`)}`;
      // Without the total, because it can be made of colleagues' claims.
      return claim.amount.add(others).gt(limit) ? `With the claims already filed for ${year}, this goes over the limit of ${money(limit)} a year for the same “${field.label}”` : null;
    }

    case PolicyKind.ALLOWED_ANSWERS: {
      const allowed = few(rule.answers);
      if (isBlank(field!, String(answer ?? ''))) return `"${field!.label}" is empty. Allowed: ${allowed}`;
      return given(field!, String(answer), rule.answers) === undefined ? `${field!.label}: ${answer} is not allowed. Allowed: ${allowed}` : null;
    }

    case PolicyKind.UNIT_LIMIT: {
      const units = new Prisma.Decimal(Number(answer ?? 0));
      if (units.lte(0)) return `"${field!.label}" is empty. The limit is ${money(limit)} for each`;
      const each = claim.amount.div(units);
      // Rounded up, so that just over the limit does not read as the limit.
      return each.gt(limit) ? `${field!.label}: ${units.toString()}, so ${money(each.toDecimalPlaces(2, Prisma.Decimal.ROUND_UP))} each. The limit is ${money(limit)}` : null;
    }

    case PolicyKind.ONCE_A_MONTH: {
      const month = monthOf(fields, claim);
      const { filed, isFor } = monthly(claim, rule, fields, field, month);
      if (field && isBlank(field, String(answer ?? ''))) return `"${field.label}" is empty. Each can be claimed once a month`;
      // The same connection claimed by two people is found too.
      const [{ taken }] = await tx.$queryRaw<{ taken: boolean }[]>`SELECT EXISTS (SELECT 1 FROM "Expense" e WHERE ${filed} AND ${isFor(month)}) AS "taken"`;
      if (!taken) return null;
      // Without the number itself: this is also shown in emails and on locked phones.
      return field ? `There is already a claim for ${monthText(month)} with the same “${field.label}”. The limit is one a month` : `There is already a claim for ${monthText(month)}. The limit is one a month`;
    }

    case PolicyKind.MONTH_JUMP: {
      const month = monthOf(fields, claim);
      if (field && isBlank(field, String(answer ?? ''))) return `"${field.label}" is empty. Each is compared with the month before`;
      const before = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1)).toISOString().slice(0, 7);
      const { filed, isFor } = monthly(claim, rule, fields, field, before);
      const [{ last, others }] = await tx.$queryRaw<{ last: Prisma.Decimal; others: Prisma.Decimal }[]>`
        SELECT coalesce(sum(e."amount") FILTER (WHERE ${isFor(before)}), 0) AS "last", coalesce(sum(e."amount") FILTER (WHERE ${isFor(month)}), 0) AS "others"
        FROM "Expense" e WHERE ${filed}`;
      // The first bill, or the first one claimed here, has nothing to be compared with.
      if (last.lte(0)) return null;
      const now = claim.amount.add(others);
      // Without the amounts, because they can be made of colleagues' claims.
      return now.mul(100).gt(last.mul(100 + rule.percent!)) ? `With this claim, ${monthText(month)} is ${rule.percent ? `more than ${rule.percent}% ` : ''}above ${monthText(before)}${field ? ` for the same “${field.label}”` : ''}` : null;
    }

    case PolicyKind.PROJECT_REQUIRED:
      return claim.projectId ? null : 'A project is needed';

    case PolicyKind.APPROVED_MERCHANTS: {
      // Not filled in yet. A name of only signs, such as "--", is filled in, and is on no list.
      if (claim.merchant.trim() === '') return null;
      const merchant = inWords(claim.merchant);
      return rule.merchants.some((m) => merchant.includes(inWords(m))) ? null : `${claim.merchant} is not on the approved list`;
    }

    case PolicyKind.WEEKEND:
      return [0, 6].includes(claim.expenseDate.getUTCDay()) ? `The expense is dated on a ${weekday.format(claim.expenseDate)}` : null;

    case PolicyKind.TIME_OF_DAY: {
      const [from, to] = [rule.fromTime!, rule.toTime!];
      const time = String(answer ?? '');
      if (time === '') return `"${field!.label}" is empty. Allowed: ${from} to ${to}`;
      const inside = from <= to ? time >= from && time <= to : time >= from || time <= to;
      return inside ? null : `${field!.label}: ${time} is not between ${from} and ${to}`;
    }

    case PolicyKind.TOO_OLD: {
      const age = Math.round((fromDateString(today).getTime() - claim.expenseDate.getTime()) / DAY_MS);
      return age > rule.days! ? `The expense is ${age} days old. The limit is ${rule.days} days` : null;
    }
  }
}

/** For answers written the same way but for spaces and punctuation, such as 98765-43210 and 9876543210. */
const plain = (text: Prisma.Sql) => Prisma.sql`regexp_replace(lower(${text}), '[[:space:][:punct:]]+', '', 'g')`;

const monthKeyOf = (fields: CategoryField[]) => fields.find((f) => f.type === 'MONTH' && f.active)?.key;

/**
 * The month a claim is for, as YYYY-MM. Two bills paid in one month can be for different months, so a category
 * that asks which goes by that.
 */
export function monthOf(fields: CategoryField[], claim: { details: Details; expenseDate: Date }): string {
  const key = monthKeyOf(fields);
  return String((key && claim.details[key]) || toDateString(claim.expenseDate).slice(0, 7));
}

/** SQL conditions for the other claims (as e) that a rule compares with this one: filed for `first` up to the claim's own month, and for one of those. */
function monthly(claim: ClaimForPolicy, rule: PolicyRule, fields: CategoryField[], field: CategoryField | undefined, first: string) {
  const monthKey = monthKeyOf(fields);
  const same = field ? Prisma.sql`${plain(Prisma.sql`e."details" ->> ${field.key}`)} = ${plain(Prisma.sql`${String(claim.details[field.key] ?? '')}::text`)}` : Prisma.sql`e."userId" = ${claim.userId}::uuid`;
  // Only dates that can be for these months, so the search does not grow with every claim ever filed. A bill can
  // be paid up to a year before the month it is for, and long after it.
  const from = fromDateString(`${first}-01`);
  if (monthKey) from.setUTCFullYear(from.getUTCFullYear() - 1);
  const dates = Prisma.sql`e."expenseDate" >= ${from}::date ${monthKey ? Prisma.empty : Prisma.sql`AND e."expenseDate" <= ${lastDayOf(monthOf(fields, claim))}::date`}`;
  const filed = Prisma.sql`
    e."tenantId" = ${claim.tenantId}::uuid AND e."categoryId" = ${rule.categoryId}::uuid AND ${dates}
    AND e."status"::text = ANY(${FILED}::text[]) AND e."id" IS DISTINCT FROM ${claim.id ?? null}::uuid
    AND (${rule.subcategoryId}::uuid IS NULL OR e."subcategoryId" = ANY(${subcategoriesOf(rule)}::uuid[]))
    AND ${same}`;
  const isFor = (month: string) => Prisma.sql`coalesce(${monthKey ? Prisma.sql`e."details" ->> ${monthKey}` : Prisma.sql`NULL`}, to_char(e."expenseDate", 'YYYY-MM')) = ${month}`;
  return { filed, isFor };
}

/** The other filed claims that a rule counts together with this one. */
const sameKind = (claim: ClaimForPolicy, rule: PolicyRule): Prisma.ExpenseWhereInput => ({
  tenantId: claim.tenantId,
  status: { in: FILED },
  ...(claim.id && { id: { not: claim.id } }),
  ...(rule.categoryId && { categoryId: rule.categoryId }),
  ...(rule.subcategoryId && { subcategoryId: { in: subcategoriesOf(rule) } }),
});
