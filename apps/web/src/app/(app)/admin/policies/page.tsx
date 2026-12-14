'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { money, POLICY_EFFECT_LABEL, POLICY_KIND_LABEL } from '@/lib/format';
import { gradesOf } from '@/lib/people';
import type { Category, Person, PolicyEffect, PolicyKind, PolicyRule } from '@/lib/types';

const LIMITS: PolicyKind[] = ['CLAIM_LIMIT', 'MONTH_LIMIT', 'UNIT_LIMIT'];
/** These ask about one of the category's own fields, or compare claims within it. */
const NEEDS_CATEGORY: PolicyKind[] = ['UNIT_LIMIT', 'ONCE_A_MONTH'];

interface Draft {
  id?: string;
  updatedAt?: string;
  kind: PolicyKind;
  effect: PolicyEffect;
  active: boolean;
  categoryId: string;
  subcategoryId: string;
  grade: string;
  limit: string;
  days: string;
  fieldKey: string;
  merchants: string;
  advice: string;
}

const EMPTY: Draft = { kind: 'CLAIM_LIMIT', effect: 'WARN', active: true, categoryId: '', subcategoryId: '', grade: '', limit: '', days: '', fieldKey: '', merchants: '', advice: '' };

const toDraft = (r: PolicyRule): Draft => ({
  id: r.id,
  updatedAt: r.updatedAt,
  kind: r.kind,
  effect: r.effect,
  active: r.active,
  categoryId: r.categoryId ?? '',
  subcategoryId: r.subcategoryId ?? '',
  grade: r.grade ?? '',
  limit: r.limit ?? '',
  days: r.days === null ? '' : String(r.days),
  fieldKey: r.fieldKey ?? '',
  merchants: r.merchants.join('\n'),
  advice: r.advice ?? '',
});

const linesOf = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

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
      subcategoryId: draft.subcategoryId || null,
      grade: draft.grade.trim() || null,
      limit: LIMITS.includes(kind) && draft.limit !== '' ? Number(draft.limit) : null,
      days: kind === 'TOO_OLD' && draft.days !== '' ? Number(draft.days) : null,
      fieldKey: NEEDS_CATEGORY.includes(kind) ? draft.fieldKey || null : null,
      merchants: kind === 'APPROVED_MERCHANTS' ? linesOf(draft.merchants) : null,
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
                      {[r.subcategory && `Only ${r.subcategory.name}`, r.grade && `Only grade ${r.grade}${grades.includes(r.grade) ? '' : ', which nobody has'}`, POLICY_EFFECT_LABEL[r.effect]].filter(Boolean).join(' · ')}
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

/** The rule as one line. */
function sentence(r: PolicyRule, categories: Category[], currency: string): string {
  const limit = money(r.limit ?? 0, currency);
  const field = categories.find((c) => c.id === r.categoryId)?.fields.find((f) => f.key === r.fieldKey);
  const rests = r.fieldKey && !field?.active ? ' (no longer asked, so this rule does nothing)' : '';
  const label = `“${field?.label ?? 'a removed field'}”${rests}`;
  switch (r.kind) {
    case 'CLAIM_LIMIT': return `At most ${limit} for one claim`;
    case 'MONTH_LIMIT': return `At most ${limit} a month for each person`;
    case 'UNIT_LIMIT': return `At most ${limit} when the amount is divided by ${label}`;
    case 'ONCE_A_MONTH': return r.fieldKey ? `One claim a month for the same ${label}` : 'One claim a month for each person';
    case 'PROJECT_REQUIRED': return 'A project is needed';
    case 'APPROVED_MERCHANTS': return `Only these merchants: ${r.merchants.slice(0, 8).join(', ')}${r.merchants.length > 8 ? ` and ${r.merchants.length - 8} more` : ''}`;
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
  const fields = category?.fields.filter((f) => f.type === (kind === 'UNIT_LIMIT' ? 'NUMBER' : 'TEXT') && (f.active || f.key === draft.fieldKey)) ?? [];
  return (
    <Card className="p-6">
      <form method="post" onSubmit={onSave} className="space-y-5">
        <h2 ref={title} tabIndex={-1} className="text-base font-semibold text-slate-900 outline-none">{draft.id ? 'Edit rule' : 'New rule'}</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Rule">
            <Select value={kind} onChange={(e) => set({ kind: e.target.value as PolicyKind, fieldKey: '' })}>
              {Object.entries(POLICY_KIND_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Category">
            <Select value={draft.categoryId} required={NEEDS_CATEGORY.includes(kind)} onChange={(e) => set({ categoryId: e.target.value, subcategoryId: '', fieldKey: '' })}>
              <option value="">{NEEDS_CATEGORY.includes(kind) ? 'Choose a category' : 'All categories'}</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (not in use)'}</option>)}
            </Select>
          </Field>
          {category && category.subcategories.length > 0 && (
            <Field label="Sub-category">
              <Select value={draft.subcategoryId} onChange={(e) => set({ subcategoryId: e.target.value })}>
                <option value="">All of them</option>
                {category.subcategories.filter((s) => s.active || s.id === draft.subcategoryId).map((s) => <option key={s.id} value={s.id}>{s.name}{s.active ? '' : ' (not in use)'}</option>)}
              </Select>
            </Field>
          )}
          {LIMITS.includes(kind) && (
            <Field label={`Limit (${currency})`}>
              <Input type="number" required min="0" max="999999999" step="0.01" inputMode="decimal" value={draft.limit} onChange={(e) => set({ limit: e.target.value })} />
            </Field>
          )}
          {kind === 'TOO_OLD' && (
            <Field label="Days"><Input type="number" required min="1" max="3650" value={draft.days} onChange={(e) => set({ days: e.target.value })} /></Field>
          )}
          {NEEDS_CATEGORY.includes(kind) && category && (
            <Field label={kind === 'UNIT_LIMIT' ? 'Divide the amount by' : 'The same'} hint={kind === 'UNIT_LIMIT' && fields.length === 0 ? 'This category asks for no number yet. Add a field, such as the number of people, on its page under Organization.' : undefined}>
              <Select value={draft.fieldKey} required={kind === 'UNIT_LIMIT'} onChange={(e) => set({ fieldKey: e.target.value })}>
                <option value="">{kind === 'UNIT_LIMIT' ? 'Choose a field' : 'Person'}</option>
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
