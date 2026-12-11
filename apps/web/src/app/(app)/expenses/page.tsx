'use client';

import { useEffect, useState } from 'react';
import { ExpenseTable } from '@/components/expense-table';
import { Card, EmptyState, ErrorBanner, LinkButton, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { STATUS_LABEL } from '@/lib/format';
import type { ExpenseListItem, ExpenseStatus } from '@/lib/types';

const FILTERS: (ExpenseStatus | 'ALL')[] = ['ALL', 'DRAFT', 'SENT_BACK', 'SUBMITTED', 'APPROVED', 'PAID', 'REJECTED'];

export default function MyExpensesPage() {
  const [filter, setFilter] = useState<ExpenseStatus | 'ALL'>('ALL');
  const [items, setItems] = useState<ExpenseListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setItems(null);
    setError(null);
    const qs = filter === 'ALL' ? '' : `&status=${filter}`;
    api<{ items: ExpenseListItem[] }>(`/expenses?view=mine${qs}`)
      .then((r) => current && setItems(r.items))
      .catch((e: unknown) => current && setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, [filter]);

  return (
    <>
      <PageHeader title="My expenses" description="Claims you have filed, newest first." action={<LinkButton href="/expenses/new">New expense</LinkButton>} />
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Filter by status">
        {FILTERS.map((f) => (
          <button
            key={f}
            role="tab"
            aria-selected={filter === f}
            onClick={() => setFilter(f)}
            className={`rounded-full px-3 py-1 text-xs font-medium ring-1 ring-inset ${
              filter === f ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50'
            }`}
          >
            {f === 'ALL' ? 'All' : STATUS_LABEL[f]}
          </button>
        ))}
      </div>
      <ErrorBanner message={error} />
      <Card>
        {error ? null : !items ? (
          <Spinner />
        ) : items.length === 0 ? (
          <EmptyState title="No expenses here yet">Use New expense to file your first claim.</EmptyState>
        ) : (
          <ExpenseTable items={items} />
        )}
      </Card>
    </>
  );
}
