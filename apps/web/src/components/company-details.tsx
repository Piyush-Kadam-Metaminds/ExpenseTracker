'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { MONTHS } from '@/lib/format';
import type { Company } from '@/lib/types';
import { useSession } from './session';
import { Button, Card, ErrorBanner, Field, Input, Notice, Select, Spinner, Textarea } from './ui';

/** Who the company is, on paper. With onSaved, the setup guide goes on after saving. */
export function CompanyDetailsCard({ onSaved }: { onSaved?: () => void }) {
  const { me, refresh } = useSession();
  const [company, setCompany] = useState<Company | null>(null);
  const [zones, setZones] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const indian = me.tenant.baseCurrency === 'INR';

  useEffect(() => {
    // Some browsers list India only by its old name.
    setZones([...new Set([...Intl.supportedValuesOf('timeZone').filter((z) => z !== 'Asia/Calcutta'), 'Asia/Kolkata'])].sort());
    api<Company>('/company')
      .then(setCompany)
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !company) return;
    const f = new FormData(e.currentTarget);
    const text = (name: string) => String(f.get(name) ?? '').trim();
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const body = {
        name: text('name'),
        legalName: text('legalName') || null,
        address: text('address') || null,
        fiscalYearStartMonth: Number(text('fiscalYearStartMonth')),
        timezone: text('timezone'),
        ...(indian && { pan: text('pan') || null, gstin: text('gstin') || null }),
      };
      // Only what changed here, so that what another admin saved meanwhile stays.
      const changes = Object.fromEntries(Object.entries(body).filter(([key, value]) => value !== company[key as keyof typeof body]));
      setCompany(await api<Company>('/company', { method: 'PATCH', body: changes }));
      // The name at the top and the fiscal year in the reports.
      await refresh();
      setDone(true);
      onSaved?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const changed = () => setDone(false);
  return (
    <Card className="p-6">
      {!onSaved && <h2 className="mb-4 text-sm font-semibold text-slate-900">Company details</h2>}
      {!company ? (
        error ? <ErrorBanner message={error} /> : <Spinner />
      ) : (
        <form method="post" onSubmit={(e) => void onSubmit(e)} onChange={changed} className="space-y-4">
          <ErrorBanner message={error} />
          <div role="status">{done && <Notice>Company details saved.</Notice>}</div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">
              <Input name="name" required maxLength={120} defaultValue={company.name} autoComplete="organization" />
            </Field>
            <Field label="Registered name" hint="If it is another one, such as Acme IT Services Private Limited.">
              <Input name="legalName" maxLength={200} defaultValue={company.legalName ?? ''} />
            </Field>
            {indian && (
              <>
                <Field label="PAN">
                  <Input name="pan" maxLength={10} defaultValue={company.pan ?? ''} autoCapitalize="characters" autoComplete="off" spellCheck={false} className="uppercase" />
                </Field>
                <Field label="GSTIN" hint="The GST report uses its state to mark CGST and SGST from other states, which usually cannot be claimed back.">
                  <Input name="gstin" maxLength={15} defaultValue={company.gstin ?? ''} autoCapitalize="characters" autoComplete="off" spellCheck={false} className="uppercase" />
                </Field>
              </>
            )}
            <Field label="Address" hint={`Everyone in the company finds it on their account page${indian ? ', with the numbers above' : ''}, for bills in the company's name.`} className="sm:col-span-2">
              <Textarea name="address" rows={3} maxLength={500} defaultValue={company.address ?? ''} />
            </Field>
            <Field label="Fiscal year starts in" hint="Yearly budgets and limits go by it.">
              <Select name="fiscalYearStartMonth" defaultValue={company.fiscalYearStartMonth}>
                {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </Select>
            </Field>
            <Field label="Time zone" hint="Decides what “today” is.">
              <Select name="timezone" defaultValue={company.timezone}>
                {!zones.includes(company.timezone) && <option>{company.timezone}</option>}
                {zones.map((z) => <option key={z}>{z}</option>)}
              </Select>
            </Field>
          </div>
          <p className="text-sm text-slate-600">All amounts are in {company.baseCurrency}. That cannot change any more.</p>
          <Button type="submit" variant={onSaved ? 'primary' : 'secondary'} disabled={busy}>
            {onSaved ? 'Save and go on' : 'Save details'}
          </Button>
        </form>
      )}
    </Card>
  );
}
