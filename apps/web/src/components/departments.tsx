'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { CostCenter, Department, Person } from '@/lib/types';
import { PersonPicker, SMALL_SELECT } from './person-picker';
import { Button, Card, ErrorBanner, Field, Input, Spinner } from './ui';

/** The departments with their heads and cost centres. Auditors can look. */
export function DepartmentsCard({ canEdit, version = 0, onChanged }: {
  canEdit: boolean;
  /** Another number has the lists read again, such as after a new cost centre. */
  version?: number;
  onChanged?: () => Promise<void>;
}) {
  const [departments, set] = useState<Department[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [centers, setCenters] = useState<CostCenter[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [list, everyone, all] = await Promise.all([api<Department[]>('/departments'), api<Person[]>('/users'), api<CostCenter[]>('/cost-centers')]);
    set(list);
    setCenters(all);
    setPeople(everyone.filter((p) => p.status === 'ACTIVE'));
  }, []);

  useEffect(() => {
    load().catch((e: unknown) => setError(errorMessage(e)));
  }, [load, version]);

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

  async function addDepartment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const f = new FormData(formEl);
    if (await run(() => api('/departments', { body: { name: f.get('name'), code: f.get('code') } }))) formEl.reset();
  }

  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Departments</h2>
      <ErrorBanner message={error} />
      {!departments && !error && <Spinner />}
      <ul className="mt-3 divide-y divide-slate-100 text-sm">
        {departments?.length === 0 && <li className="py-2 text-slate-500">None yet.</li>}
        {departments?.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="text-slate-900">
              {d.name} <span className="font-mono text-xs text-slate-500">{d.code}</span>
            </span>
            <span className="flex flex-wrap items-center gap-3">
            {centers.length > 0 && (
              <select
                aria-label={`Cost centre of ${d.name}`}
                value={d.costCenter?.id ?? ''}
                disabled={busy || !canEdit}
                onChange={(e) => void run(() => api(`/departments/${d.id}`, { method: 'PATCH', body: { costCenterId: e.target.value || null } }))}
                className={SMALL_SELECT}
              >
                <option value="">No cost centre</option>
                {centers.filter((c) => c.active || c.id === d.costCenter?.id).map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}{c.active ? '' : ' (not in use)'}</option>)}
              </select>
            )}
            <PersonPicker
              label={`Head of ${d.name}`}
              empty="No head"
              value={d.head?.id ?? ''}
              current={d.head}
              people={people}
              disabled={busy}
              onChange={(id) => void run(() => api(`/departments/${d.id}`, { method: 'PATCH', body: { headId: id || null } }))}
            />
            </span>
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
  );
}
