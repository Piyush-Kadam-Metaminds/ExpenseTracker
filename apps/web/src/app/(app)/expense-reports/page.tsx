'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { LoadMore } from '@/components/load-more';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { claimCount, reportDates, reportStatus } from '@/lib/expense-reports';
import { money } from '@/lib/format';
import type { ExpenseReport, ExpenseReportSummary } from '@/lib/types';

export default function ExpenseReportsPage() {
  const router = useRouter();
  const { has } = useSession();
  const canFile = has('EMPLOYEE', 'MANAGER', 'FINANCE', 'ADMIN');
  const [items, setItems] = useState<ExpenseReportSummary[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (offset: number) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ items: ExpenseReportSummary[]; total: number }>(`/expense-reports?offset=${offset}`);
      setItems((before) => [...(offset > 0 && before ? before.filter((b) => !r.items.some((i) => i.id === b.id)) : []), ...r.items]);
      setTotal(r.total);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => void load(0), [load]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const title = String(new FormData(e.currentTarget).get('title'));
    setBusy(true);
    setError(null);
    try {
      const { id } = await api<ExpenseReport>('/expense-reports', { body: { title } });
      router.push(`/expense-reports/${id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Expense reports" description="Claims that belong together, such as one trip or one month. You submit them in one go; each claim is still approved and paid on its own." />
      <div className="space-y-4">
        <ErrorBanner message={error} />
        {canFile && (
          <Card className="p-4">
            <form method="post" onSubmit={(e) => void create(e)} className="flex flex-wrap items-end gap-3">
              <Field label="New expense report" className="min-w-64 flex-1">
                <Input name="title" required maxLength={120} placeholder="e.g. Client visit to Pune, November" />
              </Field>
              <Button type="submit" disabled={busy}>Create</Button>
            </form>
          </Card>
        )}
        <Card>
          {!items ? !error && <Spinner /> : items.length === 0 ? (
            <EmptyState title="No expense reports yet">{canFile ? 'Give one a title above, then add claims to it.' : 'Your Auditor role can read claims but not file them.'}</EmptyState>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                    <tr>
                      <th scope="col" className="px-4 py-3">Report</th>
                      <th scope="col" className="px-4 py-3">Dates</th>
                      <th scope="col" className="px-4 py-3">Claims</th>
                      <th scope="col" className="px-4 py-3 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((r) => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="max-w-xs break-words px-4 py-3">
                          <Link href={`/expense-reports/${r.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">{r.title}</Link>
                        </td>
                        <td className="px-4 py-3 text-slate-600">{reportDates(r) ?? '–'}</td>
                        <td className="px-4 py-3 text-slate-600">{r.count === 0 ? 'None yet' : reportStatus(r)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-slate-900">
                          {money(r.total, r.currency)}
                          <span className="block text-xs font-normal text-slate-500">{claimCount(r.count)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <LoadMore shown={items.length} total={total} busy={busy} onClick={() => void load(items.length)} />
            </>
          )}
        </Card>
      </div>
    </>
  );
}
