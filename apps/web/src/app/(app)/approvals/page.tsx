'use client';

import { useEffect, useState } from 'react';
import { ExpenseTable } from '@/components/expense-table';
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import type { ExpenseListItem } from '@/lib/types';

export default function ApprovalsPage() {
  const [items, setItems] = useState<ExpenseListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ items: ExpenseListItem[] }>('/expenses?view=approvals')
      .then((r) => setItems(r.items))
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  const total = items?.reduce((sum, e) => sum + Number(e.amount), 0) ?? 0;
  return (
    <>
      <PageHeader
        title="Approvals"
        description={
          items?.length
            ? `${items.length} waiting for you, ${money(total, items[0].currency)} in total. Open one to approve, send back or reject.`
            : 'Expenses from your team that are waiting for your decision.'
        }
      />
      <ErrorBanner message={error} />
      <Card>
        {!items ? <Spinner /> : items.length === 0 ? <EmptyState title="You are all caught up" /> : <ExpenseTable items={items} showOwner />}
      </Card>
    </>
  );
}
