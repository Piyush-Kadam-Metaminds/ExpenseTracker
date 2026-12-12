'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { dateTime, day } from '@/lib/format';
import type { EmailReport } from '@/lib/types';
import { useSession } from './session';
import { Button, Card, ErrorBanner, Field, Select, Spinner } from './ui';

const REPORT = { SUMMARY: 'Spend summary', EXPENSES: 'Expense register', REIMBURSEMENTS: 'Reimbursement register' } as const;
const FORMAT = { PDF: 'PDF', XLSX: 'Excel' } as const;
const OFTEN = { WEEKLY: 'Every week, on Monday', MONTHLY: 'Every month, on the 1st' } as const;

/** Choose reports to get by email. Each person chooses only for themselves. */
export function EmailReportsCard() {
  const { me } = useSession();
  const [rows, setRows] = useState<EmailReport[] | null>(null);
  const [report, setReport] = useState<EmailReport['report']>('SUMMARY');
  const [format, setFormat] = useState<EmailReport['format']>('PDF');
  const [frequency, setFrequency] = useState<EmailReport['frequency']>('WEEKLY');
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => setRows(await api<EmailReport[]>('/report-schedules')), []);

  useEffect(() => {
    load()
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => {
        // The page is drawn after the browser looked for the address's #reports.
        if (window.location.hash !== '#reports') return;
        heading.current?.scrollIntoView();
        heading.current?.focus({ preventScroll: true });
      });
  }, [load]);

  /** `fn` answers with the list as it is afterwards. */
  async function run(fn: (rows: EmailReport[]) => Promise<EmailReport[]>, done: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setSaid('');
    try {
      setRows(await fn(rows ?? []));
      setSaid(done);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void run(async (before) => [...before, await api<EmailReport>('/report-schedules', { body: { report, format, frequency } })], `Added: ${REPORT[report].toLowerCase()}, ${FORMAT[format]}.`);
  }

  function stop(r: EmailReport) {
    // Its button goes away, so the keyboard continues from the heading.
    heading.current?.focus({ preventScroll: true });
    void run(async (before) => {
      await api(`/report-schedules/${r.id}`, { method: 'DELETE' });
      return before.filter((other) => other.id !== r.id);
    }, `Stopped: ${REPORT[r.report].toLowerCase()}, ${FORMAT[r.format]}.`);
  }

  return (
    <Card className="max-w-lg p-6">
      <h2 id="reports" ref={heading} tabIndex={-1} className="scroll-mt-6 text-base font-semibold text-slate-900 outline-none">Reports by email</h2>
      <p className="mt-1 text-sm text-slate-600">
        Get the week or month that just ended as a file, sent to {me.email} from 7 am. Each holds the claims you can see in <Link href="/analytics" className="text-teal-700 hover:underline">Analytics</Link> on that day.
      </p>
      <div className="mt-4">
        <ErrorBanner message={error} />
      </div>
      {!rows && !error && <Spinner />}
      {rows && rows.length > 0 && (
        <ul className="mt-2 divide-y divide-slate-100 text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-4 py-2">
              <span className="text-slate-900">
                {REPORT[r.report]}, {FORMAT[r.format]}
                <span className="block text-xs text-slate-500">
                  {OFTEN[r.frequency]} · next on {day(r.nextOn)}
                  {r.sentAt && ` · last sent ${dateTime(r.sentAt)}`}
                </span>
                {r.missed && (
                  <span className="block text-xs text-red-700">
                    The one for {day(r.missed.from)} to {day(r.missed.to)} could not be sent.{' '}
                    <Link href={`/analytics?period=custom&from=${r.missed.from}&to=${r.missed.to}`} className="underline">Download it in Analytics</Link>
                  </span>
                )}
              </span>
              <button
                type="button"
                aria-disabled={busy}
                className={`text-red-600 hover:underline ${busy ? 'opacity-50' : ''}`}
                aria-label={`Stop ${REPORT[r.report].toLowerCase()}, ${FORMAT[r.format]}, ${r.frequency.toLowerCase()}`}
                onClick={() => stop(r)}
              >
                Stop
              </button>
            </li>
          ))}
        </ul>
      )}
      <form method="post" onSubmit={onSubmit} className="mt-4 space-y-4">
        <Field label="Report">
          <Select value={report} onChange={(e) => setReport(e.target.value as EmailReport['report'])}>
            {Object.entries(REPORT).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="How often">
            <Select value={frequency} onChange={(e) => setFrequency(e.target.value as EmailReport['frequency'])}>
              {Object.entries(OFTEN).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          </Field>
          <Field label="File">
            <Select value={format} onChange={(e) => setFormat(e.target.value as EmailReport['format'])}>
              {Object.entries(FORMAT).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          </Field>
        </div>
        <Button type="submit" aria-disabled={busy} className={busy ? 'opacity-50' : undefined}>Email me this report</Button>
      </form>
      <p role="status" className="mt-2 text-sm text-slate-600">{said}</p>
    </Card>
  );
}
