'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { ExpenseForm } from '@/components/expense-form';
import { Card, Field, Input, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import type { Expense, ReceiptReading } from '@/lib/types';

export default function NewExpensePage() {
  return (
    <Suspense fallback={<Spinner />}>
      <NewExpense />
    </Suspense>
  );
}

/** Where reading the chosen receipt has got to. */
type Read = { state: 'none' } | { state: 'reading'; file: File } | { state: 'done'; file: File; reading: ReceiptReading } | { state: 'failed'; file: File; message: string };

function NewExpense() {
  const router = useRouter();
  const reportId = useSearchParams().get('report') ?? undefined;
  const back = reportId ? `/expense-reports/${reportId}` : '/expenses';
  const [canRead, setCanRead] = useState(false);
  const [read, setRead] = useState<Read>({ state: 'none' });
  // The form starts over only when a reading fills it in, so a failed one leaves what was typed.
  const [filled, setFilled] = useState<{ reading: ReceiptReading; n: number } | null>(null);
  const asked = useRef(0);

  useEffect(() => {
    api<{ enabled: boolean }>('/receipts/reading').then((r) => setCanRead(r.enabled), () => setCanRead(false));
  }, []);

  async function readReceipt(file: File | undefined) {
    // Cancelling the file picker keeps the receipt that was chosen.
    if (!file) return;
    const n = ++asked.current;
    setRead({ state: 'reading', file });
    const form = new FormData();
    form.append('file', file);
    try {
      const reading = await api<ReceiptReading>('/receipts/read', { body: form });
      if (n !== asked.current) return;
      setRead({ state: 'done', file, reading });
      setFilled({ reading, n });
    } catch (e) {
      if (n === asked.current) setRead({ state: 'failed', file, message: errorMessage(e) });
    }
  }

  const file = read.state === 'none' ? undefined : read.file;
  return (
    <>
      <PageHeader title="New expense" description="Saved as a draft. Submit it for approval from the next screen." />
      {canRead && (
        <Card className="mb-6 max-w-3xl p-6">
          <Field label="Start from a receipt" hint="A JPG or PNG photo, or a PDF of up to 5 pages. The claim below is filled in from it, in place of what you typed. HEIC photos are saved with the claim but not read.">
            <Input type="file" accept="image/jpeg,image/png,image/heic,application/pdf,.heic" disabled={read.state === 'reading'} onChange={(e) => void readReceipt(e.target.files?.[0])} />
          </Field>
          <div aria-live="polite" className="mt-3 text-sm">
            {read.state === 'reading' && <p className="text-slate-600">Reading the receipt…</p>}
            {read.state === 'failed' && <p className="text-amber-800">{read.message}</p>}
            {read.state === 'done' && <ReadingSummary reading={read.reading} />}
          </div>
        </Card>
      )}
      <Card className="max-w-3xl p-6">
        {/* Kept on the page while the receipt is read, so nothing typed is lost if it cannot be. */}
        <fieldset disabled={read.state === 'reading'} className="disabled:opacity-60">
          <ExpenseForm
            // A new reading starts the form over with what it says.
            key={filled?.n ?? 0}
            submitLabel="Save draft"
            withReceipt
            prefill={filled?.reading}
            receipt={file}
            reportId={reportId}
            onCancel={() => router.push(back)}
            onSubmit={async (values, receipt) => {
              const created = await api<Expense>('/expenses', { body: { ...values, description: values.description || undefined, reportId: values.reportId ?? undefined } });
              if (receipt) {
                const form = new FormData();
                form.append('file', receipt);
                try {
                  await api(`/expenses/${created.id}/receipts`, { body: form });
                } catch {
                  router.push(`/expenses/${created.id}?receiptFailed=1`);
                  return;
                }
              }
              router.push(`/expenses/${created.id}`);
            }}
          />
        </fieldset>
      </Card>
    </>
  );
}

/** What was read, so the person knows which fields came from the receipt. */
function ReadingSummary({ reading }: { reading: ReceiptReading }) {
  const filled = [reading.merchant && 'merchant', reading.expenseDate && 'date', reading.amount && 'amount', reading.categoryId && 'category', reading.description && 'description', (reading.supplierGstin || reading.invoiceNumber || reading.cgst || reading.sgst || reading.igst) && 'GST'].filter(Boolean);
  return (
    <div className="space-y-2">
      <p className="text-slate-700">
        {filled.length > 0 ? `Filled in from the receipt: ${filled.join(', ')}. Check the amount and date against the receipt itself, and fill in the rest.` : 'Nothing could be read from this receipt. Fill in the claim yourself; the receipt is still saved with it.'}
      </p>
      {reading.lineItems.length > 0 && (
        <details>
          <summary className="cursor-pointer text-slate-600">What the receipt lists ({reading.lineItems.length})</summary>
          <ul className="mt-2 space-y-1 text-slate-700">
            {reading.lineItems.map((item, i) => (
              <li key={i} className="flex justify-between gap-4">
                <span>{item.description}</span>
                {item.amount && <span className="tabular-nums">{reading.currency ? money(item.amount, reading.currency) : item.amount}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
