'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CompanyDetailsCard } from '@/components/company-details';
import { CostCentersCard } from '@/components/cost-centers';
import { DepartmentsCard } from '@/components/departments';
import { InviteCard, type InviteLink } from '@/components/invite-person';
import { PeopleImport } from '@/components/people-import';
import { ProjectsCard } from '@/components/projects';
import { useSession } from '@/components/session';
import { Button, Card, ErrorBanner, Field, Input, Notice, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { approversOf, claimsOf } from '@/lib/approvals';
import { POLICY_EFFECT_LABEL } from '@/lib/format';
import { sentence, subcategoryNames, when } from '@/lib/policies';
import { rememberStep, rememberedStep } from '@/lib/setup';
import type { ApprovalRule, Category, Department, Person, PolicyRule, Project } from '@/lib/types';

const STEPS = [
  { id: 'company', title: 'Company details', why: 'They are for bills in the company’s name and the GST report, and they decide when your year and your day begin.' },
  { id: 'departments', title: 'Departments', why: 'Budgets, reports and approvals can go by department. You can choose the heads once those people have joined.' },
  { id: 'people', title: 'People', why: 'Everyone gets an email with a link to choose a password. Give each person a reporting manager, because that is who approves their claims.' },
  { id: 'projects', title: 'Projects', why: 'Cloud and client costs belong to a project. Skip this if you have none.' },
  { id: 'categories', title: 'Expense categories', why: 'What people can claim. Untick what your company does not pay for.' },
  { id: 'approvals', title: 'Who approves', why: 'Each claim goes to the reporting manager of the person who files it, unless a rule says more.' },
  { id: 'spending', title: 'Spending rules', why: 'What the app looks out for while people fill in a claim.' },
  { id: 'finish', title: 'Finish', why: 'How your company stands now.' },
] as const;
type StepId = (typeof STEPS)[number]['id'];

interface Found {
  departments: Department[];
  people: Person[];
  projects: Project[];
  categories: Category[];
  approvals: ApprovalRule[];
  spending: PolicyRule[];
}

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

function SetupGuide() {
  const { me, has, refresh } = useSession();
  const router = useRouter();
  const wanted = useSearchParams().get('step');
  const index = Math.max(0, STEPS.findIndex((s) => s.id === wanted));
  const step = STEPS[index];
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef<StepId | null>(null);
  // Something was typed or chosen in a form of this step and not saved.
  const unsaved = useRef(false);
  const isAdmin = has('ADMIN');

  const load = useCallback(async () => {
    const [departments, people, projects, categories, approvals, spending] = await Promise.all([
      api<Department[]>('/departments'),
      api<Person[]>('/users'),
      api<Project[]>('/projects'),
      api<Category[]>('/categories?includeInactive=true'),
      api<ApprovalRule[]>('/approval-rules'),
      api<PolicyRule[]>('/policy-rules'),
    ]);
    unsaved.current = false;
    setFound({ departments, people: people.filter((p) => p.status !== 'DEACTIVATED'), projects, categories, approvals, spending });
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    // Back to where they were, after a look at another page or another day.
    if (!wanted) router.replace(`/admin/setup?step=${rememberedStep(me.tenant.id, STEPS.map((s) => s.id))}`);
    else rememberStep(me.tenant.id, step.id);
    load().catch((e: unknown) => setError(errorMessage(e)));
  }, [isAdmin, wanted, step.id, me.tenant.id, router, load]);

  // When another step is there, also by the browser's Back, the keyboard and screen readers go on from its heading.
  useEffect(() => {
    if (shown.current && shown.current !== step.id) {
      window.scrollTo({ top: 0 });
      heading.current?.focus({ preventScroll: true });
    }
    shown.current = step.id;
    unsaved.current = false;
  }, [step.id]);

  function go(to: StepId) {
    if (to === step.id) return;
    if (unsaved.current && !window.confirm('Leave this step without saving what you entered?')) return;
    setError(null);
    router.push(`/admin/setup?step=${to}`);
  }

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      await api('/company', { method: 'PATCH', body: { setupDone: true } });
      await refresh();
      router.push('/expenses');
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  if (!isAdmin) return <ErrorBanner message="Only an admin can set up the company" />;
  if (!found) return error ? <ErrorBanner message={error} /> : <Spinner />;

  const added: Record<StepId, string> = {
    company: '',
    departments: found.departments.length ? count(found.departments.length, 'department', 'departments') : 'None yet',
    people: count(found.people.length, 'person', 'people'),
    projects: found.projects.length ? count(found.projects.length, 'project', 'projects') : 'None yet',
    categories: `${found.categories.filter((c) => c.active).length} in use`,
    approvals: count(found.approvals.filter((r) => r.active).length, 'rule', 'rules'),
    spending: count(found.spending.filter((r) => r.active).length, 'rule', 'rules'),
    finish: '',
  };

  return (
    <>
      <PageHeader title="Set up your company" description="Each form is saved when you press its button. You can stop at any time, go on later, and change all of it afterwards." />
      <div className="grid items-start gap-6 lg:grid-cols-[14rem_1fr]">
        <nav aria-label="Steps of the setup">
          <ol className="flex flex-wrap gap-1 lg:flex-col">
            {STEPS.map((s, i) => (
              <li key={s.id}>
                <button
                  type="button"
                  aria-current={s.id === step.id ? 'step' : undefined}
                  onClick={() => go(s.id)}
                  className={`flex w-full items-baseline gap-2 rounded-md px-3 py-2 text-left text-sm ${s.id === step.id ? 'bg-brand-50 font-medium text-brand-700' : 'text-slate-600 hover:bg-slate-100'}`}
                >
                  <span aria-hidden className="w-4 tabular-nums">{i + 1}</span>
                  <span>
                    {s.title}
                    {added[s.id] && <span className="hidden text-xs font-normal text-slate-500 lg:block">{added[s.id]}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <section
          aria-labelledby="step-title"
          className="min-w-0 space-y-4"
          onChange={(e) => { if ((e.target as HTMLElement).closest('form')) unsaved.current = true; }}
        >
          <div>
            <h2 id="step-title" ref={heading} tabIndex={-1} className="text-lg font-semibold text-slate-900 outline-none">{index + 1}. {step.title}</h2>
            <p className="mt-1 text-sm text-slate-600">{step.why}</p>
          </div>
          <ErrorBanner message={error} />
          {step.id === 'company' && <CompanyDetailsCard onSaved={() => { unsaved.current = false; go('departments'); }} />}
          {step.id === 'departments' && <DepartmentsStep onChanged={load} />}
          {step.id === 'people' && <PeopleStep people={found.people} departments={found.departments} onAdded={load} />}
          {step.id === 'projects' && <ProjectsCard canEdit onChanged={load} />}
          {step.id === 'categories' && <CategoriesStep categories={found.categories} onChanged={load} />}
          {step.id === 'approvals' && <ApprovalsStep rules={found.approvals} currency={me.tenant.baseCurrency} onChanged={load} />}
          {step.id === 'spending' && <SpendingStep rules={found.spending} categories={found.categories} currency={me.tenant.baseCurrency} />}
          {step.id === 'finish' && <FinishStep found={found} go={go} />}
          <div className="flex flex-wrap gap-3 pt-2">
            {index > 0 && <Button type="button" variant="secondary" onClick={() => go(STEPS[index - 1].id)}>Back</Button>}
            {step.id === 'finish' ? (
              <Button type="button" disabled={busy} onClick={() => void finish()}>Finish the setup</Button>
            ) : (
              <Button type="button" variant={step.id === 'company' ? 'secondary' : 'primary'} onClick={() => go(STEPS[index + 1].id)}>{step.id === 'company' ? 'Go on without saving' : 'Next'}</Button>
            )}
          </div>
        </section>
      </div>
    </>
  );
}

function More({ href, children }: { href: string; children: ReactNode }) {
  const { me } = useSession();
  return (
    <p className="text-sm text-slate-600">
      <Link href={href} className="text-brand-700 hover:underline">{children}</Link>.
      {me.needsSetup && ' The link at the top of that page brings you back here.'}
    </p>
  );
}

function DepartmentsStep({ onChanged }: { onChanged: () => Promise<void> }) {
  // Read again when there is another cost centre to choose.
  const [version, setVersion] = useState(0);
  return (
    <>
      <DepartmentsCard version={version} canEdit onChanged={onChanged} />
      <CostCentersCard canEdit onChanged={() => { setVersion((v) => v + 1); return onChanged(); }} />
    </>
  );
}

function PeopleStep({ people, departments, onAdded }: { people: Person[]; departments: Department[]; onAdded: () => Promise<void> }) {
  const [link, setLink] = useState<InviteLink | null>(null);
  return (
    <>
      <InviteCard people={people} departments={departments} link={link} setLink={setLink} onAdded={onAdded} />
      <PeopleImport onAdded={onAdded} />
      <More href="/admin/people">See everyone, change their details or make a new invite link</More>
    </>
  );
}

/** Runs one change at a time and then reads everything again. */
function useChange(onChanged: () => Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function change(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
      await onChanged();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, change };
}

function CategoriesStep({ categories, onChanged }: { categories: Category[]; onChanged: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  // What was clicked and is not saved yet. Saved in the order of the clicks, so quick ones all count.
  const [clicked, setClicked] = useState<Record<string, boolean>>({});
  const queue = useRef({ last: Promise.resolve(), waiting: 0 });

  function set(id: string, active: boolean) {
    setError(null);
    setClicked((c) => ({ ...c, [id]: active }));
    const q = queue.current;
    q.waiting++;
    q.last = q.last
      .then(() => api(`/categories/${id}`, { method: 'PATCH', body: { active } }))
      .catch((e: unknown) => setError(errorMessage(e)))
      .then(async () => {
        if (--q.waiting > 0) return;
        await onChanged().catch((e: unknown) => setError(errorMessage(e)));
        if (q.waiting === 0) setClicked({});
      });
  }

  return (
    <>
      <ErrorBanner message={error} />
      <p role="status" className="sr-only">{Object.keys(clicked).length > 0 ? 'Saving' : ''}</p>
      <Card className="p-6">
        <ul className="space-y-3">
          {categories.map((c) => (
            <li key={c.id}>
              <label className="flex items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={clicked[c.id] ?? c.active}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600"
                  onChange={(e) => set(c.id, e.target.checked)}
                />
                <span>
                  <span className="text-slate-900">{c.name}</span>
                  {c.subcategories.length > 0 && <span className="block text-xs text-slate-500">{c.subcategories.filter((s) => s.active).map((s) => s.name).join(', ')}</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </Card>
      <More href="/admin/organization">Change names, sub-categories, receipt limits and GL codes, or add a category</More>
    </>
  );
}

function ApprovalsStep({ rules, currency, onChanged }: { rules: ApprovalRule[]; currency: string; onChanged: () => Promise<void> }) {
  const { error, busy, change } = useChange(onChanged);
  const [added, setAdded] = useState(false);
  const list = useRef<HTMLUListElement>(null);

  // The form that had the focus is gone then.
  useEffect(() => {
    if (added && rules.length > 0) list.current?.focus();
  }, [added, rules.length]);

  function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const minAmount = Number(new FormData(e.currentTarget).get('minAmount'));
    void change(async () => {
      await api('/approval-rules', { body: { name: 'Large claims', priority: 10, active: true, minAmount, steps: [{ kind: 'REPORTING_MANAGER' }, { kind: 'FINANCE' }] } });
      setAdded(true);
    });
  }

  return (
    <>
      <ErrorBanner message={error} />
      <div role="status">{added && <Notice>The rule is added.</Notice>}</div>
      <Card className="p-6">
        {rules.length === 0 ? (
          <form method="post" onSubmit={add} className="space-y-4">
            <p className="text-sm text-slate-700">Should finance also approve large claims, after the manager?</p>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={`From this amount (${currency})`} className="w-56">
                <Input name="minAmount" type="number" required min="0.01" max="999999999" step="0.01" inputMode="decimal" />
              </Field>
              <Button type="submit" variant="secondary" disabled={busy}>Add this rule</Button>
            </div>
          </form>
        ) : (
          <ul ref={list} tabIndex={-1} aria-label="Approval rules" className="space-y-2 text-sm text-slate-900 outline-none">
            {rules.map((r) => (
              <li key={r.id}>
                {r.name}: {approversOf(r)}
                {!r.active && <span className="ml-2 text-xs text-slate-500">off</span>}
                <span className="block text-xs text-slate-500">{claimsOf(r, currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <More href="/admin/approvals">Make rules by category, department, project or grade, and set how long an approval may wait</More>
    </>
  );
}

function SpendingStep({ rules, categories, currency }: { rules: PolicyRule[]; categories: Category[]; currency: string }) {
  return (
    <>
      <Card className="p-6">
        {rules.length === 0 ? (
          <p className="text-sm text-slate-600">There are no rules yet, so only the receipt limit and the required fields of each category are checked.</p>
        ) : (
          <>
            <p className="text-sm text-slate-700">A new company starts with some examples. See whether these rules fit yours.</p>
            <ul className="mt-4 space-y-3 text-sm">
              {rules.map((r) => (
                <li key={r.id}>
                  <span className="text-slate-900">{r.category?.name ?? 'All categories'}: {sentence(r, categories, currency)}</span>
                  <span className="block text-xs text-slate-500">{[r.subcategoryId && `Only ${subcategoryNames(r, categories)}`, when(r, categories), r.grade && `Only grade ${r.grade}`, r.active ? POLICY_EFFECT_LABEL[r.effect] : 'Off'].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
      <More href="/admin/policies">Change, add or delete spending rules</More>
    </>
  );
}

function FinishStep({ found, go }: { found: Found; go: (to: StepId) => void }) {
  const alone = found.people.length < 2;
  const unmanaged = found.people.filter((p) => !p.manager && p.roles.some((r) => r !== 'AUDITOR'));
  const some = (people: Person[]) => `${people.slice(0, 5).map((p) => p.name).join(', ')}${people.length > 5 ? ` and ${people.length - 5} more` : ''}`;
  const joined = new Set(found.people.filter((p) => p.status === 'ACTIVE').map((p) => p.id));
  const early = found.people.filter((p) => p.manager && !joined.has(p.manager.id));
  const open: ({ text: string; label: string } & ({ to: StepId } | { href: string }))[] = [
    ...(alone ? [{ text: 'You are the only person here. Nobody can approve their own claims, so add at least one other person.', to: 'people' as const, label: 'Add people' }] : []),
    ...(!alone && unmanaged.length > 0 ? [{ text: `Without a reporting manager, people can submit a claim only if an approval rule sends it to someone else. Nobody is set for ${some(unmanaged)}. Choose one for each on the People page.`, href: '/admin/people', label: 'Open People' }] : []),
    ...(early.length > 0 ? [{ text: `Until a manager has accepted the invite, claims that only they can approve cannot be submitted. This is so for ${some(early)}.`, href: '/admin/people', label: 'Open People' }] : []),
    ...(found.departments.length === 0 ? [{ text: 'There are no departments, so budgets and reports cannot go by department.', to: 'departments' as const, label: 'Add departments' }] : []),
  ];
  return (
    <Card className="p-6">
      {open.length === 0 ? (
        <p className="text-sm text-slate-700">Nothing important is missing. People can file claims now.</p>
      ) : (
        <>
          <p className="text-sm font-medium text-slate-900">You may want to look at this first:</p>
          <ul className="mt-3 space-y-3 text-sm text-slate-700">
            {open.map((o) => (
              <li key={o.text}>
                {o.text}{' '}
                {'href' in o
                  ? <Link href={o.href} className="text-brand-700 hover:underline">{o.label}</Link>
                  : <button type="button" onClick={() => go(o.to)} className="text-brand-700 hover:underline">{o.label}</button>}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-4 text-sm text-slate-600">
        Still to come when you need them: <Link href="/budgets" className="text-brand-700 hover:underline">budgets</Link> and the <Link href="/admin/bank-file" className="text-brand-700 hover:underline">payment file for your bank</Link>. The setup guide stays on the Organization page.
      </p>
    </Card>
  );
}

export default function SetupPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <SetupGuide />
    </Suspense>
  );
}
