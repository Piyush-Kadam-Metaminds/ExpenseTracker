'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApprovalLimitCard } from '@/components/approval-limit';
import { EmailApprovalsCard } from '@/components/email-approvals';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, PageHeader, Select, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { money, STEP_KIND_LABEL } from '@/lib/format';
import type { ApprovalRule, ApprovalStepKind, Category, Department, Person, Project } from '@/lib/types';

const KINDS: ApprovalStepKind[] = ['REPORTING_MANAGER', 'PROJECT_MANAGER', 'DEPARTMENT_HEAD', 'FINANCE', 'SPECIFIC_USER'];
const MAX_STEPS = 6;

interface Draft {
  id?: string;
  name: string;
  priority: string;
  active: boolean;
  minAmount: string;
  categoryId: string;
  departmentId: string;
  projectId: string;
  grade: string;
  steps: { kind: ApprovalStepKind; userId: string }[];
  /** The rule's saved references, shown even if they have since been closed or deactivated. */
  saved?: Pick<ApprovalRule, 'category' | 'department' | 'project'> & { people: { id: string; name: string }[] };
}

const EMPTY: Draft = {
  name: '',
  priority: '10',
  active: true,
  minAmount: '',
  categoryId: '',
  departmentId: '',
  projectId: '',
  grade: '',
  steps: [{ kind: 'REPORTING_MANAGER', userId: '' }],
};

function toDraft(r: ApprovalRule): Draft {
  return {
    id: r.id,
    name: r.name,
    priority: String(r.priority),
    active: r.active,
    minAmount: r.minAmount ?? '',
    categoryId: r.categoryId ?? '',
    departmentId: r.departmentId ?? '',
    projectId: r.projectId ?? '',
    grade: r.grade ?? '',
    steps: r.steps.map((s) => ({ kind: s.kind, userId: s.user?.id ?? '' })),
    saved: {
      category: r.category,
      department: r.department,
      project: r.project,
      people: r.steps.flatMap((s) => (s.user ? [s.user] : [])),
    },
  };
}

export default function ApprovalRulesPage() {
  const { me, has } = useSession();
  const canEdit = has('ADMIN');
  const [rules, setRules] = useState<ApprovalRule[] | null>(null);
  const [refs, setRefs] = useState<{ categories: Category[]; departments: Department[]; projects: Project[]; people: Person[] }>({
    categories: [],
    departments: [],
    projects: [],
    people: [],
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [r, categories, departments, projects, people] = await Promise.all([
      api<ApprovalRule[]>('/approval-rules'),
      api<Category[]>('/categories'),
      api<Department[]>('/departments'),
      api<Project[]>('/projects?includeInactive=true'),
      api<Person[]>('/users'),
    ]);
    setRules(r);
    setRefs({ categories, departments, projects, people: people.filter((p) => p.status === 'ACTIVE') });
  }, []);

  useEffect(() => {
    load().catch((e: unknown) => setError(errorMessage(e)));
  }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const body = {
      name: draft.name,
      priority: Number(draft.priority),
      active: draft.active,
      minAmount: draft.minAmount === '' ? null : Number(draft.minAmount),
      categoryId: draft.categoryId || null,
      departmentId: draft.departmentId || null,
      projectId: draft.projectId || null,
      grade: draft.grade.trim() || null,
      steps: draft.steps.map((s) => ({ kind: s.kind, userId: s.kind === 'SPECIFIC_USER' ? s.userId || null : null })),
    };
    setBusy(true);
    setError(null);
    try {
      await api(draft.id ? `/approval-rules/${draft.id}` : '/approval-rules', { method: draft.id ? 'PATCH' : 'POST', body });
      setDraft(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(rule: ApprovalRule) {
    if (!window.confirm(`Delete the rule "${rule.name}"? Claims already submitted keep their approval path.`)) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/approval-rules/${rule.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const describe = (r: ApprovalRule) => {
    const parts = [
      r.minAmount !== null && `${money(r.minAmount, me.tenant.baseCurrency)} or more`,
      r.category?.name,
      r.department && `${r.department.name} department`,
      r.project && `project ${r.project.code}`,
      r.grade && `grade ${r.grade}`,
    ].filter(Boolean);
    return parts.length ? parts.join(' · ') : 'Every claim';
  };

  if (!rules) return error ? <ErrorBanner message={error} /> : <Spinner />;

  return (
    <>
      <PageHeader
        title="Approval rules"
        description="Who approves which claims, and in what order. The first active rule that matches a claim decides its path; claims no rule matches go to the reporting manager."
        action={canEdit && !draft ? <Button onClick={() => setDraft({ ...EMPTY, steps: [...EMPTY.steps] })}>New rule</Button> : undefined}
      />
      <div className="space-y-6">
        <ErrorBanner message={error} />
        {draft && <RuleEditor draft={draft} setDraft={setDraft} refs={refs} busy={busy} onSave={save} />}
        <Card>
          {rules.length === 0 ? (
            <EmptyState title="No rules yet">Every claim goes to the filer&apos;s reporting manager.</EmptyState>
          ) : (
            <ol className="divide-y divide-slate-100">
              {rules.map((r) => (
                <li key={r.id} className={`flex flex-wrap items-start justify-between gap-4 px-5 py-4 ${r.active ? '' : 'opacity-60'}`}>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">
                      <span className="mr-2 font-mono text-xs font-normal text-slate-500">#{r.priority}</span>
                      {r.name}
                      {!r.active && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-normal text-slate-600">off</span>}
                    </p>
                    <p className="mt-0.5 text-sm text-slate-600">When: {describe(r)}</p>
                    <p className="mt-1 text-sm text-slate-800">
                      {r.steps.map((s) => (s.kind === 'SPECIFIC_USER' ? (s.user?.name ?? 'Removed person') : STEP_KIND_LABEL[s.kind])).join(' → ')}
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex gap-3 text-sm">
                      <button className="text-brand-700 hover:underline" disabled={busy} onClick={() => setDraft(toDraft(r))}>
                        Edit
                      </button>
                      <button className="text-red-600 hover:underline" disabled={busy} onClick={() => void remove(r)}>
                        Delete
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </Card>
        <ApprovalLimitCard canEdit={canEdit} />
        <EmailApprovalsCard canEdit={canEdit} />
      </div>
    </>
  );
}

function RuleEditor({
  draft,
  setDraft,
  refs,
  busy,
  onSave,
}: {
  draft: Draft;
  setDraft: (d: Draft | null) => void;
  refs: { categories: Category[]; departments: Department[]; projects: Project[]; people: Person[] };
  busy: boolean;
  onSave: (e: FormEvent) => void;
}) {
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const setStep = (i: number, patch: Partial<Draft['steps'][number]>) =>
    set({ steps: draft.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const move = (i: number, by: number) => {
    const steps = [...draft.steps];
    [steps[i], steps[i + by]] = [steps[i + by], steps[i]];
    set({ steps });
  };

  return (
    <Card className="p-6">
      <form method="post" onSubmit={onSave} className="space-y-5">
        <h2 className="text-base font-semibold text-slate-900">{draft.id ? 'Edit rule' : 'New rule'}</h2>
        <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
          <Field label="Name">
            <Input value={draft.name} onChange={(e) => set({ name: e.target.value })} required maxLength={100} placeholder="Hardware over 50,000" />
          </Field>
          <Field label="Priority" hint="Lower runs first.">
            <Input type="number" min={0} max={10000} value={draft.priority} onChange={(e) => set({ priority: e.target.value })} required />
          </Field>
        </div>

        <fieldset>
          <legend className="text-sm font-medium text-slate-700">Applies when the claim matches all of these (leave blank for any)</legend>
          <div className="mt-2 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Amount at least">
              <Input type="number" min={0} step="0.01" value={draft.minAmount} onChange={(e) => set({ minAmount: e.target.value })} />
            </Field>
            <Field label="Category">
              <Select value={draft.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
                <option value="">Any category</option>
                {missing(refs.categories, draft.saved?.category) && <option value={draft.saved!.category!.id}>{draft.saved!.category!.name} (inactive)</option>}
                {refs.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Department">
              <Select value={draft.departmentId} onChange={(e) => set({ departmentId: e.target.value })}>
                <option value="">Any department</option>
                {missing(refs.departments, draft.saved?.department) && <option value={draft.saved!.department!.id}>{draft.saved!.department!.name} (removed)</option>}
                {refs.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Project">
              <Select value={draft.projectId} onChange={(e) => set({ projectId: e.target.value })}>
                <option value="">Any project</option>
                {refs.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} · {p.name}
                    {p.active ? '' : ' (closed)'}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Filer's grade">
              <Input value={draft.grade} onChange={(e) => set({ grade: e.target.value })} maxLength={50} placeholder="Any grade" />
            </Field>
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-medium text-slate-700">Approved by, in this order</legend>
          <p className="mt-0.5 text-xs text-slate-500">
            A step is skipped if nobody fills it, if it would be the filer, or if that person already approves an earlier step.
          </p>
          <ol className="mt-3 space-y-2">
            {draft.steps.map((s, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <span className="w-6 text-right text-sm tabular-nums text-slate-500">{i + 1}.</span>
                <Select
                  aria-label={`Step ${i + 1}`}
                  className="w-56"
                  value={s.kind}
                  onChange={(e) => setStep(i, { kind: e.target.value as ApprovalStepKind, userId: '' })}
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {STEP_KIND_LABEL[k]}
                    </option>
                  ))}
                </Select>
                {s.kind === 'SPECIFIC_USER' && (
                  <Select aria-label={`Person for step ${i + 1}`} className="w-56" value={s.userId} onChange={(e) => setStep(i, { userId: e.target.value })} required>
                    <option value="">Choose a person</option>
                    {draft.saved?.people
                      .filter((p, j, all) => p.id === s.userId && !refs.people.some((r) => r.id === p.id) && all.findIndex((x) => x.id === p.id) === j)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} (inactive)
                        </option>
                      ))}
                    {refs.people.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                )}
                <span className="flex gap-1 text-sm">
                  <button type="button" className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move step ${i + 1} up`}>
                    ↑
                  </button>
                  <button
                    type="button"
                    className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30"
                    disabled={i === draft.steps.length - 1}
                    onClick={() => move(i, 1)}
                    aria-label={`Move step ${i + 1} down`}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="rounded px-2 py-1 text-red-600 hover:bg-red-50 disabled:opacity-30"
                    disabled={draft.steps.length === 1}
                    onClick={() => set({ steps: draft.steps.filter((_, j) => j !== i) })}
                    aria-label={`Remove step ${i + 1}`}
                  >
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ol>
          {draft.steps.length < MAX_STEPS && (
            <button
              type="button"
              className="mt-2 text-sm font-medium text-brand-700 hover:underline"
              onClick={() => set({ steps: [...draft.steps, { kind: 'FINANCE', userId: '' }] })}
            >
              + Add a step
            </button>
          )}
        </fieldset>

        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
          Rule is on
        </label>

        <div className="flex gap-3">
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save rule'}
          </Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => setDraft(null)}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** True when a rule's saved reference is no longer among the selectable options. */
function missing(options: { id: string }[], saved: { id: string } | null | undefined): boolean {
  return !!saved && !options.some((o) => o.id === saved.id);
}
