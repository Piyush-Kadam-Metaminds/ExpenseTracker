'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { Company } from '@/lib/types';
import { Button, Card, ErrorBanner, Field, Input, Notice } from './ui';

/** The company's own GSTIN, which people also give to suppliers for a bill in the company's name. */
export function CompanyGstCard() {
  const [gstin, setGstin] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Company>('/company')
      .then((c) => setGstin(c.gstin ?? ''))
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || gstin === null) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const c = await api<Company>('/company', { method: 'PATCH', body: { gstin: gstin.trim() || null } });
      setGstin(c.gstin ?? '');
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Your company&apos;s GSTIN</h2>
      <p className="mt-1 text-sm text-slate-600">The GST report uses its state to mark CGST and SGST from other states, which usually cannot be claimed back.</p>
      <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-4 space-y-4">
        <ErrorBanner message={error} />
        <div role="status">{done && <Notice>{gstin ? 'GSTIN saved.' : 'GSTIN removed.'}</Notice>}</div>
        <Field label="GSTIN" className="max-w-xs">
          <Input value={gstin ?? ''} disabled={gstin === null} maxLength={15} autoCapitalize="characters" autoComplete="off" spellCheck={false} className="uppercase" onChange={(e) => { setGstin(e.target.value); setDone(false); }} />
        </Field>
        <Button type="submit" variant="secondary" aria-disabled={busy}>Save GSTIN</Button>
      </form>
    </Card>
  );
}
