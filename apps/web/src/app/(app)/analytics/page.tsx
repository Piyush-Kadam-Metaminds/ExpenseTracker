'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { BudgetLegend, BudgetMeter } from '@/components/budget-meter';
import { Ranked, SpendOverTime } from '@/components/charts';
import { LoadMore } from '@/components/load-more';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, Input, PageHeader, Select, Spinner, StatusBadge } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { day, money } from '@/lib/format';
import { isPeriod, PERIOD_LABEL, rangeOf, type Period, type Range } from '@/lib/period';
import type { AnalyticsClaim, Budget, Category, Department, Project, Spend, SpendDimension } from '@/lib/types';

const PAGE = 25;
/** The address holds the period and filters, so a view can be bookmarked and the Back button works. */
const FILTER: Record<SpendDimension, string> = { category: 'categoryId', department: 'departmentId', project: 'projectId', employee: 'userId', merchant: 'merchant', client: 'client' };
const TITLE: Record<SpendDimension, string> = {
  category: 'Categories',
  department: 'Departments',
  project: 'Projects',
  employee: 'Employees',
  merchant: 'Merchants',
  client: 'Billable to clients',
};
const IT_TITLE: Record<string, string> = { CLOUD: 'Cloud, by provider', SOFTWARE: 'Software, by vendor', HARDWARE: 'Hardware, by vendor' };

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Analytics />
    </Suspense>
  );
}

function Analytics() {
  const { me } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [spend, setSpend] = useState<Spend | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [budgets, setBudgets] = useState<{ query: string; items: Budget[]; total: number } | null>(null);
  const [refs, setRefs] = useState<{ category: Category[]; department: Department[]; project: Project[] }>({ category: [], department: [], project: [] });
  const [error, setError] = useState<string | null>(null);
  const [asTable, setAsTable] = useState(false);

  const asked = params.get('period');
  const period: Period = isPeriod(asked) ? asked : 'fiscal-year';
  const { timezone, fiscalYearStartMonth } = me.tenant;
  const range: Range = period === 'custom' ? { from: params.get('from') ?? '', to: params.get('to') ?? '' } : rangeOf(period, timezone, fiscalYearStartMonth);
  const complete = !!range.from && !!range.to;

  const query = useMemo(() => {
    const q = new URLSearchParams({ from: range.from, to: range.to });
    for (const name of Object.values(FILTER)) {
      const value = params.get(name);
      if (value !== null) q.set(name, value);
    }
    return q.toString();
  }, [params, range.from, range.to]);

  const go = useCallback(
    (changes: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      for (const [name, value] of Object.entries(changes)) {
        if (value === null || value === '') next.delete(name);
        else next.set(name, value);
      }
      router.push(`${pathname}?${next}`, { scroll: false });
    },
    [params, pathname, router],
  );
  const filtered = (d: SpendDimension) => params.get(FILTER[d]);
  // The chosen bar usually disappears, so the keyboard continues from the filters, where the choice now shows.
  const filters = useRef<HTMLDivElement>(null);
  const narrow = (changes: Record<string, string>) => {
    go(changes);
    filters.current?.focus({ preventScroll: true });
  };
  const pick = (d: SpendDimension) => (key: string) => narrow({ [FILTER[d]]: key });

  useEffect(() => {
    Promise.all([api<Category[]>('/categories'), api<Department[]>('/departments'), api<Project[]>('/projects')])
      .then(([category, department, project]) => setRefs({ category, department, project }))
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    if (!complete) return;
    let current = true;
    // Questions nobody is waiting for any more give up their turn.
    const left = new AbortController();
    const { signal } = left;
    setError(null);
    api<Spend>(`/analytics/spend?${query}`, { signal })
      .then((s) => {
        if (!current) return;
        setSpend(s);
        setLoaded(query);
      })
      .catch((e: unknown) => current && setError(errorMessage(e)));
    if (me.seesBudgets) {
      api<{ items: Budget[]; total: number }>(`/analytics/budgets?${query}`, { signal })
        .then((b) => current && setBudgets({ query, ...b }))
        .catch((e: unknown) => current && setError(errorMessage(e)));
    }
    return () => {
      current = false;
      left.abort();
    };
  }, [query, complete, me.seesBudgets]);

  const who = spend && {
    org: 'Approved spend across the company',
    team: 'Approved spend by you, your team, and the departments and projects you run',
    own: 'Your approved spend',
  }[spend.scope];
  const dimensions = (Object.keys(FILTER) as SpendDimension[]).filter(
    (d) => spend && spend.by[d].top.length > 0 && filtered(d) === null && !(spend.scope === 'own' && d === 'employee'),
  );
  // Names for filters that have no list to choose from.
  const chips = (['employee', 'merchant', 'client'] as const).flatMap((d) => {
    const value = filtered(d);
    if (value === null) return [];
    const name = spend?.by[d].top.find((l) => l.key === value)?.name;
    return [{ d, label: { employee: 'Employee', merchant: 'Merchant', client: 'Client' }[d], name: name ?? (d === 'employee' ? 'one person' : value.replace(/^=/, '')) }];
  });
  const narrowed = Object.values(FILTER).some((name) => params.get(name) !== null);

  return (
    <>
      <PageHeader
        title="Analytics"
        description={`${who ?? 'Approved spend'}, by expense date. Choose any bar to see only its claims.`}
        action={complete && <Downloads query={query} />}
      />

      <div ref={filters} tabIndex={-1} role="group" aria-label="Period and filters" className="mb-6 flex flex-wrap items-center gap-2 outline-none">
        <Select
          aria-label="Period"
          className="!w-auto"
          value={period}
          onChange={(e) => {
            const next = e.target.value as Period;
            go({ period: next, from: next === 'custom' ? range.from : null, to: next === 'custom' ? range.to : null });
          }}
        >
          {Object.entries(PERIOD_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </Select>
        {period === 'custom' && (
          <Dates key={`${range.from} ${range.to}`} range={range} onChange={(r) => go({ from: r.from, to: r.to })} />
        )}
        {(['category', 'department', 'project'] as const).map((d) => {
          const all = { category: 'All categories', department: 'All departments', project: 'All projects' }[d];
          const options = refs[d].map((r) => ({ id: r.id, name: d === 'project' ? `${(r as Project).code} ${r.name}` : r.name }));
          if (d !== 'category') options.push({ id: 'none', name: d === 'project' ? 'No project' : 'No department' });
          const value = filtered(d) ?? '';
          // One that is no longer offered, such as a closed project.
          if (value && !options.some((o) => o.id === value)) options.push({ id: value, name: spend?.by[d].top.find((l) => l.key === value)?.name ?? 'Selected' });
          return (
            <Select key={d} aria-label={TITLE[d]} className="!w-auto max-w-56" value={value} onChange={(e) => go({ [FILTER[d]]: e.target.value || null })}>
              <option value="">{all}</option>
              {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </Select>
          );
        })}
        {chips.map((c) => (
          <button
            key={c.d}
            type="button"
            className="inline-flex max-w-72 items-center gap-2 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800 ring-1 ring-inset ring-brand-100 hover:bg-brand-100"
            aria-label={`Stop showing only ${c.label.toLowerCase()} ${c.name}`}
            onClick={() => go({ [FILTER[c.d]]: null })}
          >
            <span className="truncate">{c.label}: {c.name}</span>
            <span aria-hidden>×</span>
          </button>
        ))}
        {narrowed && (
          <Button type="button" variant="ghost" onClick={() => go(Object.fromEntries(Object.values(FILTER).map((name) => [name, null])))}>
            Clear filters
          </Button>
        )}
        <label className="ml-auto flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600" checked={asTable} onChange={(e) => setAsTable(e.target.checked)} />
          Show as tables
        </label>
      </div>

      <div className="space-y-6">
        <ErrorBanner message={error} />
        <p role="status" className="sr-only">
          {spend && loaded === query && `${money(spend.total, spend.currency)} in ${spend.count.toLocaleString('en-IN')} claims`}
        </p>
        {!complete && <EmptyState title="Choose both dates" />}
        {complete && !spend && !error && <Spinner />}
        {complete && spend && (
          // The last figures stay in view, dimmed, while the next ones load.
          <div aria-busy={loaded !== query} className={`space-y-6 transition-opacity ${loaded !== query ? 'opacity-50' : ''}`}>
            <Figures spend={spend} />
            {spend.count === 0 ? (
              <Card><EmptyState title="No approved claims here">Choose a longer period or remove a filter.</EmptyState></Card>
            ) : (
              <>
                <Section title={spend.overTime.unit === 'day' ? 'Spend per day' : 'Spend per month'}>
                  <SpendOverTime {...spend.overTime} currency={spend.currency} asTable={asTable} onPick={(p) => narrow({ period: 'custom', from: p.from, to: p.to })} />
                </Section>
                <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
                  {dimensions.map((d) => (
                    <Section key={d} title={TITLE[d]}>
                      <Ranked data={spend.by[d]} currency={spend.currency} asTable={asTable} onPick={pick(d)} />
                    </Section>
                  ))}
                </div>
                {spend.it.length > 0 && filtered('merchant') === null && (
                  <section aria-labelledby="it-spend">
                    <h2 id="it-spend" className="mb-3 text-base font-semibold text-slate-900">IT spend</h2>
                    <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-3">
                      {spend.it.map((c) => (
                        <Section key={c.id} nested title={IT_TITLE[c.code] ?? c.name} note={money(c.vendors.total, spend.currency)}>
                          <Ranked data={c.vendors} currency={spend.currency} asTable={asTable} onPick={(key) => narrow({ categoryId: c.id, merchant: key })} />
                        </Section>
                      ))}
                    </div>
                  </section>
                )}
              </>
            )}
            {budgets && budgets.items.length > 0 && (
              <div aria-busy={budgets.query !== query} className={budgets.query !== query && loaded === query ? 'opacity-50' : ''}>
                <Budgets items={budgets.items} total={budgets.total} currency={spend.currency} />
              </div>
            )}
          </div>
        )}
        {complete && <Claims query={query} showEmployee={spend?.scope !== 'own'} />}
      </div>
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

function Section({ title, note, nested, children }: { title: string; note?: string; nested?: boolean; children: ReactNode }) {
  const Heading = nested ? 'h3' : 'h2';
  return (
    <Card className="p-5">
      <div className="mb-4 flex items-baseline justify-between gap-4">
        <Heading className="text-sm font-semibold text-slate-900">{title}</Heading>
        {note && <span className="text-sm text-slate-600">{note}</span>}
      </div>
      {children}
    </Card>
  );
}

function Figures({ spend }: { spend: Spend }) {
  const { total, previous, awaiting, times, currency, count } = spend;
  const before = Number(previous.total);
  const change = before > 0 ? Math.round(((Number(total) - before) / before) * 100) : null;
  const span = `${day(previous.from)} to ${day(previous.to)}`;
  const compared =
    change === null ? `Nothing from ${span}` : change === 0 ? `About the same as ${span}` : `${Math.abs(change).toLocaleString('en-IN')}% ${change > 0 ? 'more' : 'less'} than ${span}`;
  const claims = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'claim' : 'claims'}`;
  return (
    <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Figure label="Spend" value={money(total, currency)} notes={[claims(count), compared]} />
      <Figure label="Awaiting approval" value={money(awaiting.total, currency)} notes={[claims(awaiting.count), 'Not counted as spend yet']} />
      <Figure label="Typical time to approve" value={duration(times.approvalHours)} notes={[times.approvals === 0 ? 'Nothing approved yet' : `Half of ${claims(times.approvals)} were quicker`, 'From the last submission']} />
      <Figure label="Typical time to pay" value={duration(times.paymentHours)} notes={[times.payments === 0 ? 'Nothing paid yet' : `Half of ${claims(times.payments)} were quicker`, 'After approval, without corporate cards']} />
    </dl>
  );
}

function Figure({ label, value, notes }: { label: string; value: string; notes: string[] }) {
  return (
    <Card className="p-5">
      <dt className="text-sm text-slate-600">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">{value}</dd>
      {notes.map((n) => <dd key={n} className="mt-1 text-xs text-slate-500">{n}</dd>)}
    </Card>
  );
}

function duration(hours: number | null): string {
  if (hours === null) return '–';
  if (hours < 1) return 'Under an hour';
  const [n, unit] = hours < 48 ? [Math.round(hours), 'hour'] : [Math.round(hours / 24), 'day'];
  return `${n.toLocaleString('en-IN')} ${unit}${n === 1 ? '' : 's'}`;
}

function Budgets({ items, total, currency }: { items: Budget[]; total: number; currency: string }) {
  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <h2 className="text-sm font-semibold text-slate-900">Budget and actual</h2>
        <Link href="/budgets" className="text-sm text-brand-700 hover:underline">All budgets</Link>
      </div>
      <p className="mb-4 text-xs text-slate-500">{total > items.length ? `The ${items.length} fullest of ${total.toLocaleString('en-IN')} budgets` : 'Fullest first'}, each for its own full period. Employee, merchant and client filters do not apply here.</p>
      <ul className="space-y-4">
        {items.map((b) => {
          const used = Number(b.spent) + Number(b.committed);
          return (
            <li key={b.id}>
              <div className="mb-1.5 flex flex-wrap justify-between gap-x-4 text-sm">
                <span className="text-slate-700">{b.name} <span className="text-xs text-slate-500">{day(b.startDate)} to {day(b.endDate)}</span></span>
                <span className="tabular-nums text-slate-900">
                  <span className="font-medium">{money(used, currency)}</span> of {money(b.allocated, currency)}
                  {Number(b.remaining) < 0 && <span className="font-medium text-red-700"> (over by {money(-Number(b.remaining), currency)})</span>}
                </span>
              </div>
              <BudgetMeter allocated={Number(b.allocated)} spent={Number(b.spent)} committed={Number(b.committed)} currency={currency} />
            </li>
          );
        })}
      </ul>
      <div className="mt-4"><BudgetLegend /></div>
    </Card>
  );
}

/** The claims behind the figures above. */
function Claims({ query, showEmployee }: { query: string; showEmployee: boolean }) {
  const [list, setList] = useState<{ query: string; items: AnalyticsClaim[]; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback((offset: number, signal?: AbortSignal) => api<{ items: AnalyticsClaim[]; total: number }>(`/analytics/claims?${query}&limit=${PAGE}&offset=${offset}`, { signal }), [query]);

  useEffect(() => {
    let current = true;
    const left = new AbortController();
    setError(null);
    setBusy(false);
    load(0, left.signal)
      .then((r) => current && setList({ query, ...r }))
      .catch((e: unknown) => current && setError(errorMessage(e)));
    return () => {
      current = false;
      left.abort();
    };
  }, [load, query]);

  async function more() {
    if (!list) return;
    setBusy(true);
    setError(null);
    try {
      const r = await load(list.items.length);
      setList((now) => {
        // The filters changed while this was loading.
        if (!now || now.query !== query) return now;
        const seen = new Set(now.items.map((c) => c.id));
        return { query, total: r.total, items: [...now.items, ...r.items.filter((c) => !seen.has(c.id))] };
      });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (!list) return error ? <ErrorBanner message={error} /> : null;
  if (list.total === 0 && !error) return null;
  const stale = list.query !== query;
  return (
    <Card className={`overflow-hidden transition-opacity ${stale ? 'opacity-50' : ''}`}>
      <h2 className="px-4 pb-3 pt-5 text-sm font-semibold text-slate-900">{list.total.toLocaleString('en-IN')} {list.total === 1 ? 'claim' : 'claims'}</h2>
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th scope="col" className="px-4 py-3">Date</th>
              {showEmployee && <th scope="col" className="px-4 py-3">Employee</th>}
              <th scope="col" className="px-4 py-3">Merchant</th>
              <th scope="col" className="px-4 py-3">Category</th>
              <th scope="col" className="px-4 py-3">Department</th>
              <th scope="col" className="px-4 py-3 text-right">Amount</th>
              <th scope="col" className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.items.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50">
                <td className="whitespace-nowrap px-4 py-3 text-slate-600">{day(c.expenseDate)}</td>
                {showEmployee && <td className="px-4 py-3 text-slate-900">{c.employee}</td>}
                <td className="px-4 py-3">
                  {c.canOpen ? <Link href={`/expenses/${c.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">{c.merchant}</Link> : <span className="text-slate-900">{c.merchant}</span>}
                  {c.project && <span className="ml-2 text-xs text-slate-500">{c.project}</span>}
                </td>
                <td className="px-4 py-3 text-slate-600">{c.category}</td>
                <td className="px-4 py-3 text-slate-600">{c.department ?? '–'}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-slate-900">{money(c.amount, c.currency)}</td>
                <td className="px-4 py-3"><StatusBadge status={c.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore shown={list.items.length} total={list.total} onClick={() => void more()} busy={busy || stale} error={error} />
    </Card>
  );
}

const REPORT = {
  summary: { label: 'Spend summary', path: 'summary', formats: ['xlsx', 'pdf'] },
  expenses: { label: 'Expense register', path: 'claims', formats: ['xlsx', 'pdf', 'csv'] },
  reimbursements: { label: 'Reimbursement register', path: 'claims', formats: ['xlsx', 'pdf', 'csv'] },
} as const;
type Report = keyof typeof REPORT;
const FORMAT = { xlsx: 'Excel', pdf: 'PDF', csv: 'CSV' } as const;

/** The same slice as a file. */
function Downloads({ query }: { query: string }) {
  const [report, setReport] = useState<Report>('summary');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { label, path, formats } = REPORT[report];
  useEffect(() => setError(null), [query]);

  async function download(format: keyof typeof FORMAT) {
    if (busy) return;
    setBusy(`Preparing the ${label.toLowerCase()} as ${FORMAT[format]}…`);
    setError(null);
    try {
      const q = new URLSearchParams(query);
      if (report !== 'summary') q.set('report', report);
      const res = await fetch(`/api/analytics/${path}.${format}?${q}`, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
        throw new Error(body?.message ? [body.message].flat().join('. ') : `The download failed (${res.status})`);
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `${label.toLowerCase().replace(/ /g, '-')}-${q.get('from')}-to-${q.get('to')}.${format}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setError(`${label}: ${errorMessage(e)}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div role="group" aria-label="Download" className="flex flex-wrap items-center gap-2">
        <Select
          aria-label="Report to download"
          className="!w-auto"
          value={report}
          onChange={(e) => {
            setReport(e.target.value as Report);
            setError(null);
          }}
        >
          {Object.entries(REPORT).map(([key, r]) => <option key={key} value={key}>{r.label}</option>)}
        </Select>
        {formats.map((f) => (
          <Button key={f} type="button" variant="secondary" className={busy ? 'opacity-50' : undefined} aria-disabled={busy !== null} aria-label={`Download ${label.toLowerCase()} as ${FORMAT[f]}`} onClick={() => void download(f)}>
            {FORMAT[f]}
          </Button>
        ))}
      </div>
      <p role="status" className="mt-1 text-xs text-slate-500">
        {busy ?? { summary: 'The figures on this page', expenses: 'Approved claims, by expense date', reimbursements: 'Claims paid back to people, by payment date' }[report]}
      </p>
      <Link href="/account#reports" className="text-xs text-teal-700 hover:underline">Get reports by email every week or month</Link>
      {error && <p role="alert" className="mt-1 max-w-sm text-sm text-red-700">{error}</p>}
    </div>
  );
}
