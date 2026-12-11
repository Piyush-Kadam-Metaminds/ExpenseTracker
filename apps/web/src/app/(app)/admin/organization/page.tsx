'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import { useSession } from '@/components/session';
import type { Category, Department, Project } from '@/lib/types';

export default function OrganizationPage() {
  const { me } = useSession();
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [d, p, c] = await Promise.all([
      api<Department[]>('/departments'),
      api<Project[]>('/projects?includeInactive=true'),
      api<Category[]>('/categories'),
    ]);
    setDepartments(d);
    setProjects(p);
    setCategories(c);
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
      <PageHeader title="Organization" description={`Departments, projects and expense categories for ${me.tenant.name}.`} />
      <div className="space-y-6">
        <ErrorBanner message={error} />
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="p-6">
            <h2 className="text-sm font-semibold text-slate-900">Departments</h2>
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {departments.length === 0 && <li className="py-2 text-slate-500">None yet.</li>}
              {departments.map((d) => (
                <li key={d.id} className="flex justify-between py-2">
                  <span className="text-slate-900">{d.name}</span>
                  <span className="font-mono text-xs text-slate-500">{d.code}</span>
                </li>
              ))}
            </ul>
            <form onSubmit={(e) => void addDepartment(e)} className="mt-4 flex flex-wrap items-end gap-3">
              <Field label="Name" className="min-w-40 flex-1">
                <Input name="name" required maxLength={120} placeholder="Engineering" />
              </Field>
              <Field label="Code" className="w-28">
                <Input name="code" required maxLength={30} placeholder="ENG" />
              </Field>
              <Button type="submit" variant="secondary" disabled={busy}>
                Add
              </Button>
            </form>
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
                  <button
                    disabled={busy}
                    className="text-xs text-brand-700 hover:underline"
                    onClick={() => void run(() => api(`/projects/${p.id}`, { method: 'PATCH', body: { active: !p.active } }))}
                  >
                    {p.active ? 'Close' : 'Reopen'}
                  </button>
                </li>
              ))}
            </ul>
            <form onSubmit={(e) => void addProject(e)} className="mt-4 grid gap-3 sm:grid-cols-2">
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
            </form>
          </Card>
        </div>

        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Expense categories</h2>
          <p className="mt-1 text-sm text-slate-600">The ten IT categories every company starts with, and when a receipt becomes mandatory.</p>
          <table className="mt-4 min-w-full text-sm">
            <thead className="text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2">Category</th>
                <th className="py-2 text-right">Receipt required above</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {categories.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 text-slate-900">{c.name}</td>
                  <td className="py-2 text-right tabular-nums text-slate-600">{money(c.receiptRequiredAbove, me.tenant.baseCurrency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </>
  );
}
