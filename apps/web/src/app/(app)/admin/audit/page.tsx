'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from '@/components/session';
import { Button, Card, EmptyState, ErrorBanner, Field, Input, PageHeader, Select, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { AUDIT_KIND_LABEL, auditChange, auditTitle, auditValue, fieldLabel, isSignIn, type AuditAct, type AuditLine } from '@/lib/audit';
import { money, todayIn } from '@/lib/format';
import type { Person } from '@/lib/types';

const SHOWN_AT_FIRST = 5;

export default function AuditPage() {
  const { me } = useSession();
  const [people, setPeople] = useState<Person[]>([]);
  const [filter, setFilter] = useState({ from: '', to: '', userId: '', kind: '' });
  const [acts, setActs] = useState<AuditAct[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Answers to a filter that has changed since are dropped.
  const asked = useRef(0);

  const load = useCallback(
    async (before: string | null) => {
      const turn = ++asked.current;
      const query = new URLSearchParams(Object.entries(filter).filter(([, v]) => v));
      if (before) query.set('before', before);
      else setActs(null);
      setError(null);
      setBusy(true);
      try {
        const page = await api<{ items: AuditAct[]; next: string | null }>(`/audit?${query}`);
        if (turn !== asked.current) return;
        setActs((seen) => (before && seen ? [...seen, ...page.items] : page.items));
        setNext(page.next);
      } catch (e) {
        if (turn === asked.current) setError(errorMessage(e));
      } finally {
        if (turn === asked.current) setBusy(false);
      }
    },
    [filter],
  );

  useEffect(() => {
    void load(null);
  }, [load]);
  useEffect(() => {
    // Without the names the log still works; only this filter stays empty.
    api<Person[]>('/users').then(setPeople, () => undefined);
  }, []);

  const set = (field: keyof typeof filter) => (e: { target: { value: string } }) => setFilter((f) => ({ ...f, [field]: e.target.value }));
  const time = (iso: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'medium', timeZone: me.tenant.timezone }).format(new Date(iso));
  const narrowed = Object.values(filter).some(Boolean);
  const today = todayIn(me.tenant.timezone);

  return (
    <>
      <PageHeader title="Audit log" description={`Every record that was added, changed or removed, and every sign-in. Nothing here can be edited or deleted. Times are in ${me.tenant.timezone}.`} />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="From"><Input type="date" value={filter.from} max={filter.to || today} onChange={set('from')} /></Field>
        <Field label="To"><Input type="date" value={filter.to} min={filter.from || undefined} max={today} onChange={set('to')} /></Field>
        <Field label="Done by">
          <Select value={filter.userId} onChange={set('userId')}>
            <option value="">Everyone</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Select>
        </Field>
        <Field label="About">
          <Select value={filter.kind} onChange={set('kind')}>
            <option value="">Everything</option>
            {Object.entries(AUDIT_KIND_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </Select>
        </Field>
        <div className="flex items-end">
          {narrowed && <Button variant="ghost" onClick={() => setFilter({ from: '', to: '', userId: '', kind: '' })}>Show everything</Button>}
        </div>
      </div>
      <ErrorBanner message={error} />
      <Card>
        {!acts ? (
          error ? null : <Spinner />
        ) : acts.length === 0 ? (
          <EmptyState title={narrowed ? 'Nothing matches' : 'Nothing yet'}>{narrowed ? 'Try other dates, or show everything.' : 'Changes appear here as they are made.'}</EmptyState>
        ) : (
          <ol className="divide-y divide-slate-100">
            {acts.map((act) => <Act key={act.id} act={act} time={time(act.at)} currency={me.tenant.baseCurrency} />)}
          </ol>
        )}
        {acts && acts.length > 0 && (
          <div className="border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
            {next ? (
              <Button variant="secondary" disabled={busy} onClick={() => void load(next)}>{busy ? 'Loading…' : 'Show older'}</Button>
            ) : (
              'That is the beginning. A claim from before the log was added keeps its history on its own page.'
            )}
          </div>
        )}
      </Card>
    </>
  );
}

function Act({ act, time, currency }: { act: AuditAct; time: string; currency: string }) {
  const [all, setAll] = useState(false);
  const who = act.person ? act.person.name : act.ip ? 'Not signed in' : 'IT Expense Tracker';
  const lines = all ? act.lines : act.lines.slice(0, SHOWN_AT_FIRST);
  return (
    <li className="grid gap-x-6 gap-y-2 px-4 py-3 text-sm sm:grid-cols-[13rem_1fr]">
      <div>
        <p className="font-medium text-slate-900">{who}</p>
        <p className="text-slate-600"><time dateTime={act.at}>{time}</time></p>
        {act.ip && <p className="break-all text-xs text-slate-500">{act.ip === 'unknown' ? 'Address unknown' : act.ip}</p>}
      </div>
      <div className="min-w-0 space-y-3">
        {lines.map((line, i) => <Entry key={i} line={line} currency={currency} />)}
        {act.lines.length > SHOWN_AT_FIRST && (
          <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="font-medium text-brand-700 hover:underline">
            {all ? 'Show fewer' : `Show ${act.lines.length - SHOWN_AT_FIRST} more`}
          </button>
        )}
        {act.unshown > 0 && (all || act.lines.length <= SHOWN_AT_FIRST) && <p className="text-slate-500">And {act.unshown} more records, in the log but not shown here.</p>}
      </div>
    </li>
  );
}

function Entry({ line, currency }: { line: AuditLine; currency: string }) {
  const title = auditTitle(line);
  const href = line.action === 'DELETED' ? null : line.entity === 'Expense' ? `/expenses/${line.entityId}` : line.entity === 'PaymentBatch' ? `/finance/batches/${line.entityId}` : null;
  // A change is the news. What a new or removed record held is there for those who look.
  const isChange = line.action !== 'CREATED' && line.action !== 'DELETED';
  const changes = line.changes.filter((c) => isChange || c.hidden || (c.from ?? c.to) !== null);
  const list = (
    <dl className="mt-1 space-y-0.5 text-slate-600">
      {changes.map((c) => (
        <div key={c.field} className="flex flex-wrap gap-x-2">
          <dt className="text-slate-500">{fieldLabel(c.field)}:</dt>
          <dd className="min-w-0 break-words">{isChange || c.hidden ? auditChange(line.entity, c, currency) : auditValue(line.entity, c.field, line.action === 'CREATED' ? c.to : c.from, currency)}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div>
      <p className="break-words text-slate-900">
        {href ? <Link href={href} className="hover:underline">{title}</Link> : title}
        {line.amount != null && <span className="text-slate-600"> · {money(line.amount, currency)}</span>}
      </p>
      {line.comment && <p className="whitespace-pre-line break-words text-slate-600">“{line.comment}”</p>}
      {changes.length > 0 && !isSignIn(line) && (isChange ? list : (
        <details className="text-slate-600">
          <summary className="w-fit cursor-pointer text-xs text-slate-500 hover:text-slate-900">What it held</summary>
          {list}
        </details>
      ))}
    </div>
  );
}
