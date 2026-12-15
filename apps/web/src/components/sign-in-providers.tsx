'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { Company, SsoOffered } from '@/lib/types';
import { Button, Card, ErrorBanner, Field, Input, Notice } from './ui';

/** Where the company's people may sign in from with Google or Microsoft, instead of a password. */
export function SignInProvidersCard() {
  const [company, setCompany] = useState<Company | null>(null);
  const [offered, setOffered] = useState<SsoOffered | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<Company>('/company'), api<SsoOffered>('/auth/sso')])
      .then(([c, o]) => {
        setCompany(c);
        setOffered(o);
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !company) return;
    const f = new FormData(e.currentTarget);
    const text = (name: string) => String(f.get(name) ?? '').trim() || null;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      setCompany(await api<Company>('/company', { method: 'PATCH', body: { ...(offered?.google && { googleDomain: text('googleDomain') }), ...(offered?.microsoft && { entraTenantId: text('entraTenantId') }) } }));
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  // Nothing to set when this installation has no app with either.
  if (offered && !offered.google && !offered.microsoft) return null;
  return (
    <Card className="p-6">
      <h2 className="text-sm font-semibold text-slate-900">Signing in with Google or Microsoft</h2>
      <p className="mt-1 text-sm text-slate-600">
        People who have an account here can sign in with their work account instead of a password, but only from your company&apos;s own Google Workspace or Microsoft Entra ID. Someone invited can sign in this way without setting a password. Finance and admins still enter a code after it. Leave a box empty to turn that way off.
      </p>
      {!company || !offered ? (
        <ErrorBanner message={error} />
      ) : (
        // Starts over after saving, to show the values as they were stored.
        <form key={`${company.googleDomain} ${company.entraTenantId}`} method="post" onSubmit={(e) => void onSubmit(e)} onChange={() => setDone(false)} className="mt-4 space-y-4">
          <ErrorBanner message={error} />
          <div role="status">{done && <Notice>Saved.</Notice>}</div>
          <div className="grid gap-4 sm:grid-cols-2">
            {offered.google && (
              <Field label="Google Workspace domain" hint="The main domain of your Google Workspace, such as example.com. Personal Gmail accounts cannot sign in.">
                <Input name="googleDomain" maxLength={253} defaultValue={company.googleDomain ?? ''} autoComplete="off" spellCheck={false} placeholder="example.com" />
              </Field>
            )}
            {offered.microsoft && (
              <Field label="Microsoft Entra tenant ID" hint="On the Overview page of Microsoft Entra ID in the Azure portal.">
                <Input name="entraTenantId" maxLength={36} defaultValue={company.entraTenantId ?? ''} autoComplete="off" spellCheck={false} placeholder="00000000-0000-0000-0000-000000000000" />
              </Field>
            )}
          </div>
          <Button type="submit" variant="secondary" aria-disabled={busy}>Save</Button>
        </form>
      )}
    </Card>
  );
}
