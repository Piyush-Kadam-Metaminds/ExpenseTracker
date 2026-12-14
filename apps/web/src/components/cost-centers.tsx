'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { CostCenter } from '@/lib/types';
import { Button, Card, ErrorBanner, Field, Input, Spinner } from './ui';

/** The cost centres of the company's books. Auditors can look. */
export function CostCentersCard({ canEdit, onChanged }: { canEdit: boolean; onChanged?: () => Promise<void> }) {
  const [centers, setCenters] = useState<CostCenter[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  const load = useCallback(async () => setCenters(await api<CostCenter[]>('/cost-centers')), []);
  useEffect(() => {
    load().catch((e: unknown) => setError(errorMessage(e)));
  }, [load]);

  async function run(fn: () => Promise<unknown>) {
    if (busy) return false;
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

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    if (await run(() => api('/cost-centers', { body: { name: f.get('name'), code: f.get('code') } }))) form.reset();
  }

  async function rename(e: FormEvent<HTMLFormElement>, id: string) {
    e.preventDefault();
    const name = new FormData(e.currentTarget).get('name');
    if (!(await run(() => api(`/cost-centers/${id}`, { method: 'PATCH', body: { name } })))) return;
    setRenaming(null);
    // The form that had the focus is gone then.
    document.getElementById(`rename-${id}`)?.focus();
  }

  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Cost centres</h2>
      <p className="mt-1 text-sm text-slate-600">Only if your books have them. The Excel and CSV registers show the one of the claim&apos;s department, or the one that the person has on the People page in its place.</p>
      <ErrorBanner message={error} />
      {!centers && !error && <Spinner />}
      <ul className="mt-3 divide-y divide-slate-100 text-sm">
        {centers?.length === 0 && <li className="py-2 text-slate-500">None yet.</li>}
        {centers?.map((c) => (
          <li key={c.id} className="py-2">
            <div className="flex items-center justify-between gap-3">
              <span className={c.active ? 'text-slate-900' : 'text-slate-500'}>
                {c.name} <span className="font-mono text-xs text-slate-500">{c.code}</span>
                {!c.active && ' (not in use)'}
              </span>
              {canEdit && (
                <span className="flex shrink-0 gap-3">
                  <button type="button" id={`rename-${c.id}`} aria-expanded={renaming === c.id} aria-label={`Rename: ${c.name}`} className="text-xs text-brand-700 hover:underline" onClick={() => setRenaming(renaming === c.id ? null : c.id)}>
                    Rename
                  </button>
                  <button
                    type="button"
                    aria-label={`${c.active ? 'Stop using' : 'Use again'}: ${c.name}`}
                    className="text-xs text-brand-700 hover:underline"
                    onClick={() => void run(() => api(`/cost-centers/${c.id}`, { method: 'PATCH', body: { active: !c.active } }))}
                  >
                    {c.active ? 'Stop using' : 'Use again'}
                  </button>
                </span>
              )}
            </div>
            {renaming === c.id && (
              <form method="post" onSubmit={(e) => void rename(e, c.id)} className="mt-3 flex items-end gap-3">
                <Field label="New name" className="flex-1"><Input name="name" required maxLength={120} defaultValue={c.name} autoFocus /></Field>
                <Button type="submit" variant="secondary" disabled={busy}>Save name</Button>
              </form>
            )}
          </li>
        ))}
      </ul>
      {canEdit && (
        <form method="post" onSubmit={(e) => void add(e)} className="mt-4 flex flex-wrap items-end gap-3">
          <Field label="Name" className="min-w-40 flex-1">
            <Input name="name" required maxLength={120} placeholder="Delivery" />
          </Field>
          <Field label="Code" className="w-28">
            <Input name="code" required maxLength={30} placeholder="CC-100" />
          </Field>
          <Button type="submit" variant="secondary" disabled={busy}>
            Add
          </Button>
        </form>
      )}
    </Card>
  );
}
