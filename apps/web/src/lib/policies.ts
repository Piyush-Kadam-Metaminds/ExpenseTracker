import { money } from './format';
import type { Category, CategoryField, PolicyRule } from './types';

/** The sub-categories a rule is for; none means all. */
export const subcategoriesOf = (r: PolicyRule) => (r.subcategoryId ? [r.subcategoryId, ...r.otherSubcategoryIds] : []);

const few = (names: string[]) => `${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}`;

export const subcategoryNames = (r: PolicyRule, categories: Category[]) =>
  few(categories.find((c) => c.id === r.categoryId)?.subcategories.filter((s) => subcategoriesOf(r).includes(s.id)).map((s) => s.name) ?? []);
/** Marks choices that were taken away while the rule was off. */
const marked = (answers: string[], field: CategoryField | undefined) => few(answers.map((a) => (field?.options && !field.options.includes(a) ? `${a} (no longer a choice)` : a)));

/** The answers the rule depends on, if it does. */
export function when(r: PolicyRule, categories: Category[]): string | null {
  if (!r.whenKey) return null;
  const field = categories.find((c) => c.id === r.categoryId)?.fields.find((f) => f.key === r.whenKey);
  return `Only when “${field?.label ?? 'a removed field'}” is ${r.whenNot ? 'not ' : ''}${marked(r.whenAnswers, field)}${field?.active ? '' : ' (no longer asked, so this rule does nothing)'}`;
}

/** The rule as one line. */
export function sentence(r: PolicyRule, categories: Category[], currency: string): string {
  const limit = money(r.limit ?? 0, currency);
  const field = categories.find((c) => c.id === r.categoryId)?.fields.find((f) => f.key === r.fieldKey);
  const rests = r.fieldKey && !field?.active ? ' (no longer asked, so this rule does nothing)' : '';
  const label = `“${field?.label ?? 'a removed field'}”${rests}`;
  switch (r.kind) {
    case 'CLAIM_LIMIT': return `At most ${limit} for one claim`;
    case 'MONTH_LIMIT': return `At most ${limit} a month for each person`;
    case 'DAY_LIMIT': return `At most ${limit} a day for each person${r.fieldKey ? `, with each bill divided by ${label}` : ''}`;
    case 'YEAR_LIMIT': return r.fieldKey ? `At most ${limit} a fiscal year for the same ${label}` : `At most ${limit} a fiscal year for each person`;
    case 'ALLOWED_ANSWERS': return `${label} must be one of: ${marked(r.answers, field)}`;
    case 'UNIT_LIMIT': return `At most ${limit} when the amount is divided by ${label}`;
    case 'ONCE_A_MONTH': return r.fieldKey ? `One claim a month for the same ${label}` : 'One claim a month for each person';
    case 'MONTH_JUMP': return `${r.percent ? `At most ${r.percent}% more` : 'Not more'} than the month before, for ${r.fieldKey ? `the same ${label}` : 'each person'}`;
    case 'TIME_OF_DAY': return `${label} must be between ${r.fromTime} and ${r.toTime}`;
    case 'PROJECT_REQUIRED': return 'A project is needed';
    case 'APPROVED_MERCHANTS': return `Only these merchants: ${few(r.merchants)}`;
    case 'WEEKEND': return 'Not on a Saturday or Sunday';
    case 'TOO_OLD': return `At most ${r.days} ${r.days === 1 ? 'day' : 'days'} old when submitted`;
  }
}
