'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, errorMessage } from '@/lib/api';
import { PAYMENT_MODE_LABEL, todayIn, projectDays } from '@/lib/format';
import type { Breach, Category, Department, Details, Expense, ExpenseReportSummary, PaymentMode, Project, ReceiptReading, ReportRef } from '@/lib/types';
import { AmountFields, amountsFrom, baseAmount, type AmountStart, type AmountValues } from './amount-fields';
import { Breaches } from './breaches';
import { DetailFields, detailsFrom } from './detail-fields';
import { GstFields, gstFrom, hasGst, type GstValues } from './gst-fields';
import { useSession } from './session';
import { Button, ErrorBanner, Field, Input, Select, Spinner, Textarea } from './ui';

export interface ExpenseFormValues extends AmountValues {
  expenseDate: string;
  merchant: string;
  description: string;
  categoryId: string;
  subcategoryId: string | null;
  details: Details;
  departmentId: string | null;
  projectId: string | null;
  /** Left out when there is no report to choose. */
  reportId?: string | null;
  billable: boolean;
  paymentMode: PaymentMode;
  gst?: GstValues;
}

const projectOption = (p: Project) => <option key={p.id} value={p.id}>{p.code} · {p.name}{p.active ? '' : ' (closed)'}</option>;

/** Create and edit form. `withReceipt` adds a file picker for the first receipt on create, unless `receipt` was chosen already. */
export function ExpenseForm({
  initial,
  prefill,
  receipt,
  submitLabel,
  withReceipt = false,
  reportId,
  onSubmit,
  onCancel,
}: {
  initial?: Expense;
  /** What a receipt says, for a new claim. */
  prefill?: ReceiptReading;
  /** The receipt chosen before the form, saved with the claim. */
  receipt?: File;
  submitLabel: string;
  withReceipt?: boolean;
  /** The expense report a new claim starts in. */
  reportId?: string;
  onSubmit: (values: ExpenseFormValues, receipt: File | null) => Promise<void>;
  onCancel?: () => void;
}) {
  const { me } = useSession();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [reports, setReports] = useState<ReportRef[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [categoryId, setCategoryId] = useState(initial?.categoryId ?? prefill?.categoryId ?? '');
  const [date, setDate] = useState(initial?.expenseDate ?? prefill?.expenseDate ?? todayIn(me.tenant.timezone));
  const amounts = initial ?? (prefill && amountStart(prefill, me.tenant.baseCurrency));
  const gst = initial ?? (prefill && gstStart(prefill));
  // Starts as the category says, until the person decides.
  const [billable, setBillable] = useState<boolean | null>(initial?.billable ?? null);
  const category = categories?.find((c) => c.id === categoryId);
  const [projectId, setProjectId] = useState(initial?.projectId ?? '');
  const project = projects.find((p) => p.id === projectId);
  const choices = projects.filter((p) => p.active || p.id === initial?.projectId);
  const [mine, others] = [choices.filter((p) => p.mine), choices.filter((p) => !p.mine)];
  const usesGst = me.tenant.baseCurrency === 'INR';

  useEffect(() => {
    Promise.all([api<Category[]>('/categories?includeInactive=true'), api<Project[]>('/projects?includeInactive=true'), api<Department[]>('/departments'), reportsFor(initial?.report?.id ?? reportId)])
      .then(([c, p, d, r]) => {
        setReports(r);
        setCategories(c);
        setProjects(p);
        setDepartments(d);
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, [initial, reportId]);

  const form = useRef<HTMLFormElement>(null);
  const [breaches, setBreaches] = useState<Breach[]>([]);
  const [unchecked, setUnchecked] = useState(false);
  const checks = useRef<{ timer?: ReturnType<typeof setTimeout>; last: number }>({ last: 0 });
  const claimId = initial?.id;
  /** Asks which spending rules the claim breaks so far, shortly after the last change. */
  const recheck = useCallback(() => {
    const own = checks.current;
    clearTimeout(own.timer);
    // An answer to an earlier question is of no use any more.
    const asked = ++own.last;
    own.timer = setTimeout(() => {
      const show = (found: Breach[]) => {
        if (asked !== own.last) return;
        setBreaches(found);
        setUnchecked(false);
      };
      if (!form.current) return;
      const f = new FormData(form.current);
      const text = (name: string) => ((f.get(name) as string | null) ?? '').trim();
      const amount = baseAmount(f);
      if (!text('categoryId') || !text('expenseDate') || !(amount > 0)) return show([]);
      api<{ breaches: Breach[] }>('/expenses/check', {
        body: {
          id: claimId,
          expenseDate: text('expenseDate'),
          merchant: text('merchant'),
          amount,
          categoryId: text('categoryId'),
          subcategoryId: text('subcategoryId') || null,
          projectId: text('projectId') || null,
          details: detailsFrom(category?.fields ?? [], f),
        },
      })
        .then((r) => show(r.breaches))
        .catch((e: unknown) => {
          // What is wrong with a half-typed value is said on saving.
          if (e instanceof ApiError && e.status === 400) return show([]);
          if (asked === own.last) setUnchecked(true);
        });
    }, 500);
  }, [claimId, category]);
  // When the form opens and when the category brings other fields.
  useEffect(recheck, [recheck]);
  useEffect(() => () => clearTimeout(checks.current.timer), []);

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
          ...amountsFrom(f),
          categoryId,
          subcategoryId: (f.get('subcategoryId') as string) || null,
          details: detailsFrom(category?.fields ?? [], f),
          departmentId: (f.get('departmentId') as string) || null,
          projectId: (f.get('projectId') as string) || null,
          reportId: reports.length > 0 ? (f.get('reportId') as string) || null : undefined,
          billable: f.get('billable') === 'on',
          paymentMode: f.get('paymentMode') as PaymentMode,
          gst: usesGst ? gstFrom(f) : undefined,
        },
        file instanceof File && file.size > 0 ? file : (receipt ?? null),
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
    <form ref={form} method="post" onChange={recheck} onSubmit={(e) => void handle(e)} className="space-y-5">
      <ErrorBanner message={error} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Date">
          <Input name="expenseDate" type="date" required max={today} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <AmountFields base={me.tenant.baseCurrency} date={date} initial={amounts} onRate={recheck} />
        <Field label="Merchant">
          <Input name="merchant" required maxLength={120} placeholder="e.g. Uber, AWS, Croma" defaultValue={initial?.merchant ?? prefill?.merchant ?? undefined} />
        </Field>
        <Field label="Category">
          <Select name="categoryId" required value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="" disabled>
              Choose a category
            </option>
            {categories.filter((c) => c.active || c.id === initial?.categoryId).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.active ? '' : ' (no longer in use)'}
              </option>
            ))}
          </Select>
        </Field>
        <CategoryParts key={categoryId} category={category} initial={initial?.categoryId === categoryId ? initial : undefined} />
        <div>
          <Field label="Project" hint="Needed for project and client costs.">
            <Select name="projectId" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">No project</option>
              {mine.length > 0 && <optgroup label="Your projects">{mine.map(projectOption)}</optgroup>}
              {mine.length > 0 && others.length > 0 ? <optgroup label="Other projects">{others.map(projectOption)}</optgroup> : others.map(projectOption)}
            </Select>
          </Field>
          <p role="status" className="mt-1 text-xs text-amber-800">
            {project && date && ((project.startsOn && date < project.startsOn) || (project.endsOn && date > project.endsOn)) ? `The date is outside this project: ${projectDays(project)}. Check both.` : ''}
          </p>
        </div>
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
        {reports.length > 0 && (
          <Field label="Expense report" hint="Claims that belong together, such as one trip.">
            <Select name="reportId" defaultValue={initial ? (initial.report?.id ?? '') : (reportId ?? '')}>
              <option value="">None</option>
              {reports.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
            </Select>
          </Field>
        )}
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
          <input type="checkbox" name="billable" checked={billable ?? category?.billable ?? false} onChange={(e) => setBillable(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
          Billable to the client
        </label>
      </div>
      <Field label="Description" hint="What was it for? Approvers read this.">
        <Textarea name="description" rows={3} maxLength={1000} defaultValue={initial?.description ?? prefill?.description ?? ''} />
      </Field>
      {usesGst && (
        <details
          open={!!gst && hasGst(gst)}
          // The browser cannot show what is wrong with a field inside a closed section.
          onInvalidCapture={(e) => { e.currentTarget.open = true; }}
          className="rounded-md ring-1 ring-inset ring-slate-200">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700">GST on the bill <span className="font-normal text-slate-500">(optional; lets the company claim it back)</span></summary>
          <div className="px-4 pb-4 pt-1">
            <GstFields initial={gst} />
          </div>
        </details>
      )}
      {withReceipt && receipt && (
        <p className="text-sm text-slate-700">
          Receipt: <span className="font-medium">{receipt.name}</span>. It is saved with the claim.
        </p>
      )}
      {withReceipt && !receipt && (
        <Field label="Receipt" hint="JPG, PNG, HEIC or PDF, up to 10 MB. You can add more later.">
          <Input name="receipt" type="file" accept="image/jpeg,image/png,image/heic,application/pdf,.heic" />
        </Field>
      )}
      <div aria-live="polite">
        <Breaches items={breaches} draft />
        {unchecked && <p className="mt-2 text-sm text-slate-600">The spending rules could not be checked just now. They are checked again when you submit.</p>}
      </div>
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

/** A receipt's total in the company's currency is the amount; in another it is what the bill says, converted at the day's rate. */
function amountStart(r: ReceiptReading, base: string): AmountStart {
  const foreign = r.currency && r.currency !== base ? r.currency : null;
  return { amount: foreign ? '' : (r.amount ?? ''), billedAmount: foreign ? r.amount : null, billedCurrency: foreign, billedNote: null, expenseDate: r.expenseDate ?? '', dayRate: null };
}

const gstStart = (r: ReceiptReading) => ({ supplierGstin: r.supplierGstin, invoiceNumber: r.invoiceNumber, cgst: r.cgst ?? '0', sgst: r.sgst ?? '0', igst: r.igst ?? '0' });

/** The newest reports, and the one that is meant when it is older. Without an answer the form works all the same, and leaves the claim where it is. */
async function reportsFor(id?: string): Promise<ReportRef[]> {
  const items = await api<{ items: ExpenseReportSummary[] }>('/expense-reports?limit=100').then((r) => r.items, () => null);
  // Filing it outside the report that was asked for should not go unnoticed.
  if (!id || items?.some((r) => r.id === id)) return items ?? [];
  return [...(items ?? []), await api<ReportRef>(`/expense-reports/${id}`)];
}

/** What the chosen category asks for. Starts over when another one is chosen. */
function CategoryParts({ category, initial }: { category?: Category; initial?: Expense }) {
  if (!category) return null;
  const subcategories = category.subcategories.filter((s) => s.active || s.id === initial?.subcategory?.id);
  return (
    <>
      {subcategories.length > 0 && (
        <Field label="Sub-category">
          <Select name="subcategoryId" defaultValue={initial?.subcategory?.id ?? ''}>
            <option value="">None</option>
            {subcategories.map((s) => <option key={s.id} value={s.id}>{s.name}{s.active ? '' : ' (no longer in use)'}</option>)}
          </Select>
        </Field>
      )}
      <DetailFields fields={category.fields} initial={initial?.details} />
    </>
  );
}
