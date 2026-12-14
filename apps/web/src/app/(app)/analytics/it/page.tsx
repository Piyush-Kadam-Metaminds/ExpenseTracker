'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { LoadMore } from '@/components/load-more';
import { PeriodPicker } from '@/components/period-picker';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { download } from '@/lib/download';
import { day, money } from '@/lib/format';
import { isPeriod, rangeOf, type Period, type Range } from '@/lib/period';
import type { HardwareItem, ItReport, ItSubscription } from '@/lib/types';

const PAGE = 50;
/** Renewals this close are pointed out. */
const SOON_DAYS = 30;

export default function ItPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <ItSpend />
    </Suspense>
  );
}

function ItSpend() {
  const { me, has } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const asked = params.get('period');
  const period: Period = isPeriod(asked) ? asked : 'fiscal-year';
  const range: Range = period === 'custom' ? { from: params.get('from') ?? '', to: params.get('to') ?? '' } : rangeOf(period, me.tenant.timezone, me.tenant.fiscalYearStartMonth);
  const complete = !!range.from && !!range.to;
  const dates = `from=${range.from}&to=${range.to}`;
  const [report, setReport] = useState<(ItReport & { dates: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const allowed = has('FINANCE', 'ADMIN', 'AUDITOR');

  useEffect(() => {
    if (!complete || !allowed) return;
    const left = new AbortController();
    setError(null);
    api<ItReport>(`/analytics/it?${dates}`, { signal: left.signal })
      .then((r) => setReport({ ...r, dates }))
      .catch((e: unknown) => !left.signal.aborted && setError(errorMessage(e)));
    return () => left.abort();
  }, [dates, complete, allowed, attempt]);

  function go(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    router.push(`${pathname}?${next}`, { scroll: false });
  }

  if (!allowed) return <EmptyState title="Only finance, admins and auditors can see the IT spend report" />;
  const current = report?.dates === dates;

  return (
    <>
      <Link href="/analytics" className="text-sm text-slate-500 hover:text-slate-800">← Analytics</Link>
      <PageHeader title="IT spend" description="Cloud bills, subscriptions and hardware, from what people filled in on approved claims." action={complete && <Download dates={dates} />} />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <PeriodPicker period={period} range={range} onChange={go} />
      </div>
      <div className="space-y-6">
        <ErrorBanner message={error} />
        {error && <Button type="button" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}
        {!complete && <EmptyState title="Choose both dates" />}
        {complete && !report && !error && <Spinner />}
        {complete && report && (current || !error) && (
          <div aria-busy={!current} className={`space-y-6 transition-opacity ${current ? '' : 'opacity-50'}`}>
            <Mapped report={report} dates={report.dates} />
            <Cloud report={report} />
            <Subscriptions report={report} />
            <Hardware key={report.dates} report={report} dates={report.dates} />
          </div>
        )}
      </div>
    </>
  );
}

const claims = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'claim' : 'claims'}`;
const monthName = (month: string) => new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

/** Rounded down, so one claim left out never reads as all of it. */
function Mapped({ report: { mapped, currency }, dates }: { report: ItReport; dates: string }) {
  if (mapped.count === 0) return null;
  const share = Number(mapped.total) > 0 ? Math.floor((Number(mapped.withBoth) / Number(mapped.total)) * 100) : 0;
  return (
    <Card className="p-5">
      <h2 className="text-sm text-slate-600">Cloud, software and hardware spend with both a department and a project</h2>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{mapped.without === 0 ? 100 : Math.min(share, 99)}%</p>
      <p className="mt-1 text-xs text-slate-500">
        {money(mapped.withBoth, currency)} of {money(mapped.total, currency)}, by expense date.
        {mapped.without > 0 && ` ${claims(mapped.without)} without one or the other.`} Counts the default categories for cloud, software, development tools and hardware.
      </p>
      {mapped.gaps.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm text-slate-600">
          {mapped.gaps.map((g) => (
            <li key={g.categoryId}>
              {g.category}:{' '}
              {g.noProject > 0 && <Link href={`/analytics?period=custom&${dates}&categoryId=${g.categoryId}&projectId=none`} className="text-brand-700 hover:underline">{g.noProject.toLocaleString('en-IN')} without a project</Link>}
              {g.noProject > 0 && g.noDepartment > 0 && ', '}
              {g.noDepartment > 0 && <Link href={`/analytics?period=custom&${dates}&categoryId=${g.categoryId}&departmentId=none`} className="text-brand-700 hover:underline">{g.noDepartment.toLocaleString('en-IN')} without a department</Link>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Cloud({ report: { cloud, currency, today } }: { report: ItReport }) {
  return (
    <Section title="Cloud" note={cloud.count > 0 ? `${money(cloud.total, currency)} in ${claims(cloud.count)}` : undefined} about="By the month each bill is for, in whole months, also when only part of a month is chosen. Bills without a billing month count in the month of their date.">
      {cloud.count === 0 ? <EmptyState title="No approved cloud bills for these months" /> : (
        <div className="grid gap-x-8 gap-y-6 p-4 lg:grid-cols-2">
          <Table caption="By provider" head={['Provider', 'Claims', 'Spend']}>
            {cloud.providers.map((p) => <Row key={p.name ?? ''} cells={[p.name ?? 'Not given', p.count.toLocaleString('en-IN'), money(p.total, currency)]} />)}
          </Table>
          <Table caption="By month" head={['Month', 'Against the month before', 'Spend']}>
            {cloud.months.map((m) => <Row key={m.month} cells={[monthName(m.month), m.month >= today.slice(0, 7) ? 'Not over yet' : change(m.change), money(m.total, currency)]} />)}
          </Table>
          {cloud.accounts.length > 0 && (
            <div className="lg:col-span-2">
              <Table caption="By account or subscription ID" head={['Account', 'Claims', 'Spend']}>
                {cloud.accounts.map((a) => (
                  <Row key={`${a.provider}|${a.account}`} cells={[<span key="a">{a.account} <span className="text-xs text-slate-500">{a.provider ?? 'No provider'}</span></span>, a.count.toLocaleString('en-IN'), money(a.total, currency)]} />
                ))}
              </Table>
              {cloud.otherAccounts > 0 && <p className="pt-2 text-xs text-slate-500">The spreadsheet has {cloud.otherAccounts.toLocaleString('en-IN')} more.</p>}
            </div>
          )}
        </div>
      )}
    </Section>
  );
}

function change(share: number | null): string {
  if (share === null) return '–';
  const percent = Math.round(share * 100);
  if (percent === 0) return 'About the same';
  return `${Math.abs(percent).toLocaleString('en-IN')}% ${percent > 0 ? 'more' : 'less'}`;
}

function Subscriptions({ report: { subscriptions: s, currency, today } }: { report: ItReport }) {
  return (
    <Section
      title="Subscriptions and licences"
      note={s.total > 0 ? `About ${money(s.yearly, currency)} a year` : undefined}
      about="As they stand today, whatever dates are chosen above: worked out from approved claims, with the last price and the last thing people said about each. What has probably stopped, or was bought once, is not here."
    >
      {s.total === 0 ? <EmptyState title="No subscriptions found">They appear here once approved software claims say how often they are billed or when they renew.</EmptyState> : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="border-y border-slate-200 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr>
                <th scope="col" className="px-4 py-2">Renews</th>
                <th scope="col" className="px-4 py-2">Subscription</th>
                <th scope="col" className="px-4 py-2">Department</th>
                <th scope="col" className="px-4 py-2 text-right">Seats</th>
                <th scope="col" className="px-4 py-2">Looked after by</th>
                <th scope="col" className="px-4 py-2 text-right">Last amount</th>
                <th scope="col" className="px-4 py-2 text-right">A year</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {s.items.map((i) => (
                <tr key={i.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-3 text-slate-700"><Renewal on={i.renewal} today={today} /></td>
                  <td className="px-4 py-3">
                    <Link href={`/expenses/${i.id}`} className="font-medium text-brand-700 hover:underline">{i.merchant}</Link>
                    {i.plan && <span className="block text-xs text-slate-500">{i.plan}</span>}
                  </td>
                  <td className="px-4 py-3 text-slate-600">{i.department ?? '–'}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-600">{i.seats ?? '–'}</td>
                  <td className="px-4 py-3 text-slate-600">{i.owner ?? '–'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-900">
                    {money(i.amount, currency)}
                    <span className="block text-xs text-slate-500">{[i.cycle, day(i.lastDate)].filter(Boolean).join(', ')}</span>
                    <span className="block text-xs text-slate-500">{claims(i.claims)}</span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-900">{i.yearly === null ? '–' : money(i.yearly, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="space-y-1 p-4 text-xs text-slate-500 empty:hidden">
        {s.total > s.items.length && <p>The first {s.items.length} of {s.total.toLocaleString('en-IN')}. The spreadsheet has all of them.</p>}
        {s.cutOff && <p>There are so many claims that only the latest were read.</p>}
        {s.withoutYearly > 0 && <p>The yearly cost leaves out {s.withoutYearly.toLocaleString('en-IN')} without a monthly, quarterly or yearly price.</p>}
        {s.unknown > 0 && <p>{claims(s.unknown)} for software and tools in the last year {s.unknown === 1 ? 'is' : 'are'} not counted here, because nothing says how often {s.unknown === 1 ? 'it is' : 'they are'} billed or when {s.unknown === 1 ? 'it renews' : 'they renew'}.</p>}
      </div>
    </Section>
  );
}

function Renewal({ on, today }: { on: ItSubscription['renewal']; today: string }) {
  if (!on) return <>Not known</>;
  const days = Math.round((Date.parse(on) - Date.parse(today)) / 86_400_000);
  const note = days < 0 ? 'Date passed, no new approved claim' : days === 0 ? 'Today' : days <= SOON_DAYS ? `In ${days} ${days === 1 ? 'day' : 'days'}` : null;
  return <>{day(on)}{note && <span className={`block text-xs font-medium ${days < 0 ? 'text-red-700' : 'text-amber-800'}`}>{note}</span>}</>;
}

/** Keyed by the dates, so its list starts again when they change. */
function Hardware({ report: { hardware: h, currency, today }, dates }: { report: ItReport; dates: string }) {
  const [items, setItems] = useState<HardwareItem[] | null>(null);
  const [more, setMore] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const left = useRef<AbortController | null>(null);

  async function load(from: HardwareItem[]) {
    const { signal } = left.current!;
    setMore({ busy: true, error: null });
    try {
      const next = await api<{ items: HardwareItem[] }>(`/analytics/it/hardware?${dates}&limit=${PAGE}&offset=${from.length}`, { signal });
      const known = new Set(from.map((i) => i.id));
      setItems([...from, ...next.items.filter((i) => !known.has(i.id))]);
      setMore({ busy: false, error: null });
    } catch (e) {
      if (!signal.aborted) setMore({ busy: false, error: errorMessage(e) });
    }
  }

  useEffect(() => {
    left.current = new AbortController();
    if (h.count > 0) void load([]);
    return () => left.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Section title="Hardware" note={h.count > 0 ? `${money(h.total, currency)} in ${claims(h.count)}` : undefined} about="By expense date.">
      {h.count === 0 ? <EmptyState title="No approved hardware claims in these dates" /> : (
        <>
          <p className="px-4 pt-3 text-sm text-slate-600">{h.kinds.map((k) => `${k.name ?? 'No sub-category'}: ${money(k.total, currency)}`).join(' · ')}</p>
          {h.untracked > 0 && <p className="px-4 pt-1 text-sm text-amber-800">{claims(h.untracked)} without an asset tag or serial number.</p>}
          {items && (
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="border-y border-slate-200 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  <tr>
                    <th scope="col" className="px-4 py-2">Date</th>
                    <th scope="col" className="px-4 py-2">Bought from</th>
                    <th scope="col" className="px-4 py-2">Asset tag and serial number</th>
                    <th scope="col" className="px-4 py-2">Assigned to</th>
                    <th scope="col" className="px-4 py-2">Warranty ends</th>
                    <th scope="col" className="px-4 py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((i) => (
                    <tr key={i.id} className="align-top">
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{day(i.date)}</td>
                      <td className="px-4 py-3">
                        <Link href={`/expenses/${i.id}`} className="font-medium text-brand-700 hover:underline">{i.merchant}</Link>
                        <span className="block text-xs text-slate-500">{[i.kind, i.department, i.project].filter(Boolean).join(', ')}</span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{i.assetTag ?? '–'}{i.serialNumber && <span className="block text-xs text-slate-500">{i.serialNumber}</span>}</td>
                      <td className="px-4 py-3 text-slate-600">{i.assignedTo ?? '–'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">{i.warrantyEnd ? <>{day(i.warrantyEnd)}{i.warrantyEnd < today && <span className="block text-xs text-slate-500">Ended</span>}</> : '–'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-900">{money(i.amount, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!items && !more.error && <Spinner />}
          <LoadMore shown={items?.length ?? 0} total={h.count} busy={more.busy} error={more.error} onClick={() => void load(items ?? [])} />
        </>
      )}
    </Section>
  );
}

function Section({ title, note, about, children }: { title: string; note?: string; about: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <Card>
        <div className="p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {note && <span className="text-sm font-medium tabular-nums text-slate-700">{note}</span>}
          </div>
          <p className="mt-1 text-xs text-slate-500">{about}</p>
        </div>
        {children}
      </Card>
    </section>
  );
}

/** The last column is an amount, the one before it lines up with it. */
function Table({ caption, head, children }: { caption: string; head: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="pb-2 text-left text-sm font-medium text-slate-700">{caption}</caption>
        <thead className="border-b border-slate-200 text-xs font-medium uppercase tracking-wide text-slate-500">
          <tr>{head.map((h, i) => <th key={h} scope="col" className={`py-2 ${i === 0 ? 'text-left' : 'pl-4 text-right'}`}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
    </div>
  );
}

function Row({ cells: [name, ...rest] }: { cells: ReactNode[] }) {
  return (
    <tr>
      <th scope="row" className="py-2 text-left font-normal text-slate-700">{name}</th>
      {rest.map((c, i) => <td key={i} className="whitespace-nowrap py-2 pl-4 text-right tabular-nums text-slate-900">{c}</td>)}
    </tr>
  );
}

function Download({ dates }: { dates: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [dates]);

  async function start() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const q = new URLSearchParams(dates);
      await download(`/analytics/it.xlsx?${dates}`, `it-spend-${q.get('from')}-to-${q.get('to')}.xlsx`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Button type="button" variant="secondary" className={busy ? 'opacity-50' : undefined} aria-disabled={busy} onClick={() => void start()}>Download Excel</Button>
      <p role="status" className="sr-only">{busy ? 'Preparing the spreadsheet…' : ''}</p>
      {error && <p role="alert" className="mt-1 max-w-sm text-sm text-red-700">{error}</p>}
    </div>
  );
}
