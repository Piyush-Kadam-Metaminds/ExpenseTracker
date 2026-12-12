'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { BatchList } from '@/components/batch-list';
import { ExpenseTable } from '@/components/expense-table';
import { LoadMore } from '@/components/load-more';
import { PayQueueView } from '@/components/pay-queue';
import { useSession } from '@/components/session';
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '@/components/ui';
import type { ExpenseStatus } from '@/lib/types';
import { useExpenseList } from '@/lib/use-expense-list';

const TABS: { key: string; label: string; status?: ExpenseStatus }[] = [
  { key: 'queue', label: 'To pay' },
  { key: 'batches', label: 'Payment batches' },
  { key: 'approved', label: 'Approved claims', status: 'APPROVED' },
  { key: 'scheduled', label: 'Scheduled', status: 'SCHEDULED' },
  { key: 'paid', label: 'Paid', status: 'PAID' },
  { key: 'awaiting', label: 'Awaiting approval', status: 'SUBMITTED' },
];

function Payouts() {
  const { has } = useSession();
  const router = useRouter();
  // In the address, so Back from a batch or a claim returns to the same tab.
  const key = useSearchParams().get('tab');
  const tab = TABS.find((t) => t.key === key) ?? TABS[0];

  return (
    <>
      <PageHeader title="Payouts" description="Approved claims to reimburse. Pay people together in a batch, or open a claim to record its payment alone." />
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Payout lists">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab.key === t.key}
            onClick={() => router.replace(`/finance?tab=${t.key}`)}
            className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ${
              tab.key === t.key ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab.key === 'queue' ? <PayQueueView canPay={has('FINANCE', 'ADMIN')} /> : tab.key === 'batches' ? <BatchList /> : <Claims status={tab.status!} />}
    </>
  );
}

function Claims({ status }: { status: ExpenseStatus }) {
  const list = useExpenseList(`view=finance&status=${status}`);
  const { items, error } = list;
  return (
    <>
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

export default function FinancePage() {
  return (
    <Suspense>
      <Payouts />
    </Suspense>
  );
}
