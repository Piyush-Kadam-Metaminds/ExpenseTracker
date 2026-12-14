'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';
import { LoadMore } from '@/components/load-more';
import { PeriodPicker } from '@/components/period-picker';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, Notice, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { download } from '@/lib/download';
import { day, money } from '@/lib/format';
import { isPeriod, rangeOf, type Period, type Range } from '@/lib/period';
import type { GstCredit, GstIssue, GstReport } from '@/lib/types';

const PAGE = 50;
const CREDIT: Record<GstCredit, { label: string; note: string }> = {
  READY: { label: 'Complete', note: 'GSTIN, invoice number, amount and receipt are there' },
  CHECK: { label: 'To check', note: 'Something is missing or looks wrong' },
  NO_CREDIT: { label: 'No credit', note: 'In categories your company does not claim back' },
  NO_DETAILS: { label: 'No GST details', note: 'Approved claims without any GST, in categories your company claims back' },
};
const ISSUE: Record<GstIssue, string> = {
  CATEGORY: 'Category without GST credit',
  GSTIN: 'No supplier GSTIN',
  OWN_GSTIN: "Your own company's GSTIN as the supplier",
  INVOICE: 'No invoice number',
  TAX: 'No GST amount',
  RECEIPT: 'No receipt',
  OTHER_STATE: 'State tax of another state',
  REPEATED: 'Same invoice number on another claim',
};
const FORMAT = { xlsx: 'Excel', pdf: 'PDF', csv: 'CSV' } as const;

export default function GstPage() {
  return (
    <Suspense fallback={<Spinner />}>
      <Gst />
    </Suspense>
  );
}

function Gst() {
  const { me, has } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const asked = params.get('period');
  // Returns are filed for the month that ended.
  const period: Period = isPeriod(asked) ? asked : 'last-month';
  const range: Range = period === 'custom' ? { from: params.get('from') ?? '', to: params.get('to') ?? '' } : rangeOf(period, me.tenant.timezone, me.tenant.fiscalYearStartMonth);
  const complete = !!range.from && !!range.to;
  const wanted = params.get('credit');
  const credit: GstCredit = wanted && Object.hasOwn(CREDIT, wanted) ? (wanted as GstCredit) : 'CHECK';
  const dates = `from=${range.from}&to=${range.to}`;
  const query = `${dates}&credit=${credit}&limit=${PAGE}`;

  const [report, setReport] = useState<(GstReport & { query: string; credit: GstCredit }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const latest = useRef(query);
  latest.current = query;
  const usesGst = me.tenant.baseCurrency === 'INR';
  const allowed = usesGst && has('FINANCE', 'ADMIN', 'AUDITOR');

  useEffect(() => {
    if (!complete || !allowed) return;
    const left = new AbortController();
    setError(null);
    setMore({ busy: false, error: null });
    api<GstReport>(`/analytics/gst?${query}`, { signal: left.signal })
      .then((r) => setReport({ ...r, query, credit }))
      .catch((e: unknown) => !left.signal.aborted && setError(errorMessage(e)));
    return () => left.abort();
  }, [query, credit, complete, allowed, attempt]);

  async function loadMore() {
    if (!report || more.busy) return;
    setMore({ busy: true, error: null });
    try {
      const next = await api<GstReport>(`/analytics/gst?${query}&offset=${report.items.length}`);
      if (latest.current !== query) return;
      const known = new Set(report.items.map((i) => i.id));
      setReport({ ...next, query, credit, items: [...report.items, ...next.items.filter((i) => !known.has(i.id))] });
      setMore({ busy: false, error: null });
    } catch (e) {
      if (latest.current === query) setMore({ busy: false, error: errorMessage(e) });
    }
  }

  function go(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    router.push(`${pathname}?${next}`, { scroll: false });
  }

  if (!usesGst) return <EmptyState title="The GST report is only for companies that use rupees" />;
  if (!allowed) return <EmptyState title="Only finance, admins and auditors can see the GST report" />;
  const current = report?.query === query;
  const currency = report?.company.currency ?? me.tenant.baseCurrency;
  // Until the next list is there, the old one keeps its own heading.
  const shown = report?.credit ?? credit;
  const total = report?.totals.find((t) => t.credit === shown);

  return (
    <>
      <Link href="/analytics" className="text-sm text-slate-500 hover:text-slate-800">← Analytics</Link>
      <PageHeader title="GST input report" description="GST on approved claims, by expense date, for whoever files your return." action={complete && <Downloads dates={dates} />} />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <PeriodPicker period={period} range={range} onChange={go} />
      </div>
      <div className="space-y-6">
        <ErrorBanner message={error} />
        {error && <Button type="button" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>}
        {report && !report.company.gstin && (
          <Notice>
            Your company&apos;s GSTIN is not set, so CGST and SGST from other states are not marked.{' '}
            {has('ADMIN') ? <Link href="/admin/organization" className="underline">Add it on the Organization page</Link> : 'An admin can add it on the Organization page.'}
          </Notice>
        )}
        {!complete && <EmptyState title="Choose both dates" />}
        {complete && !report && !error && <Spinner />}
        {complete && report && (current || !error) && (
          <div aria-busy={!current} className={`space-y-6 transition-opacity ${current ? '' : 'opacity-50'}`}>
            <div role="group" aria-label="Which claims to list" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {report.totals.map((t) => {
                const chosen = t.credit === credit;
                return (
                  <button
                    key={t.credit}
                    type="button"
                    aria-pressed={chosen}
                    onClick={() => go({ credit: t.credit })}
                    className={`flex flex-col rounded-lg bg-white p-5 text-left shadow-sm ring-1 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 ${chosen ? 'ring-2 ring-brand-600' : 'ring-slate-200'}`}
                  >
                    <span className="block text-sm text-slate-600">{CREDIT[t.credit].label}</span>
                    <span className="mt-1 block text-2xl font-semibold tabular-nums text-slate-900">{money(t.credit === 'NO_DETAILS' ? t.amount : tax(t), currency)}</span>
                    <span className="mt-1 block text-xs text-slate-500">
                      {t.credit === 'NO_DETAILS' ? 'claimed in ' : 'GST in '}{t.count.toLocaleString('en-IN')} {t.count === 1 ? 'claim' : 'claims'}
                    </span>
                    <span className="mt-1 block text-xs text-slate-500">{CREDIT[t.credit].note}</span>
                  </button>
                );
              })}
            </div>
            <Card>
              <h2 className="px-4 pt-4 text-sm font-semibold text-slate-900">{CREDIT[shown].label}</h2>
              {total && shown !== 'NO_DETAILS' && total.count > 0 && (
                <p className="px-4 pt-1 text-sm text-slate-600">
                  CGST {money(total.cgst, currency)} · SGST or UTGST {money(total.sgst, currency)} · IGST {money(total.igst, currency)}
                </p>
              )}
              {report.items.length === 0 ? <EmptyState title="No claims here" /> : <Claims report={report} credit={shown} currency={currency} />}
              <LoadMore shown={report.items.length} total={total?.count ?? 0} busy={more.busy || !current} error={more.error} onClick={() => void loadMore()} />
            </Card>
            <p className="text-xs text-slate-500">
              Prepared from what people entered. &quot;Complete&quot; does not mean the credit is allowed: compare it with GSTR-2B, and check that each bill names your company and its GSTIN.
            </p>
          </div>
        )}
      </div>
    </>
  );
}

const tax = (t: { cgst: string; sgst: string; igst: string }) => Number(t.cgst) + Number(t.sgst) + Number(t.igst);

function Claims({ report, credit, currency }: { report: GstReport; credit: GstCredit; currency: string }) {
  const details = credit !== 'NO_DETAILS';
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead className="border-b border-slate-200 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-2">Date</th>
            <th className="px-4 py-2">Supplier</th>
            {details && <th className="px-4 py-2">Invoice</th>}
            <th className="px-4 py-2">Employee</th>
            <th className="px-4 py-2 text-right">Amount</th>
            {details && <th className="px-4 py-2 text-right">GST</th>}
            {details && credit !== 'READY' && <th className="px-4 py-2">To check</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {report.items.map((i) => (
            <tr key={i.id} className="align-top">
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{day(i.date)}</td>
              <td className="px-4 py-3">
                <Link href={`/expenses/${i.id}`} className="font-medium text-brand-700 hover:underline">{i.supplier}</Link>
                <span className="block text-xs text-slate-500">{i.supplierGstin ?? i.category}</span>
              </td>
              {details && <td className="whitespace-nowrap px-4 py-3 text-slate-600">{i.invoiceNumber ?? '—'}</td>}
              <td className="px-4 py-3 text-slate-600">{i.employee}</td>
              <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-900">{money(i.amount, currency)}</td>
              {details && <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-slate-900">{money(tax(i), currency)}</td>}
              {details && credit !== 'READY' && <td className="px-4 py-3 text-slate-700">{i.issues.map((x) => <span key={x} className="block">{ISSUE[x]}</span>)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Downloads({ dates }: { dates: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [dates]);

  async function start(format: keyof typeof FORMAT) {
    if (busy) return;
    setBusy(`Preparing the GST input report as ${FORMAT[format]}…`);
    setError(null);
    try {
      const q = new URLSearchParams(dates);
      await download(`/analytics/gst.${format}?${dates}`, `gst-input-report-${q.get('from')}-to-${q.get('to')}.${format}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <div role="group" aria-label="Download" className="flex flex-wrap items-center gap-2">
        {(Object.keys(FORMAT) as (keyof typeof FORMAT)[]).map((f) => (
          <Button key={f} type="button" variant="secondary" className={busy ? 'opacity-50' : undefined} aria-disabled={busy !== null} aria-label={`Download as ${FORMAT[f]}`} onClick={() => void start(f)}>
            {FORMAT[f]}
          </Button>
        ))}
      </div>
      <p role="status" className="mt-1 text-xs text-slate-500">{busy ?? 'Every claim with GST details in these dates'}</p>
      {error && <p role="alert" className="mt-1 max-w-sm text-sm text-red-700">{error}</p>}
    </div>
  );
}
