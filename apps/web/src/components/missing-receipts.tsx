'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import type { Company } from '@/lib/types';
import { Button, Card, ErrorBanner, Field, Input, Notice } from './ui';

/** Up to which amount people may give a reason instead of a lost receipt. */
export function MissingReceiptsCard({ currency }: { currency: string }) {
  const [limit, setLimit] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Company>('/company')
      .then((c) => setLimit(c.receiptDeclarationUpTo))
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || limit === null) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const { receiptDeclarationUpTo: saved } = await api<Company>('/company', { method: 'PATCH', body: { receiptDeclarationUpTo: Number(limit) } });
      setLimit(saved);
      setDone(Number(saved) > 0 ? `Saved. Claims that need a receipt can go without it, with a reason, up to ${money(saved, currency)}.` : 'Saved. Claims that need a receipt cannot go without it.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Lost receipts</h2>
      <p className="mt-1 text-sm text-slate-600">When a claim needs a receipt and it is lost, people can say why and submit it all the same, up to this amount. Whoever approves the claim sees the reason. This matters only above the amount from which a category asks for a receipt.</p>
      <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-4 space-y-4">
        <ErrorBanner message={error} />
        <div role="status">{done && <Notice>{done}</Notice>}</div>
        <Field label={`Up to (${currency})`} hint="0 means never." className="max-w-xs">
          <Input type="number" required min="0" max="999999999" step="0.01" inputMode="decimal" value={limit ?? ''} disabled={limit === null} onChange={(e) => { setLimit(e.target.value); setDone(null); }} />
        </Field>
        <Button type="submit" variant="secondary" aria-disabled={busy}>Save amount</Button>
      </form>
    </Card>
  );
}
