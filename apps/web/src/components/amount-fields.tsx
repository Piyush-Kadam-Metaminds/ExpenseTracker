'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { money } from '@/lib/format';
import type { Expense } from '@/lib/types';
import { Field, Input, Select } from './ui';

/** Bills that people in an Indian IT company see most, before all the others. */
const COMMON = ['USD', 'EUR', 'GBP', 'AED', 'SGD', 'INR'];

export interface AmountValues {
  /** In the company's currency. Null when the day's rate decides. */
  amount: number | null;
  billed: { currency: string; amount: number } | null;
}

/** Rounded to the cent as the API does it. Plain numbers would now and then be a cent off. */
function convert(billed: number, rate: string): string {
  const [amount, unit] = [billed.toFixed(3), rate].map((n) => {
    const [whole, decimals = ''] = n.split('.');
    return { digits: BigInt(whole + decimals), decimals: decimals.length };
  });
  const one = BigInt(10) ** BigInt(amount.decimals + unit.decimals);
  const cents = (amount.digits * unit.digits * BigInt(200) + one) / (one * BigInt(2));
  return `${cents / BigInt(100)}.${String(cents % BigInt(100)).padStart(2, '0')}`;
}

const numberFrom = (f: FormData, name: string) => Number((f.get(name) as string | null) ?? '') || 0;

/** What the fields start with: a saved claim, or what a receipt says. */
export type AmountStart = Pick<Expense, 'amount' | 'billedAmount' | 'billedCurrency' | 'billedNote' | 'expenseDate' | 'dayRate'>;

/** What the fields say now. */
export function amountsFrom(f: FormData): AmountValues {
  const currency = f.get('currency') as string;
  if (!currency) return { amount: numberFrom(f, 'amount'), billed: null };
  return { amount: numberFrom(f, 'amount') || null, billed: { currency, amount: numberFrom(f, 'billedAmount') } };
}

/** The amount in the company's currency, as far as it is known: typed, or the bill's at the day's rate. */
export const baseAmount = (f: FormData) => numberFrom(f, 'amount') || numberFrom(f, 'converted');

/**
 * The bill's currency and amount. For another currency than the company's it shows what the bill comes to at
 * the rate of `date`, and lets the person enter what they paid instead.
 */
export function AmountFields({ base, date, initial, onRate }: { base: string; date: string; initial?: AmountStart; onRate: () => void }) {
  const [currency, setCurrency] = useState(initial?.billedCurrency ?? '');
  const [billed, setBilled] = useState(initial?.billedAmount ?? '');
  const [paid, setPaid] = useState(initial && (!initial.billedCurrency || !initial.billedNote?.byRate) ? initial.amount : '');
  // Undefined while it is being asked for.
  const [rate, setRate] = useState<string | null | undefined>(undefined);
  const names = useMemo(() => new Intl.DisplayNames('en', { type: 'currency' }), []);
  const currencies = useMemo(() => Intl.supportedValuesOf('currency').filter((c) => c !== base && !COMMON.includes(c)), [base]);

  // The rate a claim has for this currency and day stays.
  const known = initial?.billedCurrency === currency && initial.expenseDate === date ? initial.dayRate : null;

  useEffect(() => {
    setRate(known ?? undefined);
    if (!currency || !date || known) return;
    let stale = false;
    api<{ rate: string | null }>(`/expenses/rate?currency=${currency}&date=${date}`)
      .then((r) => !stale && setRate(r.rate))
      .catch(() => !stale && setRate(null));
    return () => {
      stale = true;
    };
  }, [currency, date, known]);

  const converted = currency && rate && Number(billed) > 0 ? convert(Number(billed), rate) : '';
  // The spending rules look at the converted amount, which comes after the last key was pressed.
  useEffect(onRate, [converted, onRate]);

  const hint = !currency
    ? undefined
    : !date
      ? 'Choose the date to see the exchange rate.'
      : rate === undefined
        ? 'Looking up the exchange rate…'
        : rate === null
          ? 'There is no exchange rate for this day, so enter what your card or bank statement says.'
          : `From your card or bank statement. Leave it empty to use the day's rate${converted ? `: ${money(converted, base)}` : ''} (1 ${currency} = ${rate} ${base}, from central banks).`;

  const option = (c: string) => <option key={c} value={c}>{c} · {names.of(c)}</option>;
  return (
    <>
      <Field label="Currency on the bill">
        <Select
          name="currency"
          value={currency}
          onChange={(e) => {
            setCurrency(e.target.value);
            // What was typed was in another currency.
            if (!currency) setBilled(paid);
            else if (!e.target.value) setBilled('');
            setPaid('');
          }}
        >
          <option value="">{base} · {names.of(base)}</option>
          {COMMON.filter((c) => c !== base).map(option)}
          <optgroup label="All others">{currencies.map(option)}</optgroup>
        </Select>
      </Field>
      {currency && (
        <Field label={`Amount on the bill (${currency})`}>
          <Input name="billedAmount" type="number" inputMode="decimal" required min="0.001" max="10000000000" step="0.001" value={billed} onChange={(e) => setBilled(e.target.value)} />
        </Field>
      )}
      <Field
        label={currency ? `What you paid in ${base}${rate === null ? '' : ' (if you know it)'}` : `Amount (${base})`}
        hint={hint}
      >
        <Input name="amount" type="number" inputMode="decimal" required={!currency || rate === null} min="0.01" max="10000000" step="0.01" value={paid} onChange={(e) => setPaid(e.target.value)} />
      </Field>
      {/* The rate comes after the currency or date was chosen, and without one the amount is required. */}
      <p role="status" className="sr-only">{currency && rate ? `1 ${currency} = ${rate} ${base}` : currency && rate === null ? hint : ''}</p>
      <input type="hidden" name="converted" value={converted} />
    </>
  );
}
