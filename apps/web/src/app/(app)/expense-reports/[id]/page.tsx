'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ExpenseTable } from '@/components/expense-table';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, LinkButton, Spinner } from '@/components/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { claimCount, reportDates, reportStatus } from '@/lib/expense-reports';
import { money } from '@/lib/format';
import type { ExpenseListItem, ExpenseReport } from '@/lib/types';

interface Failed { id: string; merchant: string; reason: string }

export default function ExpenseReportPage() {
  const { id } = useParams<{ id: string }>();
  const path = `/expense-reports/${id}`;
  const router = useRouter();
  const { me } = useSession();
  const [report, setReport] = useState<ExpenseReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<Failed[]>([]);
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<'rename' | 'add' | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(() => api<ExpenseReport>(path).then(setReport, (e: unknown) => setError(errorMessage(e))), [path]);
  useEffect(() => void load(), [load]);

  /** Does it, shows the report as it is then, and says so. What was pressed may be gone, so the keyboard goes on from the title. */
  async function act(fn: () => Promise<ExpenseReport | void>, done: string | ((now: ExpenseReport) => string)) {
    setBusy(true);
    setError(null);
    setFailed([]);
    setSaid('');
    try {
      const updated = await fn();
      const now = updated ?? (await api<ExpenseReport>(path));
      setReport(now);
      setOpen(null);
      setSaid(typeof done === 'string' ? done : done(now));
      heading.current?.focus();
    } catch (e) {
      setError(errorMessage(e));
      if (e instanceof ApiError && Array.isArray(e.data.failed)) setFailed(e.data.failed as Failed[]);
      // It may have changed elsewhere, which is often why.
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (!report) return error ? <ErrorBanner message={error} /> : <Spinner />;

  const p = report.permissions;
  const mine = report.user.id === me.id;
  const unsent = report.items.filter(isOpen);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api(path, { method: 'DELETE' });
      router.push('/expense-reports');
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <button type="button" onClick={() => (window.history.length > 1 ? router.back() : router.push(mine ? '/expense-reports' : '/'))} className="text-sm text-slate-500 hover:text-slate-800">
          ← Back
        </button>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 ref={heading} tabIndex={-1} className="break-words text-2xl font-semibold tracking-tight text-slate-900 outline-none">{report.title}</h1>
            <p className="mt-1 text-sm text-slate-600">
              {[mine ? 'Your expense report' : `Expense report of ${report.user.name}`, reportDates(report), reportStatus(report)].filter(Boolean).join(' · ')}
            </p>
          </div>
          <p className="text-2xl font-semibold tabular-nums text-slate-900 sm:text-right">
            {money(report.total, report.currency)}
            <span className="block text-sm font-normal text-slate-500">{claimCount(report.count)}</span>
          </p>
        </div>
        {!report.complete && <p className="mt-2 text-sm text-slate-600">Shows the claims you may open. There can be others in this report.</p>}
      </div>

      <div className="space-y-3">
        <ErrorBanner message={error} />
        {failed.length > 0 && (
          <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
            {failed.map((f) => (
              <li key={f.id}>
                <Link href={`/expenses/${f.id}`} className="font-medium text-brand-700 hover:underline">{f.merchant}</Link>: {f.reason}
              </li>
            ))}
          </ul>
        )}
        <p role="status" className="text-sm text-slate-600">{said}</p>
      </div>

      {p.canEdit ? (
        <div className="flex flex-wrap gap-3">
          {p.canSubmit && (
            <Button disabled={busy} onClick={() => void act(() => api<ExpenseReport>(`${path}/submit`, { method: 'POST' }), (now) => `Submitted. ${claimCount(now.statuses.SUBMITTED ?? 0)} in this report ${now.statuses.SUBMITTED === 1 ? 'waits' : 'wait'} for approval.`)}>
              {busy ? 'One moment…' : `Submit ${claimCount(unsent.length)}, ${money(sumOf(unsent), report.currency)}`}
            </Button>
          )}
          <LinkButton href={`/expenses/new?report=${report.id}`} variant="secondary">New expense in this report</LinkButton>
          <Button variant="secondary" disabled={busy} aria-expanded={open === 'add'} onClick={() => setOpen(open === 'add' ? null : 'add')}>Add claims you have</Button>
          {p.canRename && <Button variant="secondary" disabled={busy} aria-expanded={open === 'rename'} onClick={() => setOpen(open === 'rename' ? null : 'rename')}>Change the title</Button>}
          {p.canDelete && <Button variant="secondary" disabled={busy} onClick={() => void remove()}>{report.count > 0 ? 'Delete the report, keep its claims' : 'Delete the report'}</Button>}
        </div>
      ) : (
        report.waitingForMe > 0 && <LinkButton href={`/approvals?report=${report.id}`}>{`Approve ${claimCount(report.waitingForMe)} in this report`}</LinkButton>
      )}

      {open === 'rename' && (
        <Card className="p-4">
          <form
            method="post"
            onSubmit={(e: FormEvent<HTMLFormElement>) => {
              e.preventDefault();
              const title = String(new FormData(e.currentTarget).get('title'));
              void act(() => api<ExpenseReport>(path, { method: 'PATCH', body: { title } }), 'Title saved.');
            }}
            className="flex flex-wrap items-end gap-3"
          >
            <Field label="Title" className="min-w-64 flex-1">
              <Input name="title" required maxLength={120} defaultValue={report.title} autoFocus />
            </Field>
            <Button type="submit" disabled={busy}>Save title</Button>
          </form>
        </Card>
      )}
      {open === 'add' && <AddClaims busy={busy} onAdd={(expenseIds) => void act(() => api<ExpenseReport>(`${path}/expenses`, { body: { expenseIds } }), `${claimCount(expenseIds.length)} added.`)} />}

      <Card>
        {report.items.length === 0 ? (
          <EmptyState title="No claims in this report yet">File a new expense in it, or add claims you have already.</EmptyState>
        ) : (
          <ExpenseTable
            items={report.items}
            inReport
            action={
              p.canEdit
                ? (e) =>
                    isOpen(e) && (
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Take ${e.merchant}, ${money(e.amount, e.currency)}, out of the report`}
                        onClick={() => void act(async () => { await api(`/expenses/${e.id}`, { method: 'PATCH', body: { reportId: null } }); }, `${e.merchant} taken out. The claim itself stays.`)}
                        className="text-sm text-brand-700 hover:underline disabled:opacity-50"
                      >
                        Take out
                      </button>
                    )
                : undefined
            }
          />
        )}
      </Card>
    </div>
  );
}

/** Not submitted, or sent back. */
const isOpen = (e: ExpenseListItem) => e.status === 'DRAFT' || e.status === 'SENT_BACK';
const sumOf = (items: ExpenseListItem[]) => items.reduce((sum, e) => sum + Number(e.amount), 0);

/** The person's own claims that are in no report and not submitted. */
function AddClaims({ busy, onAdd }: { busy: boolean; onAdd: (ids: string[]) => void }) {
  const [items, setItems] = useState<ExpenseListItem[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(() => {
    const list = (status: string) => api<{ items: ExpenseListItem[]; total: number }>(`/expenses?view=mine&reportId=none&status=${status}&limit=50`);
    Promise.all([list('SENT_BACK'), list('DRAFT')])
      .then((lists) => {
        setItems(lists.flatMap((l) => l.items));
        setMore(lists.some((l) => l.total > l.items.length));
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);
  return (
    <Card>
      <ErrorBanner message={error} />
      {!items ? !error && <Spinner /> : items.length === 0 ? (
        <EmptyState title="No claims to add">Only your drafts and sent-back claims that are in no report can be added.</EmptyState>
      ) : (
        <>
          <ExpenseTable items={items} selection={{ ids: selected, disabled: busy, onChange: setSelected }} />
          <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 p-4">
            <Button disabled={busy || selected.size === 0} onClick={() => onAdd([...selected])}>{selected.size === 0 ? 'Add selected' : `Add ${claimCount(selected.size)}`}</Button>
            {more && <p className="text-sm text-slate-600">Only your newest claims are listed. Add these first to see older ones.</p>}
          </div>
        </>
      )}
    </Card>
  );
}
