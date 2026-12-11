'use client';

import { useState } from 'react';
import { LoadMore } from '@/components/load-more';
import { ExpenseTable } from '@/components/expense-table';
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '@/components/ui';
import type { ExpenseStatus } from '@/lib/types';
import { useExpenseList } from '@/lib/use-expense-list';

const TABS: { status: ExpenseStatus; label: string }[] = [
  { status: 'APPROVED', label: 'Ready to pay' },
  { status: 'SCHEDULED', label: 'Scheduled' },
  { status: 'PAID', label: 'Paid' },
  { status: 'SUBMITTED', label: 'Awaiting approval' },
];

export default function FinancePage() {
  const [status, setStatus] = useState<ExpenseStatus>('APPROVED');
  const list = useExpenseList(`view=finance&status=${status}`);
  const { items, error } = list;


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
        {error ? null : !items ? <Spinner /> : items.length === 0 ? <EmptyState title="Nothing in this list" /> : (
          <>
            <ExpenseTable items={items} showOwner />
            <LoadMore shown={items.length} total={list.total} busy={list.loadingMore} error={list.moreError} onClick={() => void list.loadMore()} />
          </>
        )}
      </Card>
    </>
  );
}
