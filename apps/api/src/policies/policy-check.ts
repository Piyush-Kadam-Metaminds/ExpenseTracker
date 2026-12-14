import { ExpenseStatus, PolicyEffect, PolicyKind, PolicyRule, Prisma } from '@prisma/client';
import { moneyText } from '../analytics/report';
import { fromDateString, todayIn } from '../common/dates';
import { CategoryField, Details, fieldsOf } from '../org/category-fields';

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
const weekday = new Intl.DateTimeFormat('en-IN', { weekday: 'long', timeZone: 'UTC' });

export const breachesOf = (claim: { policyFlags: Prisma.JsonValue }) => claim.policyFlags as unknown as Breach[];
export const needsSignOff = (breaches: Breach[]) => breaches.filter((b) => b.effect === PolicyEffect.EXTRA_APPROVAL);

/** "Slack Technologies, Inc." and "slack" compare as words, without capitals and punctuation. */
export const inWords = (name: string) => ` ${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/** Every active rule that the claim breaks, the strictest first. */
export async function brokenRules(tx: Prisma.TransactionClient, claim: ClaimForPolicy): Promise<Breach[]> {
  const { tenantId } = claim;
  const found = await tx.policyRule.findMany({
    where: {
      tenantId,
      active: true,
      AND: [{ OR: [{ categoryId: null }, { categoryId: claim.categoryId }] }, { OR: [{ subcategoryId: null }, ...(claim.subcategoryId ? [{ subcategoryId: claim.subcategoryId }] : [])] }],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    include: { category: { select: { name: true, fields: true } }, subcategory: { select: { name: true } } },
  });
  if (found.length === 0) return [];
  const { grade } = await tx.user.findFirstOrThrow({ where: { id: claim.userId, tenantId }, select: { grade: true } });
  const { baseCurrency, timezone } = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { baseCurrency: true, timezone: true } });

  const breaches: Breach[] = [];
  for (const rule of found) {
    if (rule.grade !== null && rule.grade !== grade) continue;
    const problem = await problemWith(tx, claim, rule, {
      money: (amount) => moneyText(amount, baseCurrency),
      today: todayIn(timezone),
      fields: rule.category ? fieldsOf(rule.category) : [],
    });
    if (!problem) continue;
    const about = rule.subcategory?.name ?? rule.category?.name;
    const message = [`${problem}${about ? ` (${about})` : ''}.`, rule.advice].filter(Boolean).join(' ');
    breaches.push({ ruleId: rule.id, kind: rule.kind, effect: rule.effect, message });
  }
  return breaches.sort((a, b) => WORST_FIRST.indexOf(a.effect) - WORST_FIRST.indexOf(b.effect));
}

interface Around {
  money: (amount: Prisma.Decimal) => string;
  today: string;
  fields: CategoryField[];
}

/** What is wrong, for the person filing and for whoever approves. It never names another person. */
async function problemWith(tx: Prisma.TransactionClient, claim: ClaimForPolicy, rule: PolicyRule, { money, today, fields }: Around): Promise<string | null> {
  const limit = rule.limit ?? new Prisma.Decimal(0);
  // A field that went out of use is no longer asked, so the rule rests until it is back.
  const field = fields.find((f) => f.key === rule.fieldKey && f.active);
  if (rule.fieldKey && !field) return null;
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
          expenseDate: { gte: first, lt: new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1)) },
        },
        _sum: { amount: true },
      });
      const total = claim.amount.add(_sum.amount ?? 0);
      return total.gt(limit) ? `With this claim, ${monthText(month)} comes to ${money(total)}. The limit is ${money(limit)} a month` : null;
    }

    case PolicyKind.UNIT_LIMIT: {
      const units = new Prisma.Decimal(Number(answer ?? 0));
      if (units.lte(0)) return `"${field!.label}" is empty. The limit is ${money(limit)} for each`;
      const each = claim.amount.div(units);
      return each.gt(limit) ? `${field!.label}: ${units.toString()}, so ${money(each)} each. The limit is ${money(limit)}` : null;
    }

    case PolicyKind.ONCE_A_MONTH: {
      // Two bills paid in one month can be for different months, so a category that asks which goes by that.
      const monthKey = fields.find((f) => f.type === 'MONTH' && f.active)?.key;
      const month = String((monthKey && claim.details[monthKey]) || claim.expenseDate.toISOString().slice(0, 7));
      if (field && inWords(String(answer ?? '')).trim() === '') return `"${field.label}" is empty. Each can be claimed once a month`;
      // Written the same way but for spaces and punctuation, such as 98765-43210 and 9876543210.
      const plain = (text: Prisma.Sql) => Prisma.sql`regexp_replace(lower(${text}), '[[:space:][:punct:]]+', '', 'g')`;
      const [{ taken }] = await tx.$queryRaw<{ taken: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM "Expense" e
          WHERE e."tenantId" = ${claim.tenantId}::uuid AND e."categoryId" = ${rule.categoryId}::uuid
            AND e."status"::text = ANY(${FILED}::text[]) AND e."id" IS DISTINCT FROM ${claim.id ?? null}::uuid
            AND (${rule.subcategoryId}::uuid IS NULL OR e."subcategoryId" = ${rule.subcategoryId}::uuid)
            AND coalesce(${monthKey ? Prisma.sql`e."details" ->> ${monthKey}` : Prisma.sql`NULL`}, to_char(e."expenseDate", 'YYYY-MM')) = ${month}
            -- The same connection claimed by two people is found too.
            AND ${field ? Prisma.sql`${plain(Prisma.sql`e."details" ->> ${field.key}`)} = ${plain(Prisma.sql`${String(answer)}::text`)}` : Prisma.sql`e."userId" = ${claim.userId}::uuid`}
        ) AS "taken"`;
      if (!taken) return null;
      return field ? `${field.label} ${String(answer)} already has a claim for ${monthText(month)}. The limit is one a month` : `There is already a claim for ${monthText(month)}. The limit is one a month`;
    }

    case PolicyKind.PROJECT_REQUIRED:
      return claim.projectId ? null : 'A project is needed';

    case PolicyKind.APPROVED_MERCHANTS: {
      const merchant = inWords(claim.merchant);
      if (merchant.trim() === '') return null;
      return rule.merchants.some((m) => merchant.includes(inWords(m))) ? null : `${claim.merchant} is not on the approved list`;
    }

    case PolicyKind.WEEKEND:
      return [0, 6].includes(claim.expenseDate.getUTCDay()) ? `The expense is dated on a ${weekday.format(claim.expenseDate)}` : null;

    case PolicyKind.TOO_OLD: {
      const age = Math.round((fromDateString(today).getTime() - claim.expenseDate.getTime()) / DAY_MS);
      return age > rule.days! ? `The expense is ${age} days old. The limit is ${rule.days} days` : null;
    }
  }
}

/** The other filed claims that a rule counts together with this one. */
const sameKind = (claim: ClaimForPolicy, rule: PolicyRule): Prisma.ExpenseWhereInput => ({
  tenantId: claim.tenantId,
  status: { in: FILED },
  ...(claim.id && { id: { not: claim.id } }),
  ...(rule.categoryId && { categoryId: rule.categoryId }),
  ...(rule.subcategoryId && { subcategoryId: rule.subcategoryId }),
});
