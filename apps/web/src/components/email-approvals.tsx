'use client';

import { useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { Company } from '@/lib/types';
import { Card, ErrorBanner, Notice } from './ui';

/** Whether approval emails carry an Approve link. Read-only for auditors. */
export function EmailApprovalsCard({ canEdit }: { canEdit: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Company>('/company')
      .then((c) => setOn(c.emailApprovals))
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  async function change(next: boolean) {
    // Ignored rather than disabled while saving, so the keyboard keeps its place.
    if (busy) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const c = await api<Company>('/company', { method: 'PATCH', body: { emailApprovals: next } });
      setOn(c.emailApprovals);
      setDone(c.emailApprovals ? 'On. New approval emails will carry an Approve link. Links from before it was turned off stay dead.' : 'Off. Links already sent have stopped working too.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <h2 className="text-base font-semibold text-slate-900">Approving from email</h2>
      <p className="mt-1 text-sm text-slate-600">
        Approval emails carry a link that approves that one claim without signing in. It works for 3 days. Anyone who has the email can use it, so turn this off if your approvers share mailboxes or forward mail.
      </p>
      <div className="mt-4 space-y-4">
        <ErrorBanner message={error} />
        <div role="status">{done && <Notice>{done}</Notice>}</div>
        {on !== null && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={on} disabled={!canEdit} onChange={(e) => void change(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
            Let approvers approve from their email
          </label>
        )}
      </div>
    </Card>
  );
}
