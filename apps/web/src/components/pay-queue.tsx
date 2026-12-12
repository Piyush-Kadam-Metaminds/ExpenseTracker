'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { day, money, PAYOUT_MODE_LABEL, todayIn } from '@/lib/format';
import type { PaymentBatch, PayoutMode, PayQueue, QueueGroup } from '@/lib/types';
import { useSession } from './session';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, Notice, Select, Spinner } from './ui';

/** The API takes this many claims in one batch. */
const MAX_CLAIMS = 500;

/** Approved claims grouped by employee; finance ticks people or single claims and makes a batch. */
export function PayQueueView({ canPay }: { canPay: boolean }) {
  const { me } = useSession();
  const router = useRouter();
  const today = todayIn(me.tenant.timezone);
  const [queue, setQueue] = useState<PayQueue | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [mode, setMode] = useState<PayoutMode>('NEFT');
  const [payDate, setPayDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    api<PayQueue>('/payment-batches/queue')
      .then((q) => current && setQueue(q))
      .catch((e: unknown) => current && setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, []);

  if (!queue) return error ? <ErrorBanner message={error} /> : <Spinner />;

  const payable = queue.groups.filter((g) => !g.own);
  const all = payable.flatMap((g) => g.claims);
  const chosen = all.filter((c) => selected.has(c.id));
  const people = payable.filter((g) => g.claims.some((c) => selected.has(c.id))).length;
  const total = chosen.reduce((acc, c) => acc + Number(c.amount), 0);
  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    setSelected(next);
  };

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const batch = await api<PaymentBatch>('/payment-batches', { body: { expenseIds: chosen.map((c) => c.id), mode, payDate } });
      router.push(`/finance/batches/${batch.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
      // Someone else may have paid or batched some of these; show what is left.
      try {
        const fresh = await api<PayQueue>('/payment-batches/queue');
        setQueue(fresh);
        const left = new Set(fresh.groups.flatMap((g) => g.claims.map((c) => c.id)));
        setSelected((prev) => new Set([...prev].filter((id) => left.has(id))));
      } catch {
        /* the first error is the one that matters */
      }
    }
  }

  return (
    <div className="space-y-4">
      <ErrorBanner message={error} />
      {queue.corporateCard > 0 && (
        <Notice>
          {queue.corporateCard} corporate card claim{queue.corporateCard === 1 ? ' is' : 's are'} not listed: the company already paid the card.
          To close one, open it under Approved claims or Scheduled and give the card statement as its payment reference.
        </Notice>
      )}
      {canPay && all.length > 0 && (
        <Card className="p-4">
          <form method="post" onSubmit={(e) => void create(e)} className="flex flex-wrap items-end gap-3">
            <Field label="Pay by">
              <Select value={mode} onChange={(e) => setMode(e.target.value as PayoutMode)} disabled={busy}>
                {Object.entries(PAYOUT_MODE_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </Select>
            </Field>
            <Field label="Expected payment date">
              <Input type="date" min={today} value={payDate} onChange={(e) => setPayDate(e.target.value)} disabled={busy} required />
            </Field>
            <label className="flex items-center gap-2 py-2 text-sm text-slate-700">
              <input
                type="checkbox"
                className="h-4 w-4 rounded border-slate-300 text-brand-600"
                checked={chosen.length === all.length}
                disabled={busy}
                onChange={(e) => toggle(all.map((c) => c.id), e.target.checked)}
              />
              Everyone
            </label>
            <Button type="submit" disabled={busy || chosen.length === 0 || chosen.length > MAX_CLAIMS}>
              {busy ? 'Creating…' : chosen.length === 0 ? 'Create payment batch' : `Create batch: ${people} ${people === 1 ? 'person' : 'people'}, ${money(total, all[0].currency)}`}
            </Button>
            {chosen.length > MAX_CLAIMS && <p className="text-sm text-red-700">A batch can hold {MAX_CLAIMS} claims; {chosen.length} are ticked.</p>}
          </form>
        </Card>
      )}
      <Card>
        {queue.groups.length === 0 ? (
          <EmptyState title="Nothing to pay" />
        ) : (
          <ul className="divide-y divide-slate-100">
            {queue.groups.map((g) => (
              <QueueRow key={g.user.id} group={g} selected={selected} disabled={busy || !canPay || g.own} onToggle={toggle} bankFile={queue.bankFiles && (mode === 'NEFT' || mode === 'IMPS')} />
            ))}
          </ul>
        )}
        {queue.shown < queue.total && (
          <p className="border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
            Showing the {queue.shown} claims that have waited longest, of {queue.total}. Totals cover the ones shown.
          </p>
        )}
      </Card>
    </div>
  );
}

function QueueRow({ group: g, selected, disabled, onToggle, bankFile }: { group: QueueGroup; selected: ReadonlySet<string>; disabled: boolean; bankFile: boolean; onToggle: (ids: string[], on: boolean) => void }) {
  const ids = g.claims.map((c) => c.id);
  const ticked = ids.filter((id) => selected.has(id)).length;
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          aria-label={`Select all of ${g.user.name}'s claims`}
          className="h-4 w-4 rounded border-slate-300 text-brand-600"
          ref={(el) => {
            if (el) el.indeterminate = ticked > 0 && ticked < ids.length;
          }}
          checked={ticked === ids.length}
          disabled={disabled}
          onChange={(e) => onToggle(ids, e.target.checked)}
        />
        <span className="flex-1 font-medium text-slate-900">
          {g.user.name}
          {g.user.employeeCode && <span className="ml-2 font-normal text-slate-500">{g.user.employeeCode}</span>}
          {g.user.status === 'DEACTIVATED' && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-normal text-slate-600">has left</span>}
          {bankFile && !g.user.hasBankDetails && <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-xs font-normal text-amber-800">no bank details</span>}
          {g.own && <span className="ml-2 text-xs font-normal text-slate-500">your own claims; someone else in finance pays these</span>}
        </span>
        <span className="font-medium tabular-nums text-slate-900">{money(g.total, g.currency)}</span>
      </div>
      <ul className="mt-2 space-y-1 pl-7">
        {g.claims.map((c) => (
          <li key={c.id} className="flex items-center gap-3 text-sm text-slate-600">
            <input
              type="checkbox"
              aria-label={`Select ${c.merchant}, ${money(c.amount, c.currency)}, ${g.user.name}`}
              className="h-4 w-4 rounded border-slate-300 text-brand-600"
              checked={selected.has(c.id)}
              disabled={disabled}
              onChange={(e) => onToggle([c.id], e.target.checked)}
            />
            <Link href={`/expenses/${c.id}`} className="flex-1 truncate hover:text-brand-700 hover:underline">
              {c.merchant}
              <span className="ml-2 text-xs text-slate-500">
                {day(c.expenseDate)} · {c.category.name}
              </span>
            </Link>
            <span className="tabular-nums">{money(c.amount, c.currency)}</span>
          </li>
        ))}
      </ul>
    </li>
  );
}
