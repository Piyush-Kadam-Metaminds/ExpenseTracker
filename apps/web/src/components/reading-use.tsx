'use client';

import { useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { ReadingUse } from '@/lib/types';
import { Card, ErrorBanner, Field, Input, Spinner } from './ui';

const count = (n: number) => n.toLocaleString('en-IN');

/** How many receipts the company had read with Claude in a month, and by whom. Only when reading is on. */
export function ReadingUseCard() {
  const [enabled, setEnabled] = useState(false);
  const [month, setMonth] = useState('');
  /** The company's month now, as the API sees it in its time zone. */
  const [current, setCurrent] = useState('');
  const [use, setUse] = useState<ReadingUse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ enabled: boolean }>('/receipts/reading').then((r) => setEnabled(r.enabled), () => undefined);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setError(null);
    api<ReadingUse>(`/receipts/reading/use${month ? `?month=${month}` : ''}`)
      .then((u) => {
        if (!live) return;
        setUse(u);
        if (!month) setCurrent(u.month);
      })
      .catch((e: unknown) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [enabled, month]);

  if (!enabled) return null;
  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Receipts read with AI</h2>
      <p className="mt-1 text-sm text-slate-600">
        A new claim can start from its receipt, which Claude reads to fill in the form.
        {use && ` Each person can have ${use.limits.perPersonHour} read in an hour, and the company ${count(use.limits.perCompanyDay)} in a day.`}
      </p>
      <Field label="Month" className="mt-4 max-w-xs">
        <Input type="month" value={month || use?.month || ''} max={current || undefined} onChange={(e) => setMonth(e.target.value)} />
      </Field>
      <ErrorBanner message={error} />
      {!use ? (
        !error && <Spinner />
      ) : (
        <div className="mt-4 grid gap-6 sm:grid-cols-2">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-slate-600">Readings</dt>
            <dd className="text-right font-medium tabular-nums text-slate-900">{count(use.readings)}</dd>
            <dt className="text-slate-600">Filled in a claim</dt>
            <dd className="text-right tabular-nums">{count(use.read)}</dd>
            <dt className="text-slate-600">Could not be read</dt>
            <dd className="text-right tabular-nums">{count(use.unreadable)}</dd>
            <dt className="text-slate-600">Did not work</dt>
            <dd className="text-right tabular-nums">{count(use.failed)}</dd>
            {use.started > 0 && (
              <>
                <dt className="text-slate-600">Not finished</dt>
                <dd className="text-right tabular-nums">{count(use.started)}</dd>
              </>
            )}
            <dt className="text-slate-600">Tokens in and out</dt>
            <dd className="text-right tabular-nums">
              {count(use.inputTokens)} / {count(use.outputTokens)}
            </dd>
          </dl>
          <div>
            <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">Most receipts</h3>
            {use.people.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">None this month.</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm">
                {use.people.map((p) => (
                  <li key={p.id ?? 'removed'} className="flex justify-between gap-4">
                    <span>{p.name}</span>
                    <span className="tabular-nums text-slate-600">{count(p.readings)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
