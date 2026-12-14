'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BudgetLegend, BudgetMeter } from '@/components/budget-meter';
import { LoadMore } from '@/components/load-more';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, PageHeader, Select, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { BUDGET_CONTROL_LABEL, BUDGET_PERIOD_LABEL, money, todayIn } from '@/lib/format';
import type { Budget, BudgetControl, BudgetPeriod, Category, Department, Project, Ref } from '@/lib/types';

const PAGE = 50;

interface Draft {
  id?: string;
  name?: string;
  departmentId: string;
  projectId: string;
  categoryId: string;
  period: BudgetPeriod;
  date: string;
  allocated: string;
  control: BudgetControl;
  thresholds: string;
  ownerId: string;
  /** The saved owner, shown even if they have since left. */
  owner?: Ref | null;
}

interface Refs {
  departments: Department[];
  projects: Project[];
  categories: Category[];
  people: Ref[];
}

export default function BudgetsPage() {
  const { me, has } = useSession();
  const canEdit = has('FINANCE', 'ADMIN');
  const [past, setPast] = useState(false);
  const [items, setItems] = useState<Budget[] | null>(null);
  const [total, setTotal] = useState(0);
  const [version, setVersion] = useState(0);
  const [refs, setRefs] = useState<Refs>({ departments: [], projects: [], categories: [], people: [] });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // What the screen shows now; answers for anything else are ignored.
  const shown = `${version}:${past}`;
  const live = useRef(shown);
  live.current = shown;

  const page = useCallback((offset: number) => api<{ items: Budget[]; total: number }>(`/budgets?past=${past}&limit=${PAGE}&offset=${offset}`), [past]);

  useEffect(() => {
    let current = true;
    setItems(null);
    setLoadError(null);
    setLoadingMore(false);
    page(0)
      .then((r) => {
        if (!current) return;
        setItems(r.items);
        setTotal(r.total);
      })
      .catch((e: unknown) => current && setLoadError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [page, version]);

  useEffect(() => {
    if (!canEdit) return;
    Promise.all([
      api<Department[]>('/departments'),
      api<Project[]>('/projects'),
      api<Category[]>('/categories?includeInactive=true'),
      api<Ref[]>('/delegations/candidates'),
    ])
      .then(([departments, projects, categories, people]) =>
        // The list of colleagues leaves out the reader, who can own a budget too.
        setRefs({ departments, projects, categories, people: [{ id: me.id, name: me.name }, ...people.filter((p) => p.id !== me.id)] }),
      )
      .catch((e: unknown) => setError(errorMessage(e)));
  }, [canEdit, me.id, me.name]);

  async function loadMore() {
    if (!items) return;
    const asked = shown;
    setLoadingMore(true);
    setLoadError(null);
    try {
      const r = await page(items.length);
      if (live.current !== asked) return;
      const seen = new Set(items.map((b) => b.id));
      setItems([...items, ...r.items.filter((b) => !seen.has(b.id))]);
      setTotal(r.total);
    } catch (e) {
      if (live.current === asked) setLoadError(errorMessage(e));
    } finally {
      if (live.current === asked) setLoadingMore(false);
    }
  }

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      setDraft(null);
      setVersion((v) => v + 1);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const editable = {
      allocated: Number(draft.allocated),
      control: draft.control,
      thresholds: draft.thresholds.split(',').map((t) => t.trim()).filter(Boolean).map(Number),
      ownerId: draft.ownerId || null,
    };
    const scope = {
      departmentId: draft.departmentId || null,
      projectId: draft.projectId || null,
      categoryId: draft.categoryId || null,
      period: draft.period,
      date: draft.date,
    };
    void run(() => (draft.id ? api(`/budgets/${draft.id}`, { method: 'PATCH', body: editable }) : api('/budgets', { body: { ...scope, ...editable } })));
  }

  const startNew = () =>
    setDraft({
      departmentId: '',
      projectId: '',
      categoryId: '',
      period: 'MONTH',
      date: todayIn(me.tenant.timezone),
      allocated: '',
      control: 'WARN',
      thresholds: '75, 90, 100',
      ownerId: '',
    });
  const startEdit = (b: Budget) =>
    setDraft({
      id: b.id,
      name: b.name,
      departmentId: '',
      projectId: '',
      categoryId: '',
      period: b.period,
      date: b.startDate,
      allocated: b.allocated,
      control: b.control,
      thresholds: b.thresholds.join(', '),
      ownerId: b.owner?.id ?? '',
      owner: b.owner,
    });

  return (
    <>
      <PageHeader
        title="Budgets"
        description="What is set aside, approved and paid. A claim counts towards every budget it matches, by its expense date."
        action={canEdit && !draft ? <Button onClick={startNew}>New budget</Button> : undefined}
      />
      <div className="space-y-6">
        <ErrorBanner message={error} />
        {draft && <BudgetEditor key={draft.id ?? 'new'} draft={draft} setDraft={setDraft} refs={refs} busy={busy} onSave={save} />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-2" role="group" aria-label="Filter by period">
            {[false, true].map((p) => (
              <button
                key={String(p)}
                aria-pressed={past === p}
                onClick={() => setPast(p)}
                className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ${
                  past === p ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'
                }`}
              >
                {p ? 'Ended' : 'Current and upcoming'}
              </button>
            ))}
          </div>
          <BudgetLegend />
        </div>
        <ErrorBanner message={loadError} />
        <Card>
          {!items ? !loadError && <Spinner /> : items.length === 0 ? (
            <EmptyState title={past ? 'No ended budgets' : 'No budgets yet'}>
              {canEdit ? 'Set one for a department, project, category or the whole company.' : 'Finance sets budgets. The ones you answer for appear here.'}
            </EmptyState>
          ) : (
            <>
              <ul className="divide-y divide-slate-100">
                {items.map((b) => (
                  <BudgetRow
                    key={b.id}
                    budget={b}
                    currency={me.tenant.baseCurrency}
                    busy={busy}
                    onEdit={canEdit ? () => startEdit(b) : undefined}
                    onDelete={
                      canEdit
                        ? () => {
                            if (window.confirm(`Delete the budget "${b.name}"? Claims are not affected. This cannot be undone.`)) {
                              void run(() => api(`/budgets/${b.id}`, { method: 'DELETE' }));
                            }
                          }
                        : undefined
                    }
                  />
                ))}
              </ul>
              <LoadMore shown={items.length} total={total} busy={loadingMore || busy} onClick={() => void loadMore()} />
            </>
          )}
        </Card>
      </div>
    </>
  );
}

function BudgetRow({ budget: b, currency, busy, onEdit, onDelete }: { budget: Budget; currency: string; busy: boolean; onEdit?: () => void; onDelete?: () => void }) {
  const allocated = Number(b.allocated);
  const remaining = Number(b.remaining);
  // In whole paise, so exactly 29% never shows as 28%.
  const paise = (amount: string) => Math.round(Number(amount) * 100);
  const percent = Math.floor(((paise(b.spent) + paise(b.committed)) * 100) / paise(b.allocated));
  const near = percent >= Math.min(...b.thresholds);
  const figures: [string, string][] = [
    ['Allocated', b.allocated],
    ['Paid', b.spent],
    ['Approved, not paid', b.committed],
    ['Remaining', b.remaining],
    ['Awaiting approval', b.awaiting],
  ];
  return (
    <li className="px-5 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div>
          <p className="text-sm font-semibold text-slate-900">{b.name}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            {BUDGET_CONTROL_LABEL[b.control]} · alerts at {b.thresholds.map((t) => `${t}%`).join(', ')}
            {b.owner && ` · owner ${b.owner.name}`}
          </p>
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${
              remaining < 0 ? 'bg-red-50 text-red-700 ring-red-300' : near ? 'bg-amber-50 text-amber-800 ring-amber-300' : 'bg-slate-50 text-slate-700 ring-slate-300'
            }`}
          >
            {remaining < 0 ? `Over by ${money(-remaining, currency)}` : `${percent}% used`}
          </span>
          {onEdit && (
            <button className="text-brand-700 hover:underline" disabled={busy} onClick={onEdit} aria-label={`Edit ${b.name}`}>
              Edit
            </button>
          )}
          {onDelete && (
            <button className="text-red-600 hover:underline" disabled={busy} onClick={onDelete} aria-label={`Delete ${b.name}`}>
              Delete
            </button>
          )}
        </div>
      </div>
      <div className="mt-3">
        <BudgetMeter allocated={allocated} spent={Number(b.spent)} committed={Number(b.committed)} currency={currency} />
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-5">
        {figures.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className="tabular-nums text-slate-900">{money(value, currency)}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

function BudgetEditor({ draft, setDraft, refs, busy, onSave }: { draft: Draft; setDraft: (d: Draft | null) => void; refs: Refs; busy: boolean; onSave: (e: FormEvent) => void }) {
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const formerOwner = draft.owner && !refs.people.some((p) => p.id === draft.owner!.id) ? draft.owner : null;
  return (
    <Card className="p-6">
      <form method="post" onSubmit={onSave} className="space-y-5">
        <h2 className="text-base font-semibold text-slate-900">{draft.id ? `Edit ${draft.name}` : 'New budget'}</h2>
        {!draft.id && (
          <fieldset>
            <legend className="text-sm font-medium text-slate-700">Covers claims that match all of these</legend>
            <div className="mt-2 grid gap-4 sm:grid-cols-3">
              <Field label="Department">
                <Select value={draft.departmentId} onChange={(e) => set({ departmentId: e.target.value })}>
                  <option value="">Any department</option>
                  {refs.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </Select>
              </Field>
              <Field label="Project">
                <Select value={draft.projectId} onChange={(e) => set({ projectId: e.target.value })}>
                  <option value="">Any project</option>
                  {refs.projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
                </Select>
              </Field>
              <Field label="Category">
                <Select value={draft.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
                  <option value="">Any category</option>
                  {refs.categories.map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (not in use)'}</option>)}
                </Select>
              </Field>
              <Field label="Period">
                <Select value={draft.period} onChange={(e) => set({ period: e.target.value as BudgetPeriod })}>
                  {Object.entries(BUDGET_PERIOD_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </Select>
              </Field>
              <Field label="Any day in that period" hint="The budget covers the whole month, quarter or year around it.">
                <Input type="date" value={draft.date} onChange={(e) => set({ date: e.target.value })} required />
              </Field>
            </div>
          </fieldset>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Amount">
            <Input type="number" min={0.01} step="0.01" value={draft.allocated} onChange={(e) => set({ allocated: e.target.value })} required />
          </Field>
          <Field label="When a claim would go over it">
            <Select value={draft.control} onChange={(e) => set({ control: e.target.value as BudgetControl })}>
              {Object.entries(BUDGET_CONTROL_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Alert at these percentages" hint="Up to five, separated by commas.">
            <Input value={draft.thresholds} onChange={(e) => set({ thresholds: e.target.value })} required pattern="\s*\d{1,3}\s*(,\s*\d{1,3}\s*){0,4}" />
          </Field>
          <Field label="Owner" hint="Gets the alerts along with finance.">
            <Select value={draft.ownerId} onChange={(e) => set({ ownerId: e.target.value })}>
              <option value="">Project manager or department head</option>
              {formerOwner && <option value={formerOwner.id}>{formerOwner.name}</option>}
              {refs.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
        </div>
        <div className="flex gap-3">
          <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save budget'}</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => setDraft(null)}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
