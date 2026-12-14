'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { ExpenseForm } from '@/components/expense-form';
import { Card, PageHeader, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import type { Expense } from '@/lib/types';

export default function NewExpensePage() {
  return (
    <Suspense fallback={<Spinner />}>
      <NewExpense />
    </Suspense>
  );
}

function NewExpense() {
  const router = useRouter();
  const reportId = useSearchParams().get('report') ?? undefined;
  const back = reportId ? `/expense-reports/${reportId}` : '/expenses';
  return (
    <>
      <PageHeader title="New expense" description="Saved as a draft. Submit it for approval from the next screen." />
      <Card className="max-w-3xl p-6">
        <ExpenseForm
          submitLabel="Save draft"
          withReceipt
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
      </Card>
    </>
  );
}
