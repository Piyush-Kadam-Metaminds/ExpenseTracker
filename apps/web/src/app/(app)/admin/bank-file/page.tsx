'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useSession } from '@/components/session';
import { Button, Card, ErrorBanner, Field, Input, Notice, PageHeader, Select, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import type { BankFileColumn, BankFileField, BankFileLayout, BankFileSetup } from '@/lib/types';

const FIELD_LABEL: Record<BankFileField, string> = {
  NAME: 'Account holder name',
  ACCOUNT_NUMBER: 'Account number',
  IFSC: 'IFSC',
  AMOUNT: 'Amount',
  MODE: 'Payment mode',
  PAY_DATE: 'Payment date',
  DEBIT_ACCOUNT: 'Your company account',
  REFERENCE: 'Reference (one per person)',
  NARRATION: 'Narration',
  SERIAL: 'Line number',
  EMPLOYEE_CODE: 'Employee ID',
  EMAIL: 'Email',
  TEXT: 'Fixed text or empty',
};
const DELIMITER_LABEL: Record<BankFileLayout['delimiter'], string> = { ',': 'Comma ,', ';': 'Semicolon ;', '|': 'Pipe |', '#': 'Hash #' };
const DATE_FORMATS: Record<BankFileLayout['dateFormat'], string> = {
  'DD/MM/YYYY': '09/04/2026',
  'DD-MM-YYYY': '09-04-2026',
  'YYYY-MM-DD': '2026-04-09',
  'DD-MMM-YYYY': '09-Apr-2026',
  DDMMYYYY: '09042026',
};

export default function BankFilePage() {
  const { has } = useSession();
  // Finance and auditors check the layout; only admins change it.
  const canEdit = has('ADMIN');
  const [setup, setSetup] = useState<BankFileSetup | null>(null);
  const [layout, setLayout] = useState<BankFileLayout | null>(null);
  const [accountNumber, setAccountNumber] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = saving || !canEdit;

  useEffect(() => {
    api<BankFileSetup>('/bank-file-setup')
      .then((s) => {
        setSetup(s);
        setLayout(s.layout);
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  // The server makes the preview with the same code as the real file, shortly after typing stops.
  useEffect(() => {
    if (!layout) return;
    let current = true;
    const timer = setTimeout(() => {
      api<{ content: string }>('/bank-file-setup/preview', { body: { layout } })
        .then((r) => {
          if (!current) return;
          setPreview(r.content);
          setPreviewError(null);
        })
        .catch((e: unknown) => current && setPreviewError(errorMessage(e)));
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [layout]);

  if (!setup || !layout) return error ? <ErrorBanner message={error} /> : <Spinner />;

  const change = (part: Partial<BankFileLayout>) => {
    setSaved(false);
    setLayout({ ...layout, ...part });
  };
  const setColumn = (i: number, part: Partial<BankFileColumn>) => change({ columns: layout.columns.map((c, j) => (j === i ? { ...c, ...part } : c)) });
  const move = (i: number, by: number) => {
    const columns = [...layout.columns];
    const [column] = columns.splice(i, 1);
    columns.splice(i + by, 0, column);
    change({ columns });
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const entered = accountNumber.trim() || ifsc.trim();
      const next = await api<BankFileSetup>('/bank-file-setup', { method: 'PUT', body: { layout, account: entered ? { accountNumber, ifsc } : undefined } });
      setSetup(next);
      setLayout(next.layout);
      setAccountNumber('');
      setIfsc('');
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Bank file layout"
        description={
          canEdit
            ? 'Every bank wants its bulk payment file laid out differently. Copy the layout from the sample file your bank gives you, then compare the preview with it. Finance and admins are told about every change.'
            : 'Compare the preview with the sample file from your bank: the account number and IFSC must be in the places the bank reads them from. Only an admin can change the layout.'
        }
      />
      <form method="post" onSubmit={(e) => void save(e)} className="space-y-6">
        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Preview</h2>
          <p className="mt-1 text-sm text-slate-600">Made-up people: one at another bank, one at your own bank.</p>
          {previewError ? (
            <p className="mt-3 text-sm text-red-700">{previewError}</p>
          ) : (
            <pre className="mt-3 overflow-x-auto rounded-md bg-slate-50 p-3 text-xs text-slate-800 ring-1 ring-inset ring-slate-200">{preview ?? ' '}</pre>
          )}
        </Card>

        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Columns, in order</h2>
          <ol className="mt-4 space-y-2">
            {layout.columns.map((c, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <span className="w-6 text-right text-xs tabular-nums text-slate-500">{i + 1}</span>
                <Select aria-label={`Column ${i + 1} holds`} className="!w-56" value={c.field} disabled={busy} onChange={(e) => setColumn(i, { field: e.target.value as BankFileField, text: undefined })}>
                  {Object.entries(FIELD_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </Select>
                <Input aria-label={`Column ${i + 1} heading`} className="!w-64" placeholder="Heading" maxLength={60} value={c.heading} disabled={busy || !layout.headingRow} onChange={(e) => setColumn(i, { heading: e.target.value })} />
                {c.field === 'TEXT' && (
                  <Input aria-label={`Column ${i + 1} fixed text`} className="!w-40" placeholder="Text, or empty" maxLength={60} value={c.text ?? ''} disabled={busy} onChange={(e) => setColumn(i, { text: e.target.value })} />
                )}
                {canEdit && <span className="flex gap-3 text-xs">
                  <button type="button" className="text-brand-700 hover:underline disabled:text-slate-300" disabled={busy || i === 0} aria-label={`Move column ${i + 1} up`} onClick={() => move(i, -1)}>Up</button>
                  <button type="button" className="text-brand-700 hover:underline disabled:text-slate-300" disabled={busy || i === layout.columns.length - 1} aria-label={`Move column ${i + 1} down`} onClick={() => move(i, 1)}>Down</button>
                  <button type="button" className="text-red-600 hover:underline disabled:text-slate-300" disabled={busy || layout.columns.length === 1} aria-label={`Remove column ${i + 1}`} onClick={() => change({ columns: layout.columns.filter((_c, j) => j !== i) })}>Remove</button>
                </span>}
              </li>
            ))}
          </ol>
          {canEdit && (
            <Button type="button" variant="secondary" className="mt-4" disabled={busy || layout.columns.length >= 40} onClick={() => change({ columns: [...layout.columns, { field: 'TEXT', heading: '' }] })}>
              Add column
            </Button>
          )}
        </Card>

        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Format</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Field label="Separator">
              <Select value={layout.delimiter} disabled={busy} onChange={(e) => change({ delimiter: e.target.value as BankFileLayout['delimiter'] })}>
                {Object.entries(DELIMITER_LABEL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </Select>
            </Field>
            <Field label="Dates, for 9 April 2026">
              <Select value={layout.dateFormat} disabled={busy} onChange={(e) => change({ dateFormat: e.target.value as BankFileLayout['dateFormat'] })}>
                {Object.entries(DATE_FORMATS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </Select>
            </Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600" checked={layout.headingRow} disabled={busy} onChange={(e) => change({ headingRow: e.target.checked })} />
              Start with a row of headings
            </label>
            <Field label="The bank's code for NEFT">
              <Input required maxLength={20} value={layout.modeText.NEFT} disabled={busy} onChange={(e) => change({ modeText: { ...layout.modeText, NEFT: e.target.value } })} />
            </Field>
            <Field label="The bank's code for IMPS">
              <Input required maxLength={20} value={layout.modeText.IMPS} disabled={busy} onChange={(e) => change({ modeText: { ...layout.modeText, IMPS: e.target.value } })} />
            </Field>
            <Field label="Code for accounts at your own bank" hint="Leave empty if your bank has none.">
              <Input maxLength={20} value={layout.modeText.sameBank} disabled={busy} onChange={(e) => change({ modeText: { ...layout.modeText, sameBank: e.target.value } })} />
            </Field>
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Your company account</h2>
          <p className="mt-1 text-sm text-slate-600">
            {setup.account
              ? `Saved: account ending ${setup.account.ending}, ${setup.account.ifsc}.${canEdit ? ' Fill these in only to change it.' : ''}`
              : 'Needed only if the file includes it, or if your bank has a separate code for its own accounts. Stored encrypted.'}
          </p>
          {canEdit && <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <Field label="Account number">
              <Input inputMode="numeric" autoComplete="off" maxLength={32} value={accountNumber} disabled={busy} onChange={(e) => setAccountNumber(e.target.value)} />
            </Field>
            <Field label="IFSC">
              <Input maxLength={14} className="uppercase" autoComplete="off" value={ifsc} disabled={busy} onChange={(e) => setIfsc(e.target.value)} />
            </Field>
          </div>}
        </Card>

        <ErrorBanner message={error} />
        {saved && <Notice>Saved. Try a small batch with your bank before you rely on it.</Notice>}

        <div className="flex items-center gap-4">
          {canEdit && (
            <Button type="submit" disabled={busy || previewError !== null}>
              {busy ? 'Saving…' : 'Save layout'}
            </Button>
          )}
          {setup.updatedAt && (
            <span className="text-sm text-slate-500">
              Last saved{setup.updatedBy && ` by ${setup.updatedBy.name}`}, {dateTime(setup.updatedAt)}
            </span>
          )}
        </div>
      </form>
    </>
  );
}
