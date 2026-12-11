'use client';

import { useEffect, useState } from 'react';
import { ExpenseTable } from '@/components/expense-table';
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import type { ExpenseListItem, ExpenseStatus } from '@/lib/types';

const TABS: { status: ExpenseStatus; label: string }[] = [
  { status: 'APPROVED', label: 'Ready to pay' },
  { status: 'SCHEDULED', label: 'Scheduled' },
  { status: 'PAID', label: 'Paid' },
  { status: 'SUBMITTED', label: 'Awaiting approval' },
];

export default function FinancePage() {
  const [status, setStatus] = useState<ExpenseStatus>('APPROVED');
  const [items, setItems] = useState<ExpenseListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setItems(null);
    setError(null);
    api<{ items: ExpenseListItem[] }>(`/expenses?view=finance&status=${status}`)
      .then((r) => current && setItems(r.items))
      .catch((e: unknown) => current && setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [status]);

  return (
    <>
      <PageHeader title="Payouts" description="Approved claims to reimburse. Open one to schedule it or record the payment." />
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Filter by payout status">
        {TABS.map((t) => (
          <button
            key={t.status}
            role="tab"
            aria-selected={status === t.status}
            onClick={() => setStatus(t.status)}
            className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ${
              status === t.status ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <ErrorBanner message={error} />
      <Card>
        {error ? null : !items ? <Spinner /> : items.length === 0 ? <EmptyState title="Nothing in this list" /> : <ExpenseTable items={items} showOwner />}
      </Card>
    </>
  );
}
