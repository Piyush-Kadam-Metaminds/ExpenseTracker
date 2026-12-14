'use client';

import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ExpenseForm } from '@/components/expense-form';
import { Breaches } from '@/components/breaches';
import { detailText } from '@/components/detail-fields';
import { GstFields, gstFrom, hasGst } from '@/components/gst-fields';
import { useSession } from '@/components/session';
import { Button, Card, ErrorBanner, Field, Input, Notice, Spinner, StatusBadge, Textarea } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { ACTION_LABEL, dateTime, day, money, OVER_EFFECT, PAYMENT_MODE_LABEL, PAYOUT_MODE_LABEL, STEP_STATUS_LABEL } from '@/lib/format';
import type { ApprovalStep, Expense } from '@/lib/types';

function ExpenseDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const receiptFailed = useSearchParams().get('receiptFailed') === '1';
  const { me, has } = useSession();
  const [expense, setExpense] = useState<Expense | null>(null);
  const [error, setError] = useState<string | null>(
    receiptFailed ? 'The expense was saved, but the receipt could not be uploaded. Try adding it again below.' : null,
  );
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setExpense(await api<Expense>(`/expenses/${id}`));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Runs an action, shows its error, and replaces the expense with the API's answer. */
  async function act(fn: () => Promise<Expense | void>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const updated = await fn();
      if (updated) setExpense(updated);
      else await load();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!expense) {
    return error ? <ErrorBanner message={error} /> : <Spinner />;
  }

  const p = expense.permissions;
  const isOwner = expense.user.id === me.id;
  const receiptNeeded = Number(expense.amount) > Number(expense.category.receiptRequiredAbove) && expense.receipts.length === 0;

  return (
    <div className="space-y-6">
      <div>
        <button
          type="button"
          onClick={() => (window.history.length > 1 ? router.back() : router.push(isOwner ? '/expenses' : '/'))}
          className="text-sm text-slate-500 hover:text-slate-800"
        >
          ← Back
        </button>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{expense.merchant}</h1>
          <StatusBadge status={expense.status} />
        </div>
        <p className="mt-1 text-sm text-slate-600">
          {money(expense.amount, expense.currency)} · {day(expense.expenseDate)} · filed by {isOwner ? 'you' : expense.user.name}
        </p>
      </div>

      <ErrorBanner message={error} />

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="p-6">
            {editing ? (
              <ExpenseForm
                initial={expense}
                submitLabel="Save changes"
                onCancel={() => setEditing(false)}
                onSubmit={async (values) => {
                  const updated = await api<Expense>(`/expenses/${expense.id}`, { method: 'PATCH', body: { ...values } });
                  setExpense(updated);
                  setEditing(false);
                }}
              />
            ) : (
              <>
                <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
                  <Detail label="Category">{expense.category.name}{expense.subcategory && ` · ${expense.subcategory.name}`}</Detail>
                  <Detail label="Amount">
                    {money(expense.amount, expense.currency)}
                    {expense.billedNote && <span className={`block text-xs ${expense.billedNote.look ? 'text-amber-800' : 'text-slate-500'}`}>{expense.billedNote.text}</span>}
                  </Detail>
                  <Detail label="Project">{expense.project ? `${expense.project.code} · ${expense.project.name}` : '—'}</Detail>
                  <Detail label="Department">{expense.department?.name ?? '—'}</Detail>
                  {expense.report && (
                    <Detail label="Expense report">
                      <Link href={`/expense-reports/${expense.report.id}`} className="text-brand-700 hover:underline">{expense.report.title}</Link>
                    </Detail>
                  )}
                  <Detail label="Paid with">{PAYMENT_MODE_LABEL[expense.paymentMode]}</Detail>
                  <Detail label="Billable">{expense.billable ? 'Yes' : 'No'}</Detail>
                  <Detail label={expense.status === 'SUBMITTED' ? 'Waiting on' : 'Approver'}>
                    {expense.awaitingRole === 'FINANCE' ? 'Finance team' : (expense.approver?.name ?? 'Your reporting manager')}
                    {expense.coveredBy && `, covered by ${expense.coveredBy.id === me.id ? 'you' : expense.coveredBy.name} until ${day(expense.coveredBy.until)}`}
                  </Detail>
                  {expense.batch && (
                    <Detail label={expense.status === 'PAID' ? 'Paid in' : 'Expected payment'}>
                      {expense.status !== 'PAID' && `${day(expense.batch.payDate)} by ${PAYOUT_MODE_LABEL[expense.batch.mode]}, `}
                      {has('FINANCE', 'ADMIN', 'AUDITOR') ? (
                        <Link href={`/finance/batches/${expense.batch.id}`} className="text-brand-700 hover:underline">
                          payment batch {expense.batch.number}
                        </Link>
                      ) : (
                        `payment batch ${expense.batch.number}`
                      )}
                    </Detail>
                  )}
                  {expense.paymentReference && <Detail label="Payment reference">{expense.paymentReference}</Detail>}
                  {expense.category.fields.filter((f) => expense.details[f.key] !== undefined).map((f) => (
                    <Detail key={f.key} label={f.label}>{detailText(f, expense.details[f.key])}</Detail>
                  ))}
                  <div className="sm:col-span-2">
                    <Detail label="Description">{expense.description || '—'}</Detail>
                  </div>
                </dl>
                {p.canEdit && (
                  <div className="mt-6 flex flex-wrap gap-3 border-t border-slate-100 pt-5">
                    <Button disabled={busy} onClick={() => void act(() => api<Expense>(`/expenses/${expense.id}/submit`, { method: 'POST' }))}>
                      Submit for approval
                    </Button>
                    <Button variant="secondary" disabled={busy} onClick={() => setEditing(true)}>
                      Edit
                    </Button>
                    {expense.status === 'DRAFT' && (
                      <Button
                        variant="danger"
                        disabled={busy}
                        onClick={() => {
                          if (!window.confirm('Delete this draft and its receipts? This cannot be undone.')) return;
                          void act(async () => {
                            await api(`/expenses/${expense.id}`, { method: 'DELETE' });
                            router.push('/expenses');
                          });
                        }}
                      >
                        Delete
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}
          </Card>

          {p.canEdit && receiptNeeded && !(expense.missingReceiptReason && p.canDeclareReceipt) && (
            <Notice>
              Attach a receipt before submitting: {expense.category.name} claims above{' '}
              {money(expense.category.receiptRequiredAbove, expense.currency)} need one.{p.canDeclareReceipt && ' If it is lost, say why under Receipts.'}
            </Notice>
          )}

          {p.canEdit && !editing && expense.missingDetails.length > 0 && (
            <Notice>Edit the claim before submitting. Still needed: {expense.missingDetails.join(', ')}.</Notice>
          )}

          {!editing && <Breaches items={expense.breaches} draft={p.canEdit} decided={!p.canEdit && expense.status !== 'SUBMITTED'} />}

          <Receipts expense={expense} busy={busy} act={act} />
          {!editing && <GstCard expense={expense} onSaved={setExpense} />}

          {expense.budgets.length > 0 && <BudgetEffect expense={expense} />}
          {p.canDecide && <ApproverActions expense={expense} busy={busy} act={act} />}
          {(p.canSchedule || p.canPay) && <FinanceActions expense={expense} busy={busy} act={act} />}
        </div>

        <div className="space-y-6">
        {expense.approvalSteps.length > 0 && <ApprovalChain steps={expense.approvalSteps} />}
        <Card className="h-fit p-6">
          <h2 className="text-sm font-semibold text-slate-900">History</h2>
          <ol className="mt-4 space-y-4">
            {expense.events.map((ev) => (
              <li key={ev.id} className="relative border-l-2 border-slate-200 pl-4">
                <p className="text-sm font-medium text-slate-900">{ACTION_LABEL[ev.action] ?? ev.action}</p>
                <p className="text-xs text-slate-500">
                  {ev.actor?.name ?? 'Automatic'} · {dateTime(ev.createdAt)}
                </p>
                {ev.comment && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{ev.comment}</p>}
              </li>
            ))}
          </ol>
        </Card>
        </div>
      </div>
    </div>
  );
}

const STEP_DOT: Record<string, string> = {
  APPROVED: 'bg-emerald-500',
  PENDING: 'bg-amber-500 ring-4 ring-amber-100',
  WAITING: 'bg-slate-300',
  SKIPPED: 'bg-white ring-1 ring-inset ring-slate-300',
  REJECTED: 'bg-red-500',
  SENT_BACK: 'bg-orange-500',
};

/** The approvers this claim goes through, in order, with where it stands now. */
function ApprovalChain({ steps }: { steps: ApprovalStep[] }) {
  return (
    <Card className="h-fit p-6">
      <h2 className="text-sm font-semibold text-slate-900">Approval path</h2>
      <ol className="mt-4 space-y-4">
        {steps.map((s) => {
          const standIn = s.decidedBy && s.approver && s.decidedBy.id !== s.approver.id ? `${s.decidedBy.name} for ${s.approver.name}` : null;
          const who = standIn ?? s.decidedBy?.name ?? s.approver?.name ?? (s.awaitingRole === 'FINANCE' ? 'Anyone in finance' : null);
          return (
            <li key={s.id} className={`flex gap-3 ${s.status === 'SKIPPED' ? 'opacity-60' : ''}`}>
              <span aria-hidden className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${STEP_DOT[s.status]}`} />
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">
                  {s.label}
                  {who && s.label !== who && <span className="font-normal text-slate-600"> · {who}</span>}
                </p>
                <p className="text-xs text-slate-500">
                  {STEP_STATUS_LABEL[s.status]}
                  {s.decidedAt && ` · ${dateTime(s.decidedAt)}`}
                  {s.status === 'PENDING' && s.pendingSince && ` since ${dateTime(s.pendingSince)}`}
                </p>
                {s.note && <p className="mt-1 text-sm text-slate-700">{s.note}</p>}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** Answers whether it worked. */
type Act = (fn: () => Promise<Expense | void>) => Promise<boolean>;

/** For a small claim whose receipt is lost: the reason goes with it instead. */
function MissingReceipt({ expense, busy, act, onDone }: { expense: Expense; busy: boolean; act: Act; onDone: (said: string) => void }) {
  const [open, setOpen] = useState(false);
  const declared = expense.missingReceiptReason;
  async function save(reason: string | null) {
    if (!(await act(() => api<Expense>(`/expenses/${expense.id}/missing-receipt`, { method: 'PUT', body: { reason } })))) return;
    setOpen(false);
    onDone(reason === null ? 'Taken back. The claim needs its receipt again.' : 'Saved. The claim can go without its receipt.');
  }
  if (!open) {
    return (
      <div className="mt-2 flex gap-4 text-sm">
        {expense.permissions.canDeclareReceipt && <button type="button" disabled={busy} className="text-brand-700 hover:underline disabled:opacity-50" onClick={() => setOpen(true)}>{declared ? 'Change the reason' : 'The receipt is lost'}</button>}
        {declared && <button type="button" disabled={busy} className="text-red-600 hover:underline disabled:opacity-50" onClick={() => void save(null)}>Take it back</button>}
      </div>
    );
  }
  return (
    <form
      method="post"
      className="mt-3 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save(String(new FormData(e.currentTarget).get('reason')));
      }}
    >
      <Field label="Why is there no receipt?" hint="Whoever approves the claim sees this.">
        <Input name="reason" required maxLength={300} autoFocus defaultValue={declared ?? ''} />
      </Field>
      <p className="text-sm text-slate-600">By saving this you declare that this amount was spent for work and that you cannot get the receipt again.</p>
      <div className="flex gap-3">
        <Button type="submit" disabled={busy}>Declare it missing</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => { setOpen(false); onDone(''); }}>Cancel</Button>
      </div>
    </form>
  );
}

function Receipts({ expense, busy, act }: { expense: Expense; busy: boolean; act: Act }) {
  const canEdit = expense.permissions.canEdit;
  const declared = expense.missingReceiptReason;
  const heading = useRef<HTMLHeadingElement>(null);
  const [said, setSaid] = useState('');
  if (!canEdit && expense.receipts.length === 0 && !declared) return null;

  async function upload(file: File) {
    const form = new FormData();
    form.append('file', file);
    await api(`/expenses/${expense.id}/receipts`, { body: form });
  }

  return (
    <Card className="p-6">
      <h2 ref={heading} tabIndex={-1} className="text-sm font-semibold text-slate-900 outline-none">Receipts</h2>
      <p role="status" className="text-sm text-slate-600">{said}</p>
      {expense.receipts.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">{declared ? <>Declared missing: {declared}</> : 'No receipts attached.'}</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {expense.receipts.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-4 py-2 text-sm">
              <a href={`/api/receipts/${r.id}/file`} target="_blank" rel="noopener" className="truncate font-medium text-brand-700 hover:underline">
                {r.fileName}
              </a>
              <span className="flex items-center gap-3 text-xs text-slate-500">
                {(r.sizeBytes / 1024).toFixed(0)} KB
                {canEdit && (
                  <button
                    disabled={busy}
                    className="text-red-600 hover:underline disabled:opacity-50"
                    onClick={() => void act(() => api(`/receipts/${r.id}`, { method: 'DELETE' }))}
                  >
                    Remove
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(expense.permissions.canDeclareReceipt || (canEdit && declared)) && <MissingReceipt
          expense={expense}
          busy={busy}
          act={act}
          onDone={(text) => {
            setSaid(text);
            // What was pressed is gone, so the keyboard goes on from here.
            heading.current?.focus();
          }}
        />}
      {canEdit && (
        <label className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-md bg-white px-3.5 py-2 text-sm font-medium text-slate-800 ring-1 ring-inset ring-slate-300 hover:bg-slate-50">
          Add receipt
          <input
            type="file"
            className="sr-only"
            accept="image/jpeg,image/png,image/heic,application/pdf,.heic"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void act(() => upload(file));
            }}
          />
        </label>
      )}
    </Card>
  );
}

/** GST from the bill. Finance can complete it once the claim is approved. */
function GstCard({ expense, onSaved }: { expense: Expense; onSaved: (e: Expense) => void }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const filled = hasGst(expense);
  const { canEditGst } = expense.permissions;
  if (!filled && !canEditGst) return null;

  function close() {
    setEditing(false);
    setError(null);
    // The form goes away, so the keyboard continues from the heading, as when the button goes.
    heading.current?.focus();
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(await api<Expense>(`/expenses/${expense.id}/gst`, { method: 'PUT', body: { ...gstFrom(new FormData(e.currentTarget)) } }));
      close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const tax = (label: string, value: string) => Number(value) > 0 && <Detail label={label}>{money(value, expense.currency)}</Detail>;
  return (
    <Card className="p-6">
      <div className="flex items-center justify-between gap-4">
        <h2 ref={heading} tabIndex={-1} className="text-sm font-semibold text-slate-900 outline-none">GST</h2>
        {canEditGst && !editing && (
          <Button variant="secondary" onClick={() => { setEditing(true); heading.current?.focus(); }}>
            {filled ? 'Change GST details' : 'Add GST details'}
          </Button>
        )}
      </div>
      {editing ? (
        <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-4 space-y-5">
          <p className="text-sm text-slate-600">Copy these from the receipt. The amount to pay stays the same, and the change is kept in the history.</p>
          <ErrorBanner message={error} />
          <GstFields initial={expense} />
          <div className="flex gap-3">
            <Button type="submit" aria-disabled={busy}>{busy ? 'Saving…' : 'Save GST details'}</Button>
            <Button type="button" variant="secondary" onClick={close}>Cancel</Button>
          </div>
        </form>
      ) : filled ? (
        <dl className="mt-4 grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
          <Detail label="Supplier's GSTIN">{expense.supplierGstin ?? '—'}</Detail>
          <Detail label="Invoice number">{expense.invoiceNumber ?? '—'}</Detail>
          {tax('CGST', expense.cgst)}
          {tax('SGST or UTGST', expense.sgst)}
          {tax('IGST', expense.igst)}
        </dl>
      ) : (
        <p className="mt-2 text-sm text-slate-500">None entered.</p>
      )}
    </Card>
  );
}

/** What approving this claim would leave in each budget it counts towards. */
function BudgetEffect({ expense }: { expense: Expense }) {
  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Effect on budgets</h2>
      <ul className="mt-3 divide-y divide-slate-100">
        {expense.budgets.map((b) => {
          const after = Number(b.remainingAfter);
          return (
            <li key={b.id} className="py-2 text-sm">
              <p className="font-medium text-slate-900">{b.name}</p>
              <p className="text-slate-600">
                {money(b.used, expense.currency)} of {money(b.allocated, expense.currency)} used. With this claim,{' '}
                {after < 0 ? (
                  <strong className="font-semibold text-red-700">over by {money(-after, expense.currency)}</strong>
                ) : (
                  `${money(after, expense.currency)} would be left`
                )}
                .{after < 0 && ` ${OVER_EFFECT[b.control]}`}
              </p>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function ApproverActions({ expense, busy, act }: { expense: Expense; busy: boolean; act: Act }) {
  const { me } = useSession();
  const [comment, setComment] = useState('');
  const post = (path: string) => () => api<Expense>(`/expenses/${expense.id}/${path}`, { body: { comment: comment.trim() || undefined } });

  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Your decision</h2>
      <p className="mt-1 text-sm text-slate-600">
        {expense.user.name} is asking for {money(expense.amount, expense.currency)}.
        {expense.approver && expense.approver.id !== me.id && ` You are deciding for ${expense.approver.name}.`}
      </p>
      <Field label="Comment" hint="Required to send back or reject." className="mt-4">
        <Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />
      </Field>
      <div className="mt-4 flex flex-wrap gap-3">
        <Button disabled={busy} onClick={() => void act(post('approve'))}>
          Approve
        </Button>
        <Button variant="secondary" disabled={busy || !comment.trim()} onClick={() => void act(post('send-back'))}>
          Send back for changes
        </Button>
        <Button variant="danger" disabled={busy || !comment.trim()} onClick={() => void act(post('reject'))}>
          Reject
        </Button>
      </div>
    </Card>
  );
}

function FinanceActions({ expense, busy, act }: { expense: Expense; busy: boolean; act: Act }) {
  const [reference, setReference] = useState('');
  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Payout</h2>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        {expense.permissions.canPay && (
          <>
            <Field label="Payment reference" hint="UTR, NEFT or cheque number." className="min-w-64 flex-1">
              <Input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
            </Field>
            <Button
              disabled={busy || !reference.trim()}
              onClick={() => void act(() => api<Expense>(`/expenses/${expense.id}/pay`, { body: { paymentReference: reference.trim() } }))}
            >
              Mark as paid
            </Button>
          </>
        )}
        {expense.permissions.canSchedule && (
          <Button variant="secondary" disabled={busy} onClick={() => void act(() => api<Expense>(`/expenses/${expense.id}/schedule`, { body: {} }))}>
            Schedule for payment
          </Button>
        )}
      </div>
    </Card>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap text-slate-900">{children}</dd>
    </div>
  );
}

export default function ExpenseDetailPage() {
  return (
    <Suspense>
      <ExpenseDetail />
    </Suspense>
  );
}
