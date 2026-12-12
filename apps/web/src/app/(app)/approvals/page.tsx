'use client';

import { LoadMore } from '@/components/load-more';
import { ExpenseTable } from '@/components/expense-table';
import { useSession } from '@/components/session';
import { Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '@/components/ui';
import { money } from '@/lib/format';
import { useExpenseList } from '@/lib/use-expense-list';

export default function ApprovalsPage() {
  const { me } = useSession();
  const list = useExpenseList('view=approvals');
  const { items, error, total } = list;
  const allLoaded = !!items && items.length === total;
  const sum = items?.reduce((acc, e) => acc + Number(e.amount), 0) ?? 0;

  return (
    <>
      <PageHeader
        title="Approvals"
        description={
          items?.length
            ? `${total} waiting for you${allLoaded ? `, ${money(sum, items[0].currency)} in total` : ''}. Open one to approve, send back or reject.`
            : 'Expenses from your team that are waiting for your decision.'
        }
      />
      <ErrorBanner message={error} />
      <Card>
        {!items ? <Spinner /> : items.length === 0 ? <EmptyState title="You are all caught up" /> : (
          <>
            <ExpenseTable items={items} showOwner approverId={me.id} />
            <LoadMore shown={items.length} total={total} busy={list.loadingMore} error={list.moreError} onClick={() => void list.loadMore()} />
          </>
        )}
      </Card>
    </>
  );
}
