'use client';

import { useRouter } from 'next/navigation';
import { ExpenseForm } from '@/components/expense-form';
import { Card, PageHeader } from '@/components/ui';
import { api } from '@/lib/api';
import type { Expense } from '@/lib/types';

export default function NewExpensePage() {
  const router = useRouter();
  return (
    <>
      <PageHeader title="New expense" description="Saved as a draft. Submit it for approval from the next screen." />
      <Card className="max-w-3xl p-6">
        <ExpenseForm
          submitLabel="Save draft"
          withReceipt
          onCancel={() => router.push('/expenses')}
          onSubmit={async (values, receipt) => {
            const created = await api<Expense>('/expenses', { body: { ...values, description: values.description || undefined } });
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
