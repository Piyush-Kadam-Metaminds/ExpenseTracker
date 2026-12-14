'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { PAYMENT_MODE_LABEL, todayIn } from '@/lib/format';
import type { Category, Department, Expense, PaymentMode, Project } from '@/lib/types';
import { GstFields, gstFrom, hasGst, type GstValues } from './gst-fields';
import { useSession } from './session';
import { Button, ErrorBanner, Field, Input, Select, Spinner, Textarea } from './ui';

export interface ExpenseFormValues {
  expenseDate: string;
  merchant: string;
  description: string;
  amount: number;
  categoryId: string;
  departmentId: string | null;
  projectId: string | null;
  billable: boolean;
  paymentMode: PaymentMode;
  gst?: GstValues;
}

/** Create and edit form. `withReceipt` adds a file picker for the first receipt on create. */
export function ExpenseForm({
  initial,
  submitLabel,
  withReceipt = false,
  onSubmit,
  onCancel,
}: {
  initial?: Expense;
  submitLabel: string;
  withReceipt?: boolean;
  onSubmit: (values: ExpenseFormValues, receipt: File | null) => Promise<void>;
  onCancel?: () => void;
}) {
  const { me } = useSession();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usesGst = me.tenant.baseCurrency === 'INR';

  useEffect(() => {
    Promise.all([api<Category[]>('/categories'), api<Project[]>('/projects?includeInactive=true'), api<Department[]>('/departments')])
      .then(([c, p, d]) => {
        setCategories(c);
        setProjects(p);
        setDepartments(d);
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const file = f.get('receipt');
    setBusy(true);
    setError(null);
    try {
      await onSubmit(
        {
          expenseDate: String(f.get('expenseDate')),
          merchant: String(f.get('merchant')),
          description: String(f.get('description') ?? ''),
          amount: Number(f.get('amount')),
          categoryId: String(f.get('categoryId')),
          departmentId: (f.get('departmentId') as string) || null,
          projectId: (f.get('projectId') as string) || null,
          billable: f.get('billable') === 'on',
          paymentMode: f.get('paymentMode') as PaymentMode,
          gst: usesGst ? gstFrom(f) : undefined,
        },
        file instanceof File && file.size > 0 ? file : null,
      );
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  // Uncontrolled selects only apply defaultValue on first render, so wait for the options.
  if (!categories) return error ? <ErrorBanner message={error} /> : <Spinner />;
  const today = todayIn(me.tenant.timezone);

  return (
    <form method="post" onSubmit={(e) => void handle(e)} className="space-y-5">
      <ErrorBanner message={error} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Date">
          <Input name="expenseDate" type="date" required max={today} defaultValue={initial?.expenseDate ?? today} />
        </Field>
        <Field label={`Amount (${me.tenant.baseCurrency})`}>
          <Input name="amount" type="number" inputMode="decimal" required min="0.01" max="10000000" step="0.01" defaultValue={initial?.amount} />
        </Field>
        <Field label="Merchant">
          <Input name="merchant" required maxLength={120} placeholder="e.g. Uber, AWS, Croma" defaultValue={initial?.merchant} />
        </Field>
        <Field label="Category">
          <Select name="categoryId" required defaultValue={initial?.categoryId ?? ''}>
            <option value="" disabled>
              Choose a category
            </option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Project" hint="Needed for project and client costs.">
          <Select name="projectId" defaultValue={initial?.projectId ?? ''}>
            <option value="">No project</option>
            {projects.filter((p) => p.active || p.id === initial?.projectId).map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} · {p.name}
                {p.active ? '' : ' (closed)'}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Department">
          <Select name="departmentId" defaultValue={initial?.departmentId ?? me.department?.id ?? ''}>
            <option value="">None</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Paid with">
          <Select name="paymentMode" required defaultValue={initial?.paymentMode ?? 'UPI'}>
            {Object.entries(PAYMENT_MODE_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
          <input type="checkbox" name="billable" defaultChecked={initial?.billable} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
          Billable to the client
        </label>
      </div>
      <Field label="Description" hint="What was it for? Approvers read this.">
        <Textarea name="description" rows={3} maxLength={1000} defaultValue={initial?.description ?? ''} />
      </Field>
      {usesGst && (
        <details
          open={initial && hasGst(initial)}
          // The browser cannot show what is wrong with a field inside a closed section.
          onInvalidCapture={(e) => { e.currentTarget.open = true; }}
          className="rounded-md ring-1 ring-inset ring-slate-200">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700">GST on the bill <span className="font-normal text-slate-500">(optional; lets the company claim it back)</span></summary>
          <div className="px-4 pb-4 pt-1">
            <GstFields initial={initial} />
          </div>
        </details>
      )}
      {withReceipt && (
        <Field label="Receipt" hint="JPG, PNG, HEIC or PDF, up to 10 MB. You can add more later.">
          <Input name="receipt" type="file" accept="image/jpeg,image/png,image/heic,application/pdf,.heic" />
        </Field>
      )}
      <div className="flex gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
