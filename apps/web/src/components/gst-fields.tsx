'use client';

import type { Expense } from '@/lib/types';
import { Field, Input } from './ui';

type Gst = Pick<Expense, 'supplierGstin' | 'invoiceNumber' | 'cgst' | 'sgst' | 'igst'>;

export const hasGst = (e: Gst) => !!e.supplierGstin || !!e.invoiceNumber || [e.cgst, e.sgst, e.igst].some((v) => Number(v) > 0);

/** What the tax invoice says. Read back with `gstFrom`. No maxLength: that would cut a pasted number without a word. */
export function GstFields({ initial }: { initial?: Gst }) {
  const tax = (value?: string) => (value && Number(value) > 0 ? value : undefined);
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field label="Supplier's GSTIN" hint="15 letters and digits, usually at the top of the bill.">
        <Input name="supplierGstin" autoCapitalize="characters" autoComplete="off" spellCheck={false} className="uppercase" defaultValue={initial?.supplierGstin ?? ''} />
      </Field>
      <Field label="Invoice number">
        <Input name="invoiceNumber" autoComplete="off" spellCheck={false} className="uppercase" defaultValue={initial?.invoiceNumber ?? ''} />
      </Field>
      <div className="grid gap-5 sm:col-span-2 sm:grid-cols-3">
        {([['cgst', 'CGST (INR)'], ['sgst', 'SGST or UTGST (INR)'], ['igst', 'IGST (INR)']] as const).map(([name, label]) => (
          <Field key={name} label={label}>
            <Input name={name} type="number" inputMode="decimal" min="0" max="10000000" step="0.01" defaultValue={tax(initial?.[name])} />
          </Field>
        ))}
      </div>
      <p className="text-xs text-slate-500 sm:col-span-2">The amount of the claim includes this GST. Enter it in INR, also when the bill is in another currency. A bill has either CGST and SGST, or only IGST.</p>
    </div>
  );
}

export interface GstValues {
  supplierGstin: string | null;
  invoiceNumber: string | null;
  cgst: number;
  sgst: number;
  igst: number;
}

export function gstFrom(f: FormData): GstValues {
  const text = (name: string) => String(f.get(name) ?? '').trim() || null;
  const tax = (name: string) => Number(f.get(name) || 0);
  return { supplierGstin: text('supplierGstin'), invoiceNumber: text('invoiceNumber'), cgst: tax('cgst'), sgst: tax('sgst'), igst: tax('igst') };
}
