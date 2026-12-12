'use client';

import { useState, type ReactNode } from 'react';
import { day, money, shortMoney } from '@/lib/format';
import type { SpendBreakdown, SpendPoint } from '@/lib/types';

/** The one colour every spend bar uses: all bars show the same thing, so colour carries no meaning. */
const BAR = 'bg-[#0d9488]';
const claims = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'claim' : 'claims'}`;

function Tooltip({ title, children, className, style }: { title: string; children: ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <div aria-hidden style={style} className={`pointer-events-none absolute z-10 max-w-64 rounded-md bg-white px-3 py-2 text-left text-xs shadow-lg ring-1 ring-slate-200 ${className}`}>
      <div className="text-slate-500">{title}</div>
      {children}
    </div>
  );
}

/** Round gridline values from zero to at least the largest bar. */
function ticksFor(max: number): number[] {
  if (max <= 0) return [0];
  const rough = max / 4;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * size).find((s) => s >= rough)!;
  const ticks = [0];
  while (ticks[ticks.length - 1] < max) ticks.push(ticks.length * step);
  return ticks;
}

const format = (options: Intl.DateTimeFormatOptions) => (iso: string) => new Intl.DateTimeFormat('en-IN', options).format(new Date(`${iso}T00:00:00`));
const dayTick = format({ day: 'numeric', month: 'short' });
const monthTick = format({ month: 'short' });
const monthYear = format({ month: 'short', year: '2-digit' });
const monthName = format({ month: 'long', year: 'numeric' });

/** Spend per day or month. Choosing a column narrows the page to its dates. */
export function SpendOverTime({ unit, points, currency, asTable, onPick }: { unit: 'day' | 'month'; points: SpendPoint[]; currency: string; asTable: boolean; onPick: (p: SpendPoint) => void }) {
  const [active, setActive] = useState<number | null>(null);
  const name = (p: SpendPoint) => (unit === 'day' ? day(p.from) : monthName(p.from));

  if (asTable) {
    return (
      <Table head={[unit === 'day' ? 'Day' : 'Month', 'Claims', 'Spend']}>
        {points.map((p) => (
          <Row key={p.from} name={name(p)} cells={[p.count.toLocaleString('en-IN'), money(p.total, currency)]} onPick={() => onPick(p)} />
        ))}
      </Table>
    );
  }

  const ticks = ticksFor(Math.max(...points.map((p) => Number(p.total))));
  const top = ticks[ticks.length - 1] || 1;
  // At most a dozen date labels, or four on a phone, so they never run into each other.
  const every = Math.ceil(points.length / 12);
  const everyOnPhone = every * Math.ceil(points.length / every / 4);
  const shown = active === null ? null : points[active];
  return (
    <div className="flex gap-2 text-xs tabular-nums text-slate-500">
      <div aria-hidden className="relative h-52 w-14 shrink-0">
        {ticks.map((t) => (
          <span key={t} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>{shortMoney(t, currency)}</span>
        ))}
      </div>
      <div className="min-w-0 flex-1">
        <div className="relative h-52">
          {ticks.map((t) => (
            <div key={t} aria-hidden className="absolute inset-x-0 border-t border-slate-200" style={{ bottom: `${(t / top) * 100}%` }} />
          ))}
          <div className="absolute inset-0 flex">
            {points.map((p, i) => (
              <button
                key={p.from}
                type="button"
                className="group flex h-full min-w-0 flex-1 items-end justify-center px-px focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-brand-600"
                aria-label={`${name(p)}: ${money(p.total, currency)}, ${claims(p.count)}`}
                onPointerEnter={() => setActive(i)}
                onPointerLeave={() => setActive(null)}
                onFocus={() => setActive(i)}
                onKeyDown={(e) => e.key === 'Escape' && setActive(null)}
                onBlur={() => setActive(null)}
                onClick={() => onPick(p)}
              >
                <span className={`w-full max-w-6 rounded-t ${BAR} group-hover:opacity-80`} style={{ height: `${(Number(p.total) / top) * 100}%`, minHeight: Number(p.total) > 0 ? 2 : 0 }} />
              </button>
            ))}
          </div>
          {shown && active !== null && (
            <Tooltip
              title={name(shown)}
              className="top-0 whitespace-nowrap"
              // Beside the column, on whichever side has more room.
              style={active < points.length / 2 ? { left: `calc(${((active + 1) / points.length) * 100}% + 4px)` } : { right: `calc(${((points.length - active) / points.length) * 100}% + 4px)` }}
            >
              <div className="text-sm font-semibold text-slate-900">{money(shown.total, currency)}</div>
              <div className="text-slate-600">{claims(shown.count)}</div>
            </Tooltip>
          )}
        </div>
        <div aria-hidden className="flex pt-2">
          {points.map((p, i) => (
            <span key={p.from} className="relative h-4 min-w-0 flex-1">
              {i % every === 0 && (
                <span className={`absolute left-1/2 -translate-x-1/2 whitespace-nowrap ${i % everyOnPhone === 0 ? '' : 'hidden sm:inline'}`}>
                  {unit === 'day' ? dayTick(p.from) : points.length > 12 ? monthYear(p.from) : monthTick(p.from)}
                </span>
              )}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The biggest groups as bars on one scale. Choosing one narrows the page to its claims. */
export function Ranked({ data, currency, asTable, onPick }: { data: SpendBreakdown; currency: string; asTable: boolean; onPick: (key: string) => void }) {
  const [active, setActive] = useState<string | null>(null);
  const total = Number(data.total);
  const share = (n: string) => (total > 0 ? `${((Number(n) / total) * 100).toFixed(1)}%` : '–');
  const rest = data.rest && { name: `${data.rest.groups.toLocaleString('en-IN')} more`, ...data.rest };

  if (asTable) {
    return (
      <Table head={['Name', 'Claims', 'Share', 'Spend']}>
        {data.top.map((l) => (
          <Row key={l.key} name={l.name} cells={[l.count.toLocaleString('en-IN'), share(l.total), money(l.total, currency)]} onPick={() => onPick(l.key)} />
        ))}
        {rest && <Row name={rest.name} cells={[rest.count.toLocaleString('en-IN'), share(rest.total), money(rest.total, currency)]} />}
      </Table>
    );
  }

  // Claims with no project, department or client can dwarf the rest, so they are listed without a bar.
  const bars = data.top.filter((l) => l.key !== 'none');
  const without = data.top.filter((l) => l.key === 'none');
  const max = Math.max(...bars.map((l) => Number(l.total)), 1);
  return (
    <ul className="-mx-2">
      {bars.map((l) => (
        <li key={l.key} className="relative">
          <button
            type="button"
            className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand-600"
            aria-label={`${l.name}: ${money(l.total, currency)}, ${claims(l.count)}, ${share(l.total)} of spend. Show only these`}
            onPointerEnter={() => setActive(l.key)}
            onPointerLeave={() => setActive(null)}
            onFocus={() => setActive(l.key)}
            onKeyDown={(e) => e.key === 'Escape' && setActive(null)}
            onBlur={() => setActive(null)}
            onClick={() => onPick(l.key)}
          >
            <span className="flex justify-between gap-4 text-sm">
              <span className="truncate text-slate-700">{l.name}</span>
              <span className="shrink-0 font-medium tabular-nums text-slate-900">{money(l.total, currency)}</span>
            </span>
            <span className={`mt-1 block h-2 rounded-r ${BAR}`} style={{ width: `${(Number(l.total) / max) * 100}%`, minWidth: 2 }} />
          </button>
          {active === l.key && (
            <Tooltip title={l.name} className="right-2 top-full -mt-1">
              <div className="text-sm font-semibold text-slate-900">{money(l.total, currency)}</div>
              <div className="text-slate-600">{claims(l.count)}, {share(l.total)} of spend</div>
            </Tooltip>
          )}
        </li>
      ))}
      {without.map((l) => (
        <li key={l.key}>
          <button
            type="button"
            className="flex w-full justify-between gap-4 rounded-md px-2 py-1.5 text-left text-sm text-slate-500 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-brand-600"
            aria-label={`${l.name}: ${money(l.total, currency)}, ${claims(l.count)}, ${share(l.total)} of spend. Show only these`}
            onClick={() => onPick(l.key)}
          >
            <span>{l.name}</span>
            <span className="tabular-nums">{money(l.total, currency)}</span>
          </button>
        </li>
      ))}
      {rest && (
        <li className="flex justify-between gap-4 px-2 py-1.5 text-sm text-slate-500">
          <span>{rest.name}</span>
          <span className="tabular-nums">{money(rest.total, currency)}</span>
        </li>
      )}
    </ul>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="max-h-[28rem] overflow-auto">
      <table className="min-w-full text-sm">
        <thead className="text-xs text-slate-500">
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" className={`py-1.5 font-medium ${i === 0 ? 'text-left' : 'pl-4 text-right'}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
    </div>
  );
}

function Row({ name, cells, onPick }: { name: string; cells: string[]; onPick?: () => void }) {
  return (
    <tr>
      <th scope="row" className="py-1.5 text-left font-normal text-slate-700">
        {onPick ? <button type="button" className="text-left hover:text-brand-700 hover:underline" onClick={onPick}>{name}</button> : name}
      </th>
      {cells.map((c, i) => <td key={i} className="whitespace-nowrap py-1.5 pl-4 text-right tabular-nums text-slate-900">{c}</td>)}
    </tr>
  );
}
