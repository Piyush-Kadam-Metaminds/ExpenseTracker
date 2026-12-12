'use client';

import { useEffect, useState } from 'react';
import { Button, Card, ErrorBanner, LinkButton, Notice, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { day, money, OVER_EFFECT } from '@/lib/format';
import type { ApprovalLinkView } from '@/lib/types';

/**
 * Where the Approve link in an email leads. It shows the claim and waits for a press: mail
 * scanners open links on their own, so opening this page must not approve anything.
 */
export default function ApproveFromEmailPage() {
  // Read after mounting: the part after the # never reaches the server.
  const [token, setToken] = useState<string | null>(null);
  const [view, setView] = useState<ApprovalLinkView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const read = () => setToken(window.location.hash.slice(1));
    read();
    // A second email's link opened in the same tab changes only the part after the #.
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  useEffect(() => {
    if (token === null) return;
    setView(null);
    setDone(false);
    setError(token ? null : 'This approval link is incomplete. Open it from the email again, or sign in.');
    if (!token) return;
    let stale = false;
    api<ApprovalLinkView>('/approval-links/view', { body: { token } })
      .then((v) => !stale && setView(v))
      .catch((e: unknown) => !stale && setError(errorMessage(e)));
    return () => {
      stale = true;
    };
  }, [token]);

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      await api('/approval-links/approve', { body: { token } });
      setDone(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const claim = view?.expense;
  return (
    <Card className="p-6 sm:p-8">
      <h1 className="text-xl font-semibold text-slate-900">{done ? 'Approved' : view ? 'Approve this expense?' : 'Approve an expense'}</h1>
      <div className="mt-4 space-y-4">
        <ErrorBanner message={error} />
        {!view && !error && <Spinner />}
        {view && claim && (
          <>
            {done && (
              <div role="status">
                <Notice>Your approval is recorded. You can close this page.</Notice>
              </div>
            )}
            <div>
              <p className="text-2xl font-semibold text-slate-900">{money(claim.amount, claim.currency)}</p>
              <p className="mt-1 text-sm text-slate-600">
                {claim.filedBy} at {claim.merchant}
              </p>
            </div>
            <dl className="divide-y divide-slate-100 text-sm">
              <Detail label="Date">{day(claim.expenseDate)}</Detail>
              <Detail label="Category">{claim.category}</Detail>
              {claim.department && <Detail label="Department">{claim.department}</Detail>}
              {claim.project && <Detail label="Project">{claim.project}</Detail>}
              {claim.description && <Detail label="Description">{claim.description}</Detail>}
              <Detail label="Receipts">{claim.receipts === 0 ? 'None attached' : `${claim.receipts} attached. Sign in to open them`}</Detail>
            </dl>
            {!done &&
              view.overBudget.map((b) => (
                <p key={b.name} className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
                  Over budget by {money(b.by, claim.currency)} ({b.name}). {OVER_EFFECT[b.control]}
                </p>
              ))}
            {!done && (
              <>
                <p className="text-sm text-slate-600">
                  You are approving as {view.approver}
                  {view.onBehalfOf && `, on behalf of ${view.onBehalfOf}`}.
                </p>
                <Button onClick={() => void approve()} disabled={busy} className="w-full">
                  {busy ? 'Approving…' : 'Approve'}
                </Button>
              </>
            )}
          </>
        )}
        {(view || error) && (
          <div className="text-center">
            <LinkButton variant="ghost" href={claim ? `/expenses/${claim.id}` : '/approvals'}>
              {claim && !done ? 'Sign in to see receipts, reject or send back' : 'Open in IT Expense Tracker'}
            </LinkButton>
          </div>
        )}
      </div>
    </Card>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-4 py-2">
      <dt className="w-28 shrink-0 text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-slate-900">{children}</dd>
    </div>
  );
}
