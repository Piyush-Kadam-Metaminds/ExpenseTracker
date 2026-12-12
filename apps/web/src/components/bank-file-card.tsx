'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { dateTime, money } from '@/lib/format';
import type { PaymentBatch } from '@/lib/types';
import { useSession } from './session';
import { Button, Card, ErrorBanner } from './ui';

/** Downloads the file finance uploads to the bank, and lists earlier downloads. */
export function BankFileCard({ batch, canDownload, onDownloaded }: { batch: PaymentBatch; canDownload: boolean; onDownloaded: () => Promise<void> }) {
  const { has } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const file = await api<{ filename: string; content: string }>(`/payment-batches/${batch.id}/bank-file`, { method: 'POST' });
      const url = URL.createObjectURL(new Blob([file.content], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = file.filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      await onDownloaded();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Bank file</h2>
      {canDownload && (
        <>
          <p className="mt-1 text-sm text-slate-600">
            Upload this to your bank to pay everyone in the batch at once. Do not save it from a spreadsheet first: that can drop the zeros at the start of account numbers.
            It holds full account numbers, so delete it once the bank has it.
          </p>
          <div className="mt-4 space-y-4">
            <ErrorBanner message={error} />
            {batch.fileOutdated && (
              <div role="status" className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
                Something changed after the last download: the batch, someone&apos;s bank details or the layout. Do not upload the old file. Download it again.
              </div>
            )}
            <div className="flex flex-wrap items-center gap-4">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void download()}>
                {busy ? 'Preparing…' : 'Download bank file'}
              </Button>
              {has('ADMIN') && (
                <Link href="/admin/bank-file" className="text-sm text-brand-700 hover:underline">
                  Bank file layout
                </Link>
              )}
            </div>
          </div>
        </>
      )}
      {batch.files.length > 0 && (
        <ul className="mt-4 space-y-1 text-sm text-slate-600">
          {batch.files.map((f) => (
            <li key={f.id}>
              Downloaded{f.createdBy && ` by ${f.createdBy.name}`}, {dateTime(f.createdAt)}: {f.people} {f.people === 1 ? 'person' : 'people'}, {money(f.total, batch.currency)}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
