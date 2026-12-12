'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { day } from '@/lib/format';
import type { Delegation, Ref } from '@/lib/types';
import { useSession } from './session';
import { Button, Card, ErrorBanner, Field, Input, Select } from './ui';

/** Hand your approvals to someone else while you are away. Admins can also do it for other people. */
export function DelegationsCard() {
  const { me, has } = useSession();
  const isAdmin = has('ADMIN');
  const [rows, setRows] = useState<Delegation[] | null>(null);
  const [people, setPeople] = useState<Ref[]>([]);
  const [delegatorId, setDelegatorId] = useState(me.id);
  const [delegateId, setDelegateId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The company's calendar date, which is what the API checks against.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: me.tenant.timezone }).format(new Date());

  const load = useCallback(async () => {
    const [d, p] = await Promise.all([
      api<Delegation[]>(isAdmin ? '/delegations?scope=all' : '/delegations'),
      api<Ref[]>('/delegations/candidates'),
    ]);
    setRows(d);
    setPeople(p);
  }, [isAdmin]);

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

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const saved = await run(() => api('/delegations', { body: { delegatorId, delegateId, startDate, endDate } }));
    if (saved) {
      setDelegatorId(me.id);
      setDelegateId('');
      setStartDate('');
      setEndDate('');
    }
  }

  const nameOf = (p: Ref) => (p.id === me.id ? 'You' : p.name);

  return (
    <Card className="max-w-lg p-6">
      <h2 className="text-base font-semibold text-slate-900">Approvals while away</h2>
      <p className="mt-1 text-sm text-slate-600">
        Choose who decides claims waiting on you by name between two dates. You can still decide them yourself. Finance steps are not included, because anyone in finance can take those.
      </p>
      <div className="mt-4">
        <ErrorBanner message={error} />
      </div>
      {rows && rows.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-100 text-sm">
          {rows.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-4 py-2">
              <span className="text-slate-900">
                {nameOf(d.delegator)} → {d.delegate.id === me.id ? 'you' : d.delegate.name}
                <span className="block text-xs text-slate-500">
                  {day(d.startDate)} to {day(d.endDate)}
                  {d.startDate <= today && ' · active now'}
                </span>
              </span>
              {(isAdmin || d.delegator.id === me.id) && (
                <button
                  type="button"
                  disabled={busy}
                  className="text-red-600 hover:underline disabled:opacity-50"
                  aria-label={`Cancel delegation from ${d.delegator.name} to ${d.delegate.name}`}
                  onClick={() => void run(() => api(`/delegations/${d.id}`, { method: 'DELETE' }))}
                >
                  Cancel
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-4 space-y-4">
        {isAdmin && (
          <Field label="Whose approvals">
            <Select value={delegatorId} onChange={(e) => setDelegatorId(e.target.value)}>
              <option value={me.id}>Mine</option>
              {people
                .filter((p) => p.id !== me.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </Select>
          </Field>
        )}
        <Field label="Who covers">
          <Select value={delegateId} onChange={(e) => setDelegateId(e.target.value)} required>
            <option value="">Choose a person</option>
            {people
              .filter((p) => p.id !== delegatorId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First day">
            <Input type="date" value={startDate} min={today} onChange={(e) => setStartDate(e.target.value)} required />
          </Field>
          <Field label="Last day">
            <Input type="date" value={endDate} min={startDate || today} onChange={(e) => setEndDate(e.target.value)} required />
          </Field>
        </div>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Delegate approvals'}
        </Button>
      </form>
    </Card>
  );
}
