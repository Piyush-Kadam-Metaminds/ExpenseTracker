'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { Project, Person } from '@/lib/types';
import { PersonPicker } from './person-picker';
import { Button, Card, ErrorBanner, Field, Input, Spinner } from './ui';

/** The projects with their managers, also closed ones. Auditors can look. */
export function ProjectsCard({ canEdit, onChanged }: { canEdit: boolean; onChanged?: () => Promise<void> }) {
  const [projects, set] = useState<Project[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [list, everyone] = await Promise.all([api<Project[]>('/projects?includeInactive=true'), api<Person[]>('/users')]);
    set(list);
    setPeople(everyone.filter((p) => p.status === 'ACTIVE'));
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
      await onChanged?.();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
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

  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Projects</h2>
      <ErrorBanner message={error} />
      {!projects && !error && <Spinner />}
      <ul className="mt-3 divide-y divide-slate-100 text-sm">
        {projects?.length === 0 && <li className="py-2 text-slate-500">None yet.</li>}
        {projects?.map((p) => (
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
  );
}
