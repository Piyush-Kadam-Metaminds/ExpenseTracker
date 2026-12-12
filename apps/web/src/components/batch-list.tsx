'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { day, money, PAYOUT_MODE_LABEL } from '@/lib/format';
import type { PaymentBatchListItem } from '@/lib/types';
import { BatchStatusBadge } from './batch-status';
import { LoadMore } from './load-more';
import { Card, EmptyState, ErrorBanner, Spinner } from './ui';

const PAGE = 50;
const page = (offset: number) => api<{ items: PaymentBatchListItem[]; total: number }>(`/payment-batches?limit=${PAGE}&offset=${offset}`);

export function BatchList() {
  const [items, setItems] = useState<PaymentBatchListItem[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    page(0)
      .then((r) => {
        if (!current) return;
        setItems(r.items);
        setTotal(r.total);
      })
      .catch((e: unknown) => current && setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, []);

  async function loadMore() {
    if (!items) return;
    setBusy(true);
    setError(null);
    try {
      const r = await page(items.length);
      const seen = new Set(items.map((b) => b.id));
      setItems([...items, ...r.items.filter((b) => !seen.has(b.id))]);
      setTotal(r.total);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!items) return error ? <ErrorBanner message={error} /> : <Spinner />;
  return (
    <Card>
      {items.length === 0 ? (
        <EmptyState title="No payment batches yet">Create one from the To pay tab.</EmptyState>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="px-4 py-3">Batch</th>
                  <th scope="col" className="px-4 py-3">Expected</th>
                  <th scope="col" className="px-4 py-3">Pay by</th>
                  <th scope="col" className="px-4 py-3 text-right">People</th>
                  <th scope="col" className="px-4 py-3 text-right">Total</th>
                  <th scope="col" className="px-4 py-3">Reference</th>
                  <th scope="col" className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link href={`/finance/batches/${b.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">
                        Batch {b.number}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">{day(b.payDate)}</td>
                    <td className="px-4 py-3 text-slate-600">{PAYOUT_MODE_LABEL[b.mode]}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-600">{b.people}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-slate-900">{money(b.total, b.currency)}</td>
                    <td className="px-4 py-3 text-slate-600">{b.reference ?? '—'}</td>
                    <td className="px-4 py-3">
                      <BatchStatusBadge status={b.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LoadMore shown={items.length} total={total} busy={busy} error={error} onClick={() => void loadMore()} />
        </>
      )}
    </Card>
  );
}
