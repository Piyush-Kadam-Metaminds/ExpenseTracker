'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input, LinkButton, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import { CompanyGstCard } from '@/components/company-gst';
import { MissingReceiptsCard } from '@/components/missing-receipts';
import { useSession } from '@/components/session';
import type { Category, Department, Person, Project } from '@/lib/types';

export default function OrganizationPage() {
  const { me, has } = useSession();
  // Auditors can look.
  const canEdit = has('ADMIN');
  const router = useRouter();
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usesGst = me.tenant.baseCurrency === 'INR';

  const load = useCallback(async () => {
    const [d, p, c, u] = await Promise.all([
      api<Department[]>('/departments'),
      api<Project[]>('/projects?includeInactive=true'),
      api<Category[]>('/categories?includeInactive=true'),
      api<Person[]>('/users'),
    ]);
    setDepartments(d);
    setProjects(p);
    setCategories(c);
    setPeople(u.filter((x) => x.status === 'ACTIVE'));
  }, []);

  useEffect(() => {
    load().catch((e: unknown) => setError(errorMessage(e)));
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addDepartment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const f = new FormData(formEl);
    if (await run(() => api('/departments', { body: { name: f.get('name'), code: f.get('code') } }))) formEl.reset();
  }

  async function addCategory(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const c = await api<Category>('/categories', { body: { name: f.get('name'), code: f.get('code') } });
      router.push(`/admin/organization/categories/${c.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  async function addProject(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const f = new FormData(formEl);
    const body = {
      code: f.get('code'),
      name: f.get('name'),
      client: (f.get('client') as string) || undefined,
      billable: f.get('billable') === 'on',
    };
    if (await run(() => api('/projects', { body }))) formEl.reset();
  }

  if (!departments) return error ? <ErrorBanner message={error} /> : <Spinner />;

  return (
    <>
      <PageHeader
        title="Organization"
        description={`Departments, projects and expense categories for ${me.tenant.name}. Department heads and project managers approve claims when an approval rule includes them.`}
      />
      <fieldset disabled={!canEdit} className="min-w-0 space-y-6">
        <ErrorBanner message={error} />
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-6">
            <h2 className="text-sm font-semibold text-slate-900">Departments</h2>
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {departments.length === 0 && <li className="py-2 text-slate-500">None yet.</li>}
              {departments.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span className="text-slate-900">
                    {d.name} <span className="font-mono text-xs text-slate-500">{d.code}</span>
                  </span>
                  <PersonPicker
                    label={`Head of ${d.name}`}
                    empty="No head"
                    value={d.head?.id ?? ''}
                    current={d.head}
                    people={people}
                    disabled={busy}
                    onChange={(id) => void run(() => api(`/departments/${d.id}`, { method: 'PATCH', body: { headId: id || null } }))}
                  />
                </li>
              ))}
            </ul>
            {canEdit && <form method="post" onSubmit={(e) => void addDepartment(e)} className="mt-4 flex flex-wrap items-end gap-3">
              <Field label="Name" className="min-w-40 flex-1">
                <Input name="name" required maxLength={120} placeholder="Engineering" />
              </Field>
              <Field label="Code" className="w-28">
                <Input name="code" required maxLength={30} placeholder="ENG" />
              </Field>
              <Button type="submit" variant="secondary" disabled={busy}>
                Add
              </Button>
            </form>}
          </Card>

          <Card className="p-6">
            <h2 className="text-sm font-semibold text-slate-900">Projects</h2>
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {projects.length === 0 && <li className="py-2 text-slate-500">None yet.</li>}
              {projects.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                  <span className={p.active ? 'text-slate-900' : 'text-slate-400 line-through'}>
                    <span className="font-mono text-xs text-slate-500">{p.code}</span> {p.name}
                    {p.client && <span className="text-slate-500"> · {p.client}</span>}
                    {p.billable && <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-xs text-brand-700">billable</span>}
                  </span>
                  <span className="flex items-center gap-3">
                  <PersonPicker
                    label={`Manager of ${p.code}`}
                    empty="No manager"
                    value={p.manager?.id ?? ''}
                    current={p.manager}
                    people={people}
                    disabled={busy}
                    onChange={(id) => void run(() => api(`/projects/${p.id}`, { method: 'PATCH', body: { managerId: id || null } }))}
                  />
                  <button
                    disabled={busy}
                    className="text-xs text-brand-700 hover:underline"
                    onClick={() => void run(() => api(`/projects/${p.id}`, { method: 'PATCH', body: { active: !p.active } }))}
                  >
                    {p.active ? 'Close' : 'Reopen'}
                  </button>
                  </span>
                </li>
              ))}
            </ul>
            {canEdit && <form method="post" onSubmit={(e) => void addProject(e)} className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field label="Code">
                <Input name="code" required maxLength={30} placeholder="ACME-WEB" />
              </Field>
              <Field label="Name">
                <Input name="name" required maxLength={120} />
              </Field>
              <Field label="Client">
                <Input name="client" maxLength={120} />
              </Field>
              <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
                <input type="checkbox" name="billable" className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                Billable to client
              </label>
              <div>
                <Button type="submit" variant="secondary" disabled={busy}>
                  Add project
                </Button>
              </div>
            </form>}
          </Card>
        </div>

        <Card className="flex flex-wrap items-center justify-between gap-4 p-6">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Bank payment file</h2>
            <p className="mt-1 text-sm text-slate-600">Set the layout your bank wants, so finance can pay a whole batch with one upload.</p>
          </div>
          <LinkButton href="/admin/bank-file" variant="secondary">
            Bank file layout
          </LinkButton>
        </Card>

        <MissingReceiptsCard currency={me.tenant.baseCurrency} />
        {usesGst && <CompanyGstCard />}

        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Expense categories</h2>
          <p className="mt-1 text-sm text-slate-600">
            Open one to {canEdit ? 'change' : 'see'} its name, GL code, receipt limit, sub-categories and what claims are asked.
            {usesGst && ' Tick the ones whose GST your company claims back; the GST report keeps the others apart. GST on meals, cabs and gifts can normally not be claimed. Ask your accountant.'}
          </p>
          <table className="mt-4 min-w-full text-sm">
            <thead className="text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2">Category</th>
                <th className="py-2">GL code</th>
                {usesGst && <th className="py-2 text-center">GST claimed back</th>}
                <th className="py-2 text-right">Receipt required above</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {categories.map((c) => (
                <tr key={c.id}>
                  <td className="py-2">
                    <Link href={`/admin/organization/categories/${c.id}`} className="text-brand-700 hover:underline">{c.name}</Link>
                    {!c.active && <span className="ml-2 text-xs text-slate-500">not in use</span>}
                  </td>
                  <td className="py-2 text-slate-600">{c.glCode ?? '–'}</td>
                  {usesGst && (
                    <td className="py-2 text-center">
                      <input
                        type="checkbox"
                        aria-label={`GST claimed back on ${c.name}`}
                        className="h-4 w-4 rounded border-slate-300 text-brand-600"
                        checked={c.gstCredit}
                        onChange={(e) => {
                          // Ignored rather than disabled while saving, so the keyboard keeps its place.
                          const gstCredit = e.target.checked;
                          if (!busy) void run(() => api(`/categories/${c.id}`, { method: 'PATCH', body: { gstCredit } }));
                        }}
                      />
                    </td>
                  )}
                  <td className="py-2 text-right tabular-nums text-slate-600">{money(c.receiptRequiredAbove, me.tenant.baseCurrency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {canEdit && <form method="post" onSubmit={(e) => void addCategory(e)} className="mt-4 flex flex-wrap items-end gap-3">
            <Field label="Name" className="min-w-40 flex-1">
              <Input name="name" required maxLength={80} placeholder="Office rent" />
            </Field>
            <Field label="Code" className="w-40">
              <Input name="code" required maxLength={30} placeholder="RENT" />
            </Field>
            <Button type="submit" variant="secondary" disabled={busy}>
              Add category
            </Button>
          </form>}
        </Card>
      </fieldset>
    </>
  );
}

/** A small select for who heads a department or manages a project; saving happens on change. */
function PersonPicker({
  label,
  empty,
  value,
  current,
  people,
  disabled,
  onChange,
}: {
  label: string;
  empty: string;
  value: string;
  current?: { id: string; name: string } | null;
  people: Person[];
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="max-w-44 rounded-md border-0 py-1 pl-2 pr-7 text-xs text-slate-700 ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-brand-600"
    >
      <option value="">{empty}</option>
      {current && !people.some((p) => p.id === current.id) && <option value={current.id}>{current.name} (inactive)</option>}
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}
