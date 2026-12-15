'use client';

import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { api, ApiError, errorMessage } from '@/lib/api';
import type { ImportPlan, ImportResult, ImportRow } from '@/lib/types';
import { Button, Card, ErrorBanner, Field, Input, Notice } from './ui';

const HEADINGS = ['Name', 'Email', 'Employee code', 'Designation', 'Grade', 'Department', 'Manager', 'Roles', 'Phone', 'Cost centre', 'Projects'];
/** With the mark that tells Excel it is UTF-8. */
const EMPTY_LIST = `data:text/csv;charset=utf-8,${encodeURIComponent(`﻿${HEADINGS.join(',')}\r\n`)}`;

const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
const roleNames = (row: ImportRow) => row.roles.map((r) => r.charAt(0) + r.slice(1).toLowerCase()).join(', ');

/** Adds many people from a CSV or Excel file: first it shows what the file would do, then it does that. */
export function PeopleImport({ onAdded }: { onAdded: () => Promise<void> }) {
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'CHECK' | 'ADD' | null>(null);
  // Another key empties the file field.
  const [round, setRound] = useState(0);
  const outcome = useRef<HTMLHeadingElement>(null);

  function choose(chosen: File | null) {
    setFile(chosen);
    setPlan(null);
    setResult(null);
    setError(null);
  }

  async function send(kind: 'CHECK' | 'ADD', work: (form: FormData) => Promise<void>) {
    if (!file) return;
    setBusy(kind);
    setError(null);
    const form = new FormData();
    form.append('file', file);
    try {
      await work(form);
      // The answer appears where a screen reader or a long page would not show it by itself.
      setTimeout(() => outcome.current?.focus());
    } catch (e) {
      // Without an answer from the API, people may have been added all the same. The browser also
      // refuses to send a file that was saved again since it was chosen.
      if (e instanceof ApiError && e.status < 500) setError(errorMessage(e));
      else if (kind === 'ADD') setError('There was no answer, so we cannot say whether the people were added. Check the file again: whoever was added is then already here.');
      else setError(e instanceof TypeError ? 'The file could not be sent. If you changed it, choose it again.' : errorMessage(e));
      setPlan(null);
    } finally {
      setBusy(null);
    }
  }

  const check = (e: FormEvent) => {
    e.preventDefault();
    setResult(null);
    void send('CHECK', async (form) => setPlan(await api<ImportPlan>('/users/import/check', { body: form })));
  };

  const add = () =>
    void send('ADD', async (form) => {
      form.append('checked', plan!.checked);
      const done = await api<ImportResult>('/users/import', { body: form });
      setResult(done);
      setPlan(null);
      setFile(null);
      setRound((n) => n + 1);
      // The people are added, whether or not the list above can be read again.
      await onAdded().catch(() => undefined);
    });

  const of = (state: ImportRow['state']) => plan?.rows.filter((r) => r.state === state) ?? [];
  const [toAdd, here, problems] = [of('ADD'), of('HERE'), of('PROBLEM')];
  const deactivated = here.filter((r) => r.deactivated);

  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Add many people from a file</h2>
      <p className="mt-1 max-w-3xl text-sm text-slate-600">
        A CSV or Excel file with one person on each row, up to 1,000. Only Name and Email are needed.{' '}
        <a href={EMPTY_LIST} download="people.csv" className="font-medium text-brand-700 hover:underline">
          Download an empty list
        </a>
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-slate-500">
        <li>Department and cost centre: the name or code, as on the Organization page. A cost centre here is used in place of the department&apos;s.</li>
        <li>Projects: their codes or names, with a comma between them.</li>
        <li>Manager: their email or employee code. They can be in the same file.</li>
        <li>Roles: Employee, Manager, Finance, Admin or Auditor, with a comma between them. Empty means Employee, and whoever is named as a manager becomes one.</li>
        <li>In an Excel file, only the first sheet that is not hidden is read.</li>
        <li>People who are here already stay as they are, so you can use the same file again.</li>
      </ul>
      <form method="post" onSubmit={check} className="mt-4 flex flex-wrap items-end gap-3">
        <Field label="File" className="min-w-0 grow sm:max-w-md">
          <Input
            key={round}
            name="file"
            type="file"
            required
            accept=".csv,.xlsx,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={busy !== null}
            // Without this, choosing the corrected file under the same name would not count as a change.
            onClick={(e) => {
              e.currentTarget.value = '';
              choose(null);
            }}
            onChange={(e) => choose(e.target.files?.[0] ?? null)}
          />
        </Field>
        <Button type="submit" variant="secondary" disabled={busy !== null}>
          {busy === 'CHECK' ? 'Checking…' : 'Check the file'}
        </Button>
      </form>

      <div className="mt-4 space-y-4 empty:hidden">
        <ErrorBanner message={error} />
        {plan && (
          <>
            <h3 ref={outcome} tabIndex={-1} className="text-sm font-semibold text-slate-900 outline-none">
              {problems.length > 0
                ? `${people(problems.length)} with a problem. Correct the file and choose it again`
                : toAdd.length > 0
                  ? `${people(toAdd.length)} to add`
                  : 'Everyone in the file is already here'}
            </h3>
            <p className="text-sm text-slate-600">
              Nothing is saved yet.
              {problems.length > 0 && toAdd.length > 0 && ` ${people(toAdd.length)} can be added once the rest is right.`}
              {here.length > 0 && toAdd.length + problems.length > 0 && ` ${people(here.length)} in the file ${here.length === 1 ? 'is' : 'are'} already here and ${here.length === 1 ? 'stays' : 'stay'} as they are.`}
              {plan.ignored.length > 0 && ` These columns are not used: ${plan.ignored.join(', ')}.`}
            </p>
            <Names title="Deactivated here. The file does not change that, so they still cannot sign in:" items={deactivated} />
            {problems.length === 0 && <Names title="Already here, and become managers because the file names them as one:" items={plan.newManagers} />}
            <Rows rows={problems} withProblems />
            <Rows rows={toAdd} />
            {problems.length === 0 && toAdd.length > 0 && (
              <div className="flex flex-wrap items-center gap-3">
                <Button type="button" onClick={add} disabled={busy !== null}>
                  {busy === 'ADD' ? 'Adding…' : `Add ${people(toAdd.length)} and email their invites`}
                </Button>
                <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => setPlan(null)}>
                  Cancel
                </Button>
              </div>
            )}
          </>
        )}
        {result && (
          <Notice>
            <h3 ref={outcome} tabIndex={-1} className="font-medium outline-none">
              {result.added === 0 ? 'Nobody was added' : `${people(result.added)} added and invited by email`}
            </h3>
            {result.added > 0 && <p className="mt-1">The links work for 7 days. If an email does not arrive, use &quot;New invite link&quot; next to the person on the <Link href="/admin/people" className="underline">People page</Link>.</p>}
            <Names title="Not added, because the email already has an account in another company:" items={result.notAdded} />
            <Names title="Added without a manager, because their manager was not added. Choose one for them, so that someone approves their claims:" items={result.withoutManager} />
          </Notice>
        )}
      </div>
    </Card>
  );
}

function Rows({ rows, withProblems = false }: { rows: ImportRow[]; withProblems?: boolean }) {
  if (rows.length === 0) return null;
  return (
    <div className="max-h-96 overflow-auto rounded-md ring-1 ring-slate-200" tabIndex={0} role="region" aria-label={withProblems ? 'Rows with a problem' : 'People to add'}>
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="sticky top-0 bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2">Row</th>
            <th className="px-3 py-2">Name</th>
            {withProblems ? (
              <th className="px-3 py-2">What to correct</th>
            ) : (
              <>
                <th className="px-3 py-2">Department, cost centre, projects</th>
                <th className="px-3 py-2">Manager</th>
                <th className="px-3 py-2">Roles</th>
              </>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.row} className="align-top">
              <td className="px-3 py-2 tabular-nums text-slate-500">{r.row}</td>
              <td className="px-3 py-2">
                <p className="font-medium text-slate-900">{r.name || '—'}</p>
                <p className="text-xs text-slate-500">{[r.email, r.employeeCode, r.designation, r.grade && `Grade ${r.grade}`, r.phone].filter(Boolean).join(' · ')}</p>
              </td>
              {withProblems ? (
                <td className="px-3 py-2 text-red-800">
                  {r.problems.map((p) => (
                    <p key={p}>{p}</p>
                  ))}
                </td>
              ) : (
                <>
                  <td className="px-3 py-2">
                    <p>{r.department?.name ?? '—'}</p>
                    {r.costCenter && <p className="text-xs text-slate-500">Cost centre {r.costCenter.name}</p>}
                    {r.projects.length > 0 && <p className="text-xs text-slate-500">{r.projects.length === 1 ? 'Project' : 'Projects'} {r.projects.map((x) => x.name).join(', ')}</p>}
                  </td>
                  <td className="px-3 py-2">{r.manager?.name ?? '—'}</td>
                  <td className="px-3 py-2 text-xs">{roleNames(r)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Names({ title, items }: { title: string; items: { row?: number; name: string; email: string }[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-2 text-sm">
      <p>{title}</p>
      <ul className="mt-1 list-disc pl-5">
        {items.map((i) => (
          <li key={i.email}>
            {i.name} ({i.email}){i.row !== undefined && `, row ${i.row}`}
          </li>
        ))}
      </ul>
    </div>
  );
}
