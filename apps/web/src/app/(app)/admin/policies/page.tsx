'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { money, POLICY_EFFECT_LABEL, POLICY_KIND_LABEL } from '@/lib/format';
import { gradesOf } from '@/lib/people';
import type { Category, CategoryField, FieldType, Person, PolicyEffect, PolicyKind, PolicyRule } from '@/lib/types';

const LIMITS: PolicyKind[] = ['CLAIM_LIMIT', 'DAY_LIMIT', 'MONTH_LIMIT', 'YEAR_LIMIT', 'UNIT_LIMIT'];
/** These ask about one of the category's own fields, or compare claims within it. */
const NEEDS_CATEGORY: PolicyKind[] = ['UNIT_LIMIT', 'ONCE_A_MONTH', 'MONTH_JUMP', 'ALLOWED_ANSWERS', 'TIME_OF_DAY'];
/** These add up or compare claims, so they cannot depend on an answer. */
const COMPARES: PolicyKind[] = ['DAY_LIMIT', 'MONTH_LIMIT', 'YEAR_LIMIT', 'ONCE_A_MONTH', 'MONTH_JUMP'];
/** The kinds that use a field, which types it can have, and how the form asks for it. Without `none` it is needed. */
const FIELD: Partial<Record<PolicyKind, { types: FieldType[]; label: string; none?: string; missing: string }>> = {
  DAY_LIMIT: { types: ['NUMBER'], label: 'Share each bill among', none: 'Nobody: count it in full', missing: '' },
  YEAR_LIMIT: { types: ['TEXT'], label: 'The same', none: 'Person', missing: '' },
  UNIT_LIMIT: { types: ['NUMBER'], label: 'Divide the amount by', missing: 'This category asks for no number yet. Add a field, such as the number of people, on its page under Organization.' },
  ONCE_A_MONTH: { types: ['TEXT'], label: 'The same', none: 'Person', missing: '' },
  MONTH_JUMP: { types: ['TEXT'], label: 'The same', none: 'Person', missing: '' },
  TIME_OF_DAY: { types: ['TIME'], label: 'Field', missing: 'This category asks for no time yet. Add a field, such as the time of a cab, on its page under Organization.' },
  ALLOWED_ANSWERS: { types: ['TEXT', 'CHOICE'], label: 'Field', missing: 'This category asks for no text or choice yet. Add a field, such as the travel class, on its page under Organization.' },
};

interface Draft {
  id?: string;
  updatedAt?: string;
  kind: PolicyKind;
  effect: PolicyEffect;
  active: boolean;
  categoryId: string;
  /** None means all. */
  subcategoryIds: string[];
  grade: string;
  limit: string;
  days: string;
  percent: string;
  fromTime: string;
  toTime: string;
  fieldKey: string;
  merchants: string;
  answers: string;
  whenKey: string;
  whenAnswers: string;
  whenNot: boolean;
  advice: string;
}

const EMPTY: Draft = { kind: 'CLAIM_LIMIT', effect: 'WARN', active: true, categoryId: '', subcategoryIds: [], grade: '', limit: '', days: '', percent: '', fromTime: '', toTime: '', fieldKey: '', merchants: '', answers: '', whenKey: '', whenAnswers: '', whenNot: false, advice: '' };

const subcategoriesOf = (r: PolicyRule) => (r.subcategoryId ? [r.subcategoryId, ...r.otherSubcategoryIds] : []);

const toDraft = (r: PolicyRule): Draft => ({
  id: r.id,
  updatedAt: r.updatedAt,
  kind: r.kind,
  effect: r.effect,
  active: r.active,
  categoryId: r.categoryId ?? '',
  subcategoryIds: subcategoriesOf(r),
  grade: r.grade ?? '',
  limit: r.limit ?? '',
  days: r.days === null ? '' : String(r.days),
  percent: r.percent === null ? '' : String(r.percent),
  fromTime: r.fromTime ?? '',
  toTime: r.toTime ?? '',
  fieldKey: r.fieldKey ?? '',
  merchants: r.merchants.join('\n'),
  answers: r.answers.join('\n'),
  whenKey: r.whenKey ?? '',
  whenAnswers: r.whenAnswers.join('\n'),
  whenNot: r.whenNot,
  advice: r.advice ?? '',
});

const linesOf = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

/** What an admin should know about the chosen field. */
function fieldHint(kind: PolicyKind, draft: Draft): string | undefined {
  if (kind === 'TIME_OF_DAY' && draft.subcategoryIds.length === 0) return 'Tick the sub-categories below that this is for, such as Cab, or every claim in this category needs a time.';
  if (!draft.fieldKey) return undefined;
  if (kind === 'YEAR_LIMIT') return 'Capitals, spaces and signs do not matter, but “Acme” and “Acme Corp” each get a limit of their own.';
  if (kind === 'MONTH_JUMP') return 'Capitals, spaces and signs do not matter, but “1234” and “AWS 1234” are two, and the first bill of each is compared with nothing.';
  return undefined;
}

export default function SpendingRulesPage() {
  const { me, has } = useSession();
  const canEdit = has('ADMIN');
  const [rules, setRules] = useState<PolicyRule[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [grades, setGrades] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    const [r, c, p] = await Promise.all([api<PolicyRule[]>('/policy-rules'), api<Category[]>('/categories?includeInactive=true'), api<Person[]>('/users')]);
    setRules(r);
    setCategories(c);
    setGrades(gradesOf(p));
  }, []);

  useEffect(() => {
    load().catch((e: unknown) => setError(errorMessage(e)));
  }, [load]);

  async function run(change: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await change();
      setDraft(null);
      await load();
      // What was pressed is gone, so the keyboard continues from the list.
      heading.current?.focus();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const { id, updatedAt, kind, effect, active } = draft;
    const body = {
      updatedAt, kind, effect, active,
      categoryId: draft.categoryId || null,
      subcategoryId: draft.subcategoryIds[0] ?? null,
      otherSubcategoryIds: draft.subcategoryIds.slice(1),
      grade: draft.grade.trim() || null,
      limit: LIMITS.includes(kind) && draft.limit !== '' ? Number(draft.limit) : null,
      days: kind === 'TOO_OLD' && draft.days !== '' ? Number(draft.days) : null,
      percent: kind === 'MONTH_JUMP' && draft.percent !== '' ? Number(draft.percent) : null,
      fromTime: kind === 'TIME_OF_DAY' ? draft.fromTime || null : null,
      toTime: kind === 'TIME_OF_DAY' ? draft.toTime || null : null,
      fieldKey: FIELD[kind] ? draft.fieldKey || null : null,
      merchants: kind === 'APPROVED_MERCHANTS' ? linesOf(draft.merchants) : null,
      answers: kind === 'ALLOWED_ANSWERS' ? linesOf(draft.answers) : null,
      // Always sent, so that the API can tell a page that does not know them.
      whenKey: COMPARES.includes(kind) ? null : draft.whenKey || null,
      whenAnswers: linesOf(draft.whenAnswers),
      whenNot: draft.whenNot,
      advice: draft.advice.trim() || null,
    };
    void run(() => api(id ? `/policy-rules/${id}` : '/policy-rules', { method: id ? 'PUT' : 'POST', body }));
  }

  function remove(r: PolicyRule) {
    if (!window.confirm('Delete this rule? Claims already submitted keep what was found then.')) return;
    void run(() => api(`/policy-rules/${r.id}`, { method: 'DELETE' }));
  }

  if (!rules) return error ? <ErrorBanner message={error} /> : <Spinner />;

  const groups = [...new Set(rules.map((r) => r.category?.name ?? ''))].sort().map((name) => ({ name, rules: rules.filter((r) => (r.category?.name ?? '') === name) }));
  return (
    <>
      <PageHeader
        title="Spending rules"
        description="What people are told while they fill in a claim, and what happens when a claim breaks a rule. Claims already submitted keep what was found then."
        action={canEdit && !draft ? <Button onClick={() => { setError(null); setDraft(EMPTY); }}>New rule</Button> : undefined}
      />
      <div className="space-y-6">
        <ErrorBanner message={error} />
        {draft && <RuleEditor key={draft.id ?? 'new'} draft={draft} setDraft={setDraft} categories={categories} busy={busy} onSave={save} onCancel={() => { setDraft(null); heading.current?.focus(); }} currency={me.tenant.baseCurrency} grades={grades} />}
        <h2 ref={heading} tabIndex={-1} className="sr-only">All rules</h2>
        {rules.length === 0 && <Card><EmptyState title="No rules yet">Only the receipt limit and the required fields of each category are checked.</EmptyState></Card>}
        {groups.map((g) => (
          <Card key={g.name}>
            <h3 className="border-b border-slate-100 px-5 py-3 text-sm font-semibold text-slate-900">{g.name || 'All categories'}</h3>
            <ul className="divide-y divide-slate-100">
              {g.rules.map((r) => (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
                  <div className="min-w-0">
                    <p className={`break-words text-sm ${r.active ? 'text-slate-900' : 'text-slate-500'}`}>
                      {sentence(r, categories, me.tenant.baseCurrency)}
                      {!r.active && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">off</span>}
                    </p>
                    <p className="mt-1 text-sm text-slate-600">
                      {[r.subcategoryId && `Only ${subcategoryNames(r, categories)}`, when(r, categories), r.grade && `Only grade ${r.grade}${grades.includes(r.grade) ? '' : ', which nobody has'}`, POLICY_EFFECT_LABEL[r.effect]].filter(Boolean).join(' · ')}
                    </p>
                    {r.advice && <p className="mt-1 break-words text-sm text-slate-500">“{r.advice}”</p>}
                  </div>
                  {canEdit && (
                    <div className="flex gap-3 text-sm">
                      <button type="button" className="text-brand-700 hover:underline disabled:text-slate-400 disabled:no-underline" disabled={busy || !!draft} aria-label={`Edit: ${sentence(r, categories, me.tenant.baseCurrency)}`} onClick={() => { setError(null); setDraft(toDraft(r)); }}>Edit</button>
                      <button type="button" className="text-red-600 hover:underline disabled:text-slate-400 disabled:no-underline" disabled={busy || !!draft} aria-label={`Delete: ${sentence(r, categories, me.tenant.baseCurrency)}`} onClick={() => remove(r)}>Delete</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}

const few = (names: string[]) => `${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}`;

const subcategoryNames = (r: PolicyRule, categories: Category[]) =>
  few(categories.find((c) => c.id === r.categoryId)?.subcategories.filter((s) => subcategoriesOf(r).includes(s.id)).map((s) => s.name) ?? []);
/** Marks choices that were taken away while the rule was off. */
const marked = (answers: string[], field: CategoryField | undefined) => few(answers.map((a) => (field?.options && !field.options.includes(a) ? `${a} (no longer a choice)` : a)));

/** The answers the rule depends on, if it does. */
function when(r: PolicyRule, categories: Category[]): string | null {
  if (!r.whenKey) return null;
  const field = categories.find((c) => c.id === r.categoryId)?.fields.find((f) => f.key === r.whenKey);
  return `Only when “${field?.label ?? 'a removed field'}” is ${r.whenNot ? 'not ' : ''}${marked(r.whenAnswers, field)}${field?.active ? '' : ' (no longer asked, so this rule does nothing)'}`;
}

/** The rule as one line. */
function sentence(r: PolicyRule, categories: Category[], currency: string): string {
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

function RuleEditor({ draft, setDraft, categories, busy, onSave, onCancel, currency, grades }: { draft: Draft; setDraft: (d: Draft) => void; categories: Category[]; busy: boolean; onSave: (e: FormEvent) => void; onCancel: () => void; currency: string; grades: string[] }) {
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const title = useRef<HTMLHeadingElement>(null);
  // The editor opens above the list, out of sight of a button further down.
  useEffect(() => title.current?.focus(), []);
  const category = categories.find((c) => c.id === draft.categoryId);
  const { kind } = draft;
  const grade = draft.grade.trim();
  const uses = FIELD[kind];
  const subcategories = category?.subcategories.filter((s) => s.active || draft.subcategoryIds.includes(s.id)) ?? [];
  const fields = category?.fields.filter((f) => uses?.types.includes(f.type) && (f.active || f.key === draft.fieldKey)) ?? [];
  const field = fields.find((f) => f.key === draft.fieldKey);
  const conditions = COMPARES.includes(kind) ? [] : (category?.fields.filter((f) => (f.type === 'TEXT' || f.type === 'CHOICE') && (f.active || f.key === draft.whenKey)) ?? []);
  const condition = conditions.find((f) => f.key === draft.whenKey);
  return (
    <Card className="p-6">
      <form method="post" onSubmit={onSave} className="space-y-5">
        <h2 ref={title} tabIndex={-1} className="text-base font-semibold text-slate-900 outline-none">{draft.id ? 'Edit rule' : 'New rule'}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Rule">
            <Select value={kind} onChange={(e) => set({ kind: e.target.value as PolicyKind, fieldKey: '', answers: '' })}>
              {Object.entries(POLICY_KIND_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Category">
            <Select value={draft.categoryId} required={NEEDS_CATEGORY.includes(kind)} onChange={(e) => set({ categoryId: e.target.value, subcategoryIds: [], fieldKey: '', answers: '', whenKey: '', whenAnswers: '' })}>
              <option value="">{NEEDS_CATEGORY.includes(kind) ? 'Choose a category' : 'All categories'}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (not in use)'}</option>)}
            </Select>
          </Field>
          {LIMITS.includes(kind) && (
            <Field label={`Limit (${currency})`}>
              <Input type="number" required min="0" max="999999999" step="0.01" inputMode="decimal" value={draft.limit} onChange={(e) => set({ limit: e.target.value })} />
            </Field>
          )}
          {kind === 'TOO_OLD' && (
            <Field label="Days"><Input type="number" required min="1" max="3650" value={draft.days} onChange={(e) => set({ days: e.target.value })} /></Field>
          )}
          {kind === 'MONTH_JUMP' && (
            <Field label="At most this much more (%)" hint="Goes by the billing month if the category asks for one, or else by the date. The first bill has nothing to be compared with.">
              <Input type="number" required min="0" max="1000" step="1" inputMode="numeric" value={draft.percent} onChange={(e) => set({ percent: e.target.value })} />
            </Field>
          )}
          {kind === 'TIME_OF_DAY' && (
            <>
              <Field label="Allowed from" hint="For the night, choose a later time than in “Allowed until”. Both times are allowed too."><Input type="time" required value={draft.fromTime} onChange={(e) => set({ fromTime: e.target.value })} /></Field>
              <Field label="Allowed until"><Input type="time" required value={draft.toTime} onChange={(e) => set({ toTime: e.target.value })} /></Field>
            </>
          )}
          {uses && category && (
            <Field label={uses.label} hint={fields.length === 0 && uses.missing ? uses.missing : fieldHint(kind, draft)}>
              <Select value={draft.fieldKey} required={!uses.none} onChange={(e) => set({ fieldKey: e.target.value, answers: '' })}>
                <option value="">{uses.none ?? 'Choose a field'}</option>
                {fields.map((f) => <option key={f.key} value={f.key}>{f.label}{f.active ? '' : ' (no longer asked)'}</option>)}
              </Select>
            </Field>
          )}
          <Field label="Only for grade" hint={grade && !grades.includes(grade) ? 'Nobody has this grade, written like this. Set grades on the People page.' : 'Empty means everyone. Rules for everyone still apply to this grade, so a higher limit for it needs the general one to go.'}>
            <Input maxLength={40} list="grades" value={draft.grade} onChange={(e) => set({ grade: e.target.value })} />
          </Field>
          <datalist id="grades">{grades.map((g) => <option key={g} value={g} />)}</datalist>
          <Field label="When a claim breaks it">
            <Select value={draft.effect} onChange={(e) => set({ effect: e.target.value as PolicyEffect })}>
              {Object.entries(POLICY_EFFECT_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </Select>
          </Field>
        </div>
        {subcategories.length > 0 && (
          <Ticks
            legend="Only for these sub-categories"
            hint="None means all of them. A limit for a day, month or year counts the ticked ones together."
            options={subcategories.map((s) => ({ value: s.id, label: `${s.name}${s.active ? '' : ' (not in use)'}` }))}
            chosen={draft.subcategoryIds}
            onChange={(subcategoryIds) => set({ subcategoryIds })}
          />
        )}
        {kind === 'ALLOWED_ANSWERS' && field && <Answers label="Allowed answers" field={field} value={draft.answers} onChange={(answers) => set({ answers })} />}
        {conditions.length > 0 && (
          <fieldset className="space-y-4 rounded-md p-4 ring-1 ring-slate-200">
            <legend className="px-1 text-sm font-medium text-slate-700">Depends on an answer (optional)</legend>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Only when">
                <Select value={draft.whenKey} onChange={(e) => set({ whenKey: e.target.value, whenAnswers: '' })}>
                  <option value="">It is for every claim</option>
                  {conditions.map((f) => <option key={f.key} value={f.key}>{f.label}{f.active ? '' : ' (no longer asked)'}</option>)}
                </Select>
              </Field>
              {condition && (
                <Field label="Is">
                  <Select value={draft.whenNot ? 'not' : ''} onChange={(e) => set({ whenNot: e.target.value === 'not' })}>
                    <option value="">One of these answers</option>
                    <option value="not">Anything but these answers</option>
                  </Select>
                </Field>
              )}
            </div>
            {condition && <Answers label="Answers" field={condition} value={draft.whenAnswers} onChange={(whenAnswers) => set({ whenAnswers })} />}
          </fieldset>
        )}
        {kind === 'APPROVED_MERCHANTS' && (
          <Field label="Approved merchants" hint="One on each line. “Slack” also allows “Slack Technologies, Inc.”.">
            <Textarea required rows={6} value={draft.merchants} onChange={(e) => set({ merchants: e.target.value })} />
          </Field>
        )}
        <Field label="Advice (optional)" hint="Shown after the warning, such as whom to ask."><Input maxLength={200} value={draft.advice} onChange={(e) => set({ advice: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
          Rule is on
        </label>
        <div className="flex gap-3">
          <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save rule'}</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

/** The choices of a field to tick, or lines to type for a text field. `value` has one answer on each line. */
function Answers({ label, field, value, onChange }: { label: string; field: CategoryField; value: string; onChange: (value: string) => void }) {
  const chosen = linesOf(value);
  if (field.type !== 'CHOICE') {
    return (
      <Field label={label} hint="One on each line. “Delhi” also covers “New Delhi”. Add other spellings, such as Bangalore and Bengaluru.">
        <Textarea required rows={4} value={value} onChange={(e) => onChange(e.target.value)} />
      </Field>
    );
  }
  const options = [...(field.options ?? []), ...chosen.filter((c) => !field.options?.includes(c))];
  return (
    <Ticks
      legend={label}
      options={options.map((o) => ({ value: o, label: `${o}${field.options?.includes(o) ? '' : ' (no longer a choice)'}` }))}
      chosen={chosen}
      onChange={(answers) => onChange(answers.join('\n'))}
    />
  );
}

function Ticks({ legend, hint, options, chosen, onChange }: { legend: string; hint?: string; options: { value: string; label: string }[]; chosen: string[]; onChange: (chosen: string[]) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-700">{legend}</legend>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
        {options.map((o) => (
          <label key={o.value} className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={chosen.includes(o.value)}
              onChange={(e) => onChange(options.map((other) => other.value).filter((v) => (v === o.value ? e.target.checked : chosen.includes(v))))}
              className="h-4 w-4 rounded border-slate-300 text-brand-600"
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
