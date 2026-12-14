'use client';

import { useState, type FormEvent } from 'react';
import { PERIOD_LABEL, type Period, type Range } from '@/lib/period';
import { Button, Input, Select } from './ui';

/** A choice of periods, or two dates. Reports what to change in the page's address. */
export function PeriodPicker({ period, range, onChange }: { period: Period; range: Range; onChange: (changes: Record<'period' | 'from' | 'to', string | null>) => void }) {
  return (
    <>
      <Select
        aria-label="Period"
        className="!w-auto"
        value={period}
        onChange={(e) => {
          const next = e.target.value as Period;
          onChange({ period: next, from: next === 'custom' ? range.from : null, to: next === 'custom' ? range.to : null });
        }}
      >
        {Object.entries(PERIOD_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </Select>
      {period === 'custom' && <Dates key={`${range.from} ${range.to}`} range={range} onChange={(r) => onChange({ period, from: r.from, to: r.to })} />}
    </>
  );
}

/** Changes nothing until Show is pressed: typing a year passes through years like 0002. */
function Dates({ range, onChange }: { range: Range; onChange: (range: Range) => void }) {
  const [error, setError] = useState<string | null>(null);
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const [from, to] = [String(form.get('from')), String(form.get('to'))];
    if (from > to) return setError('The first date must be on or before the second.');
    setError(null);
    onChange({ from, to });
  }
  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-wrap items-center gap-2">
      <Input type="date" name="from" aria-label="From" className="!w-auto" defaultValue={range.from} min="2000-01-01" max="2099-12-31" required />
      <Input type="date" name="to" aria-label="To" className="!w-auto" defaultValue={range.to} min="2000-01-01" max="2099-12-31" required />
      <Button type="submit" variant="secondary">Show</Button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </form>
  );
}
