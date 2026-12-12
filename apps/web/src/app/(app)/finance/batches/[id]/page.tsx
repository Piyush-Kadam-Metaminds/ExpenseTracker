'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BankFileCard } from '@/components/bank-file-card';
import { BatchStatusBadge } from '@/components/batch-status';
import { useSession } from '@/components/session';
import { Button, Card, ErrorBanner, Field, Input, Notice, Select, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime, day, money, PAYOUT_MODE_LABEL, todayIn } from '@/lib/format';
import type { PaymentBatch, PayoutMode } from '@/lib/types';

export default function BatchPage() {
  const { id } = useParams<{ id: string }>();
  const { me, has } = useSession();
  const [batch, setBatch] = useState<PaymentBatch | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reference, setReference] = useState('');
  const [own, setOwn] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<PayoutMode>('NEFT');
  const [payDate, setPayDate] = useState('');

  const show = useCallback((b: PaymentBatch) => {
    setBatch(b);
    setMode(b.mode);
    setPayDate(b.payDate);
  }, []);

  useEffect(() => {
    api<PaymentBatch>(`/payment-batches/${id}`).then(show).catch((e: unknown) => setError(errorMessage(e)));
  }, [id, show]);

  async function act(path: string, init: { method?: string; body?: Record<string, unknown> }) {
    setBusy(true);
    setError(null);
    try {
      show(await api<PaymentBatch>(`/payment-batches/${id}${path}`, init));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!batch) return error ? <ErrorBanner message={error} /> : <Spinner />;
  const editable = batch.status === 'OPEN' && has('FINANCE', 'ADMIN');
  const canMarkPaid = editable && !batch.paysYou;
  const byBankFile = batch.mode === 'NEFT' || batch.mode === 'IMPS';

  function markPaid(e: FormEvent) {
    e.preventDefault();
    if (!batch) return;
    if (!window.confirm(`Mark batch ${batch.number} as paid? This records ${money(batch.total, batch.currency)} as paid to ${people(batch)} and tells them. It cannot be undone.`)) return;
    const references = batch.payouts.flatMap((p) => (own[p.id]?.trim() ? [{ payoutId: p.id, reference: own[p.id].trim() }] : []));
    void act('/pay', { method: 'POST', body: { payoutIds: batch.payouts.map((p) => p.id), reference: reference.trim(), references } });
  }

  return (
    <div className="space-y-6">
      <div>
        <Link href="/finance?tab=batches" className="text-sm text-slate-500 hover:text-slate-800">
          ← Payment batches
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Payment batch {batch.number}</h1>
          <BatchStatusBadge status={batch.status} />
        </div>
        <p className="mt-1 text-sm text-slate-600">
          {money(batch.total, batch.currency)} to {people(batch)} by {PAYOUT_MODE_LABEL[batch.mode]} · expected {day(batch.payDate)}
        </p>
        <p className="mt-1 text-sm text-slate-500">
          Created{batch.createdBy && ` by ${batch.createdBy.name}`}, {dateTime(batch.createdAt)}
          {batch.paidAt && ` · Paid${batch.paidBy ? `, recorded by ${batch.paidBy.name}` : ''}, ${dateTime(batch.paidAt)} · Reference ${batch.reference}`}
          {batch.cancelledAt && ` · Cancelled ${dateTime(batch.cancelledAt)}. Its claims went back to the queue.`}
        </p>
      </div>
      <ErrorBanner message={error} />
      {editable && batch.paysYou && <Notice>This batch pays you too, so someone else in finance must download its bank file and mark it as paid.</Notice>}

      <Card>
        <ul className="divide-y divide-slate-100">
          {batch.payouts.map((p) => (
            <li key={p.id} className="px-5 py-4">
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <span className="font-medium text-slate-900">
                  {p.user.name}
                  {p.user.employeeCode && <span className="ml-2 font-normal text-slate-500">{p.user.employeeCode}</span>}
                  {editable && byBankFile && batch.bankFiles && <BankDetailsNote at={p.bankDetailsAt} />}
                  {p.reference && <span className="ml-2 font-normal text-slate-500">reference {p.reference}</span>}
                </span>
                <span className="flex items-center gap-4">
                  {editable && batch.payouts.length > 1 && (
                    <button
                      className="text-red-600 hover:underline disabled:opacity-50"
                      disabled={busy}
                      aria-label={`Take ${p.user.name} out of this batch`}
                      onClick={() => void act(`/payouts/${p.id}`, { method: 'DELETE' })}
                    >
                      Take out
                    </button>
                  )}
                  <span className="font-medium tabular-nums text-slate-900">{money(p.amount, batch.currency)}</span>
                </span>
              </div>
              <ul className="mt-2 space-y-1 text-sm text-slate-600">
                {p.expenses.map((e) => (
                  <li key={e.id} className="flex justify-between gap-3">
                    <Link href={`/expenses/${e.id}`} className="truncate hover:text-brand-700 hover:underline">
                      {e.merchant} <span className="text-xs text-slate-500">{day(e.expenseDate)}</span>
                    </Link>
                    <span className="tabular-nums">{money(e.amount, batch.currency)}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </Card>

      {((canMarkPaid && byBankFile) || batch.files.length > 0) && (
        <BankFileCard batch={batch} canDownload={canMarkPaid && byBankFile} onDownloaded={async () => show(await api<PaymentBatch>(`/payment-batches/${id}`))} />
      )}

      {canMarkPaid && (
        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Mark as paid</h2>
          <p className="mt-1 text-sm text-slate-600">Do this once the money has gone out.{batch.payouts.length > 1 && ' If one transfer failed, take that person out first.'}</p>
          <form method="post" onSubmit={markPaid} className="mt-4 space-y-4">
            <Field label="Payment reference" hint="For the whole batch, such as the bank's file reference." className="max-w-md">
              <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} required disabled={busy} />
            </Field>
            {batch.payouts.length > 1 && <details>
              <summary className="cursor-pointer text-sm font-medium text-brand-700">Add a separate reference for someone</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {batch.payouts.map((p) => (
                  <Field key={p.id} label={p.user.name}>
                    <Input value={own[p.id] ?? ''} onChange={(e) => setOwn({ ...own, [p.id]: e.target.value })} maxLength={120} disabled={busy} placeholder="Same as the batch" />
                  </Field>
                ))}
              </div>
            </details>}
            <Button type="submit" disabled={busy || !reference.trim()}>
              {busy ? 'Saving…' : 'Mark as paid'}
            </Button>
          </form>
        </Card>
      )}

      {editable && (
        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Change or cancel</h2>
          <form
            method="post"
            onSubmit={(e) => {
              e.preventDefault();
              // An overdue date can stay as it is; a new one must be today or later.
              void act('', { method: 'PATCH', body: { mode, payDate: payDate === batch.payDate ? undefined : payDate } });
            }}
            className="mt-4 flex flex-wrap items-end gap-3"
          >
            <Field label="Pay by">
              <Select value={mode} onChange={(e) => setMode(e.target.value as PayoutMode)} disabled={busy}>
                {Object.entries(PAYOUT_MODE_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </Select>
            </Field>
            <Field label="Expected payment date">
              <Input type="date" min={batch.payDate < todayIn(me.tenant.timezone) ? batch.payDate : todayIn(me.tenant.timezone)} value={payDate} onChange={(e) => setPayDate(e.target.value)} disabled={busy} required />
            </Field>
            <Button type="submit" variant="secondary" disabled={busy || (mode === batch.mode && payDate === batch.payDate)}>
              Save changes
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Cancel batch ${batch.number}? Its claims go back to the queue.`)) void act('/cancel', { method: 'POST' });
              }}
            >
              Cancel batch
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}

const WEEK = 7 * 24 * 60 * 60 * 1000;

/** Points out missing details, and recent changes, which are worth a call before sending money. */
function BankDetailsNote({ at }: { at: string | null }) {
  const [now] = useState(() => Date.now());
  if (at && now - new Date(at).getTime() > WEEK) return null;
  return (
    <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-xs font-normal text-amber-800">
      {at ? `bank details saved ${dateTime(at)}` : 'no bank details'}
    </span>
  );
}

const people = (b: PaymentBatch) => `${b.payouts.length} ${b.payouts.length === 1 ? 'person' : 'people'}`;
