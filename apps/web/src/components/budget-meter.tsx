import { money } from '@/lib/format';

/**
 * How much of a budget is used: paid, then approved but not yet paid. When it is over, the bar
 * grows past the limit, which stays marked. The figures beside it carry the same numbers.
 */
export function BudgetMeter({ allocated, spent, committed, currency }: { allocated: number; spent: number; committed: number; currency: string }) {
  const used = spent + committed;
  const full = Math.max(allocated, used);
  const width = (n: number) => `${(n / full) * 100}%`;
  const parts = [
    { label: 'Paid', value: spent, color: 'bg-brand-600' },
    { label: 'Approved, not paid', value: committed, color: 'bg-[#5db3a9]' },
  ].filter((p) => p.value > 0);
  return (
    <div
      role="img"
      aria-label={`${money(used, currency)} used of ${money(allocated, currency)}`}
      className="relative h-2 w-full"
    >
      <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-brand-100">
        {parts.map((p) => (
          <div key={p.label} className={p.color} style={{ width: width(p.value) }} title={`${p.label}: ${money(p.value, currency)}`} />
        ))}
      </div>
      {used > allocated && <div className="absolute -inset-y-1 w-0.5 bg-slate-900" style={{ left: width(allocated) }} title={`Limit: ${money(allocated, currency)}`} />}
    </div>
  );
}

export function BudgetLegend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-600" aria-label="What the bars show">
      {[
        ['bg-brand-600', 'Paid'],
        ['bg-[#5db3a9]', 'Approved, not paid'],
        ['bg-brand-100', 'Remaining'],
      ].map(([color, label]) => (
        <li key={label} className="flex items-center gap-1.5">
          <span aria-hidden className={`h-2.5 w-2.5 rounded-sm ${color}`} />
          {label}
        </li>
      ))}
    </ul>
  );
}
