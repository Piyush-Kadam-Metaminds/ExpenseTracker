'use client';

import Link from 'next/link';
import { useState } from 'react';
import { LoadMore } from '@/components/load-more';
import { useSession } from '@/components/session';
import { ExpenseTable } from '@/components/expense-table';
import { Card, EmptyState, ErrorBanner, LinkButton, Notice, PageHeader, Spinner } from '@/components/ui';
import { STATUS_LABEL } from '@/lib/format';
import type { ExpenseStatus } from '@/lib/types';
import { useExpenseList } from '@/lib/use-expense-list';

const FILTERS: (ExpenseStatus | 'ALL')[] = ['ALL', 'DRAFT', 'SENT_BACK', 'SUBMITTED', 'APPROVED', 'SCHEDULED', 'PAID', 'REJECTED'];

export default function MyExpensesPage() {
  const [filter, setFilter] = useState<ExpenseStatus | 'ALL'>('ALL');
  const { me, has } = useSession();
  const canFile = has('EMPLOYEE', 'MANAGER', 'FINANCE', 'ADMIN');
  const list = useExpenseList(filter === 'ALL' ? 'view=mine' : `view=mine&status=${filter}`);
  const { items, error } = list;

  return (
    <>
      <PageHeader title="My expenses" description="Claims you have filed, newest first." action={canFile ? <div className="flex flex-wrap gap-3"><LinkButton href="/expense-reports" variant="secondary">Expense reports</LinkButton><LinkButton href="/expenses/new">New expense</LinkButton></div> : undefined} />
      {me.needsBankDetails && (
        <div className="mb-4">
          <Notice>
            Your company pays claims straight to your bank account.{' '}
            <Link href="/account" className="font-medium underline">
              Add your bank details
            </Link>{' '}
            so finance can pay you.
          </Notice>
        </div>
      )}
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
          <EmptyState title="No expenses here yet">{canFile ? 'Use New expense to file your first claim.' : 'Your Auditor role can read every claim but not file one.'}</EmptyState>
        ) : (
          <>
            <ExpenseTable items={items} />
            <LoadMore shown={items.length} total={list.total} busy={list.loadingMore} error={list.moreError} onClick={() => void list.loadMore()} />
          </>
        )}
      </Card>
    </>
  );
}
