'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input, LinkButton, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { money } from '@/lib/format';
import { CompanyDetailsCard } from '@/components/company-details';
import { CostCentersCard } from '@/components/cost-centers';
import { DepartmentsCard } from '@/components/departments';
import { MissingReceiptsCard } from '@/components/missing-receipts';
import { ReadingUseCard } from '@/components/reading-use';
import { SignInProvidersCard } from '@/components/sign-in-providers';
import { ProjectsCard } from '@/components/projects';
import { useSession } from '@/components/session';
import type { Category } from '@/lib/types';

export default function OrganizationPage() {
  const { me, has } = useSession();
  // Auditors can look.
  const canEdit = has('ADMIN');
  const canSee = has('ADMIN', 'AUDITOR');
  const router = useRouter();
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Read again when there is another cost centre to choose.
  const [departmentsVersion, setDepartmentsVersion] = useState(0);
  const usesGst = me.tenant.baseCurrency === 'INR';

  const load = useCallback(async () => {
    setCategories(await api<Category[]>('/categories?includeInactive=true'));
  }, []);

  useEffect(() => {
    if (canSee) load().catch((e: unknown) => setError(errorMessage(e)));
  }, [canSee, load]);

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addCategory(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const c = await api<Category>('/categories', { body: { name: f.get('name'), code: f.get('code') } });
      router.push(`/admin/organization/categories/${c.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (!categories) return error ? <ErrorBanner message={error} /> : <Spinner />;

  if (!canSee) return <ErrorBanner message="Only admins and auditors can open this page" />;

  return (
    <>
      <PageHeader
        title="Organization"
        description={`Details, departments, projects, cost centres and expense categories for ${me.tenant.name}. Department heads and project managers approve claims when an approval rule includes them.`}
        action={canEdit ? <LinkButton href="/admin/setup" variant="secondary">Setup guide</LinkButton> : undefined}
      />
      <fieldset disabled={!canEdit} className="min-w-0 space-y-6">
        <ErrorBanner message={error} />
        <CompanyDetailsCard />
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <DepartmentsCard version={departmentsVersion} canEdit={canEdit} />
          <ProjectsCard canEdit={canEdit} />
          <CostCentersCard canEdit={canEdit} onChanged={() => { setDepartmentsVersion((v) => v + 1); return Promise.resolve(); }} />
        </div>

        <Card className="flex flex-wrap items-center justify-between gap-4 p-6">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Bank payment file</h2>
            <p className="mt-1 text-sm text-slate-600">Set the layout your bank wants, so finance can pay a whole batch with one upload.</p>
          </div>
          <LinkButton href="/admin/bank-file" variant="secondary">
            Bank file layout
          </LinkButton>
        </Card>

        <MissingReceiptsCard currency={me.tenant.baseCurrency} />

        <SignInProvidersCard />

        {canEdit && <ReadingUseCard />}

        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Expense categories</h2>
          <p className="mt-1 text-sm text-slate-600">
            Open one to {canEdit ? 'change' : 'see'} its name, GL code, receipt limit, sub-categories and what claims are asked.
            {usesGst && ' Tick the ones whose GST your company claims back; the GST report keeps the others apart. GST on meals, cabs and gifts can normally not be claimed. Ask your accountant.'}
          </p>
          <table className="mt-4 min-w-full text-sm">
            <thead className="text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2">Category</th>
                <th className="py-2">GL code</th>
                {usesGst && <th className="py-2 text-center">GST claimed back</th>}
                <th className="py-2 text-right">Receipt required above</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {categories.map((c) => (
                <tr key={c.id}>
                  <td className="py-2">
                    <Link href={`/admin/organization/categories/${c.id}`} className="text-brand-700 hover:underline">{c.name}</Link>
                    {!c.active && <span className="ml-2 text-xs text-slate-500">not in use</span>}
                  </td>
                  <td className="py-2 text-slate-600">{c.glCode ?? '–'}</td>
                  {usesGst && (
                    <td className="py-2 text-center">
                      <input
                        type="checkbox"
                        aria-label={`GST claimed back on ${c.name}`}
                        className="h-4 w-4 rounded border-slate-300 text-brand-600"
                        checked={c.gstCredit}
                        onChange={(e) => {
                          // Ignored rather than disabled while saving, so the keyboard keeps its place.
                          const gstCredit = e.target.checked;
                          if (!busy) void run(() => api(`/categories/${c.id}`, { method: 'PATCH', body: { gstCredit } }));
                        }}
                      />
                    </td>
                  )}
                  <td className="py-2 text-right tabular-nums text-slate-600">{money(c.receiptRequiredAbove, me.tenant.baseCurrency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {canEdit && <form method="post" onSubmit={(e) => void addCategory(e)} className="mt-4 flex flex-wrap items-end gap-3">
            <Field label="Name" className="min-w-40 flex-1">
              <Input name="name" required maxLength={80} placeholder="Office rent" />
            </Field>
            <Field label="Code" className="w-40">
              <Input name="code" required maxLength={30} placeholder="RENT" />
            </Field>
            <Button type="submit" variant="secondary" disabled={busy}>
              Add category
            </Button>
          </form>}
        </Card>
      </fieldset>
    </>
  );
}
