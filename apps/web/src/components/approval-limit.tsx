'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { Company } from '@/lib/types';
import { Button, Card, ErrorBanner, Field, Input, Notice } from './ui';

/** How long an approval may wait before it is chased and moved up. Read-only for auditors. */
export function ApprovalLimitCard({ canEdit }: { canEdit: boolean }) {
  const [saved, setSaved] = useState<number | null>(null);
  const [hours, setHours] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Company>('/company')
      .then((c) => {
        setSaved(c.approvalSlaHours);
        setHours(String(c.approvalSlaHours));
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const c = await api<Company>('/company', { method: 'PATCH', body: { approvalSlaHours: Number(hours) } });
      setSaved(c.approvalSlaHours);
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <h2 className="text-base font-semibold text-slate-900">Reminders and escalation</h2>
      <p className="mt-1 text-sm text-slate-600">
        {saved === null
          ? 'Approvers are reminded, and late claims move up.'
          : `Approvers are reminded after ${saved / 2} hours. After ${saved} hours the claim moves to their manager, or to an admin. Finance steps stay with finance, and admins are told. Weekends and holidays count.`}
      </p>
      <div className="mt-4 space-y-4">
        <ErrorBanner message={error} />
        {done && <Notice>Saved. This applies to claims already waiting too. Each approver is reminded before a claim moves on from them.</Notice>}
      </div>
      {canEdit && saved !== null && (
        <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-2 flex flex-wrap items-end gap-3">
          <Field label="Hours before a claim moves up">
            <Input type="number" min={2} max={720} step={1} value={hours} onChange={(e) => setHours(e.target.value)} required />
          </Field>
          <Button type="submit" variant="secondary" disabled={busy || Number(hours) === saved}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </form>
      )}
    </Card>
  );
}
