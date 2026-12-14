'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { LoadMore } from '@/components/load-more';
import { ExpenseTable } from '@/components/expense-table';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, Notice, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import type { ExpenseListItem } from '@/lib/types';
import { useExpenseList } from '@/lib/use-expense-list';

/** The API takes this many claims at a time. */
const BATCH = 50;

interface Outcome {
  approved: number;
  failed: { id: string; what: string; reason: string }[];
}

const sumOf = (items: ExpenseListItem[]) => items.reduce((acc, e) => acc + Number(e.amount), 0);

export default function ApprovalsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Approvals />
    </Suspense>
  );
}

function Approvals() {
  const report = useSearchParams().get('report');
  const { me } = useSession();
  const list = useExpenseList(`view=approvals${report ? `&reportId=${encodeURIComponent(report)}` : ''}`);
  const { items, error, total } = list;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const allLoaded = !!items && items.length === total;
  const chosen = items?.filter((e) => selected.has(e.id)) ?? [];

  async function approveSelected(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setBulkError(null);
    const result: Outcome = { approved: 0, failed: [] };
    let answered = 0;
    try {
      for (let i = 0; i < chosen.length; i += BATCH) {
        const batch = chosen.slice(i, i + BATCH);
        const res = await api<{ approved: string[]; failed: { id: string; reason: string }[] }>('/expenses/bulk-approve', {
          body: { items: batch.map((c) => ({ id: c.id, submittedAt: c.submittedAt })), comment: comment.trim() || undefined },
        });
        answered += batch.length;
        result.approved += res.approved.length;
        for (const f of res.failed) {
          const c = batch.find((x) => x.id === f.id);
          result.failed.push({ ...f, what: c ? `${c.merchant}, ${money(c.amount, c.currency)}, ${c.user.name}` : f.id });
        }
      }
    } catch (err) {
      setBulkError(
        `${chosen.length - answered} of ${chosen.length} claims got no answer, and some may still be going through: ${errorMessage(err)}. Reload the page in a minute to see what is still waiting.`,
      );
    } finally {
      setOutcome(result.approved + result.failed.length > 0 ? result : null);
      setSelected(new Set());
      setComment('');
      setBusy(false);
      list.reload();
    }
  }

  return (
    <>
      <PageHeader
        title="Approvals"
        description={
          items?.length
            ? `${total} waiting for you${allLoaded ? `, ${money(sumOf(items), items[0].currency)} in total` : ''}. Open one to see its receipts, send it back or reject it, or tick several to approve them together.`
            : 'Expenses that are waiting for your decision.'
        }
      />
      <div className="space-y-4">
        {report && (
          <p className="text-sm text-slate-600">
            Only the claims in one expense report. <Link href={`/expense-reports/${encodeURIComponent(report)}`} className="text-brand-700 hover:underline">Open the report</Link> or{' '}
            <Link href="/approvals" onClick={() => setSelected(new Set())} className="text-brand-700 hover:underline">see everything that waits for you</Link>.
          </p>
        )}
        <ErrorBanner message={bulkError} />
        <ErrorBanner message={error} />
        {outcome && (
          <Notice>
            <p>
              {outcome.approved} approved{outcome.failed.length > 0 && `, ${outcome.failed.length} not approved:`}
            </p>
            {outcome.failed.length > 0 && (
              <ul className="mt-1 list-disc pl-5">
                {outcome.failed.map((f) => (
                  <li key={f.id}>
                    {f.what}: {f.reason}
                  </li>
                ))}
              </ul>
            )}
          </Notice>
        )}
        {/* Always shown, so ticking a claim never shifts the rows under the pointer. */}
        {!!items?.length && (
          <Card className="p-4">
            <form method="post" onSubmit={(e) => void approveSelected(e)} className="flex flex-wrap items-end gap-3">
              <Field label="Comment (optional, added to each claim)" className="min-w-64 flex-1">
                <Input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} disabled={busy} />
              </Field>
              <Button type="submit" disabled={busy || chosen.length === 0}>
                {busy ? 'Approving…' : chosen.length === 0 ? 'Approve selected' : `Approve ${chosen.length}, ${money(sumOf(chosen), chosen[0].currency)}`}
              </Button>
              <Button type="button" variant="secondary" disabled={busy || chosen.length === 0} onClick={() => setSelected(new Set())}>
                Clear
              </Button>
            </form>
          </Card>
        )}
        <Card>
          {!items ? !error && <Spinner /> : items.length === 0 ? <EmptyState title={report ? 'Nothing in this report waits for you' : 'You are all caught up'} /> : (
            <>
              <ExpenseTable items={items} showOwner approverId={me.id} selection={{ ids: selected, disabled: busy, onChange: setSelected }} />
              <LoadMore shown={items.length} total={total} busy={list.loadingMore || busy} error={list.moreError} onClick={() => void list.loadMore()} />
            </>
          )}
        </Card>
      </div>
    </>
  );
}
