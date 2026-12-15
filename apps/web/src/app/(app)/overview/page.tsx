'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { BudgetMeter } from '@/components/budget-meter';
import { useSession } from '@/components/session';
import { Card, ErrorBanner, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { day, money, STATUS_LABEL } from '@/lib/format';
import type { Overview } from '@/lib/types';

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
/** Whole days since then, as people say it. */
function ago(iso: string | null): string {
  if (!iso) return '';
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? 'less than a day' : many(days, 'day', 'days');
}

export default function OverviewPage() {
  const { has } = useSession();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const allowed = has('ADMIN', 'FINANCE', 'AUDITOR');

  useEffect(() => {
    if (!allowed) return;
    api<Overview>('/overview')
      .then(setData)
      .catch((e: unknown) => setError(errorMessage(e)));
  }, [allowed]);

  if (!allowed) return <ErrorBanner message="Only finance, admins and auditors can open this page" />;
  if (!data) return error ? <ErrorBanner message={error} /> : <Spinner />;
  const { approvals, payouts, budgets, flagged, currency } = data;
  const alerts = budgets.over + budgets.near;

  return (
    <>
      <PageHeader title="Overview" description="What waits for someone in your company right now." />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Part
          title="Waiting for approval"
          figure={approvals.count}
          unit={approvals.count === 1 ? 'claim' : 'claims'}
          note={approvals.count === 0 ? 'No claims are waiting.' : `${money(approvals.total, currency)} in all.`}
          alert={approvals.late > 0 && `${many(approvals.late, 'has', 'have')} been with the same approver for longer than ${many(approvals.limitHours, 'hour', 'hours')}, your limit.`}
          listed={approvals.oldest.length > 0 && 'Longest with the same approver'}
          more={approvals.count > approvals.oldest.length}
        >
          {approvals.oldest.map((c) => (
            <Line key={c.id} href={`/expenses/${c.id}`} title={c.merchant} amount={money(c.amount, currency)}>
              {c.user.name}, {c.since ? `with ${c.approver?.name ?? 'finance'} for ${ago(c.since)}` : `waiting for ${c.approver?.name ?? 'finance'}`}
              {c.late && <strong className="font-medium text-red-700"> · over the limit</strong>}
            </Line>
          ))}
        </Part>

        <Part
          title="To pay back"
          figure={payouts.claims}
          unit={payouts.claims === 1 ? 'claim' : 'claims'}
          note={[
            payouts.claims === 0 ? 'Everything approved is paid or in a payment batch.' : `${money(payouts.total, currency)} to ${many(payouts.people, 'person', 'people')}.${payouts.oldest ? ` The oldest was approved ${ago(payouts.oldest)} ago.` : ''}`,
            payouts.batches.count > 0 ? `Besides, ${money(payouts.batches.total, currency)} in payment batches not paid yet.` : '',
          ].join(' ').trim()}
          alert={payouts.batches.late > 0 && `${many(payouts.batches.late, 'payment batch is', 'payment batches are')} past the expected payment date.`}
          listed={payouts.batches.next.length > 0 && `Payment batches not paid yet: ${payouts.batches.count}`}
          more={payouts.batches.count > payouts.batches.next.length}
          link={{ href: '/finance', label: 'Open Payouts' }}
          extra={payouts.corporateCard > 0 && `${many(payouts.corporateCard, 'corporate card claim is', 'corporate card claims are')} approved and not closed yet.`}
        >
          {payouts.batches.next.map((b) => (
            <Line key={b.id} href={`/finance/batches/${b.id}`} title={`Batch ${b.number}`} amount={money(b.total, currency)}>
              Expected on {day(b.payDate)}
              {b.late && <strong className="font-medium text-red-700"> · late</strong>}
            </Line>
          ))}
        </Part>

        <Part
          title="Budget alerts"
          figure={alerts}
          unit={alerts === 1 ? 'budget' : 'budgets'}
          note={
            budgets.running === 0
              ? 'There are no budgets for today.'
              : alerts === 0
                ? `All ${many(budgets.running, 'budget', 'budgets')} for today are below their alerts.`
                : `Of ${many(budgets.running, 'budget', 'budgets')} for today, ${budgets.over} overspent and ${budgets.near} past an alert.`
          }
          listed={alerts > 0 && 'Fullest first'}
          more={alerts > budgets.fullest.length}
          link={{ href: '/budgets', label: 'Open Budgets' }}
        >
          {budgets.fullest.map((b) => {
            const left = Number(b.remaining);
            return (
              <li key={b.id} className="space-y-2 py-3">
                <div className="flex justify-between gap-4">
                  <span className="text-slate-900">{b.name}</span>
                  <span className={left < 0 ? 'shrink-0 font-medium text-red-700' : 'shrink-0 text-slate-700'}>{left < 0 ? `Over by ${money(-left, currency)}` : `${money(left, currency)} left`}</span>
                </div>
                <BudgetMeter allocated={Number(b.allocated)} spent={Number(b.spent)} committed={Number(b.committed)} currency={currency} />
              </li>
            );
          })}
        </Part>

        <Part
          title="Claims that broke a spending rule"
          figure={flagged.count}
          unit={flagged.count === 1 ? 'claim' : 'claims'}
          note={flagged.count === 0 ? 'None among the claims that are not paid yet.' : 'Submitted or approved, and not paid yet.'}
          listed={flagged.newest.length > 0 && 'Newest first'}
          more={flagged.count > flagged.newest.length}
        >
          {flagged.newest.map((c) => (
            <Line key={c.id} href={`/expenses/${c.id}`} title={c.merchant} amount={money(c.amount, currency)}>
              {c.user.name} · {STATUS_LABEL[c.status]}
              <span className="block">{c.reasons.join(' ')}</span>
            </Line>
          ))}
        </Part>
      </div>
    </>
  );
}

/** One kind of open work: how much there is, what is wrong with it, and the first few. */
function Part({ title, figure, unit, note, alert, extra, listed, more, link, children }: {
  title: string;
  figure: number;
  unit: string;
  note: string;
  alert?: string | false;
  extra?: string | false;
  /** What the list holds; without it there is none. */
  listed?: string | false;
  /** There are others that the list leaves out. */
  more?: boolean;
  link?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <Card className="p-6">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
        {link && <Link href={link.href} className="text-sm text-brand-700 hover:underline">{link.label}</Link>}
      </div>
      <p className="mt-2 text-3xl font-semibold tabular-nums text-slate-900">{figure} <span className="text-sm font-normal text-slate-600">{unit}</span></p>
      <p className="mt-1 text-sm text-slate-600">{note}</p>
      {alert && <p className="mt-2 text-sm font-medium text-red-700">{alert}</p>}
      {extra && <p className="mt-2 text-sm text-slate-600">{extra}</p>}
      {listed && (
        <>
          <h3 className="mt-5 text-xs font-medium uppercase tracking-wide text-slate-500">{listed}</h3>
          <ul className="mt-1 divide-y divide-slate-100 text-sm">{children}</ul>
          {more && <p className="mt-2 text-xs text-slate-500">And more that are not shown here.</p>}
        </>
      )}
    </Card>
  );
}

function Line({ href, title, amount, children }: { href: string; title: string; amount: string; children: ReactNode }) {
  return (
    <li className="flex justify-between gap-4 py-3">
      <div className="min-w-0">
        <Link href={href} className="break-words font-medium text-brand-700 hover:underline">{title}</Link>
        <p className="text-slate-600">{children}</p>
      </div>
      <span className="shrink-0 tabular-nums text-slate-900">{amount}</span>
    </li>
  );
}
