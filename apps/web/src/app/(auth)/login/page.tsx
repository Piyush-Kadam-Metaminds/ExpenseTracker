'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useRegistrationOpen } from '@/lib/registration';
import { enter, safeNext, type SignedIn } from '@/lib/redirect';
import type { SsoOffered } from '@/lib/types';

/** What went wrong when signing in with Google or Microsoft, by the code the API sends back. */
const SSO_ERROR: Record<string, string> = {
  cancelled: 'Signing in was cancelled.',
  expired: 'That took too long, or was started in another browser. Try again.',
  failed: 'Signing in with that account did not work. Try again, or use your password.',
  'not-allowed': 'That account cannot sign in here. Use your work account or your password. Someone new needs an invite from their admin first.',
  inactive: 'This account is not active. Ask your admin.',
  invited: 'Accept your invite first: set a password with the link in the invite email. After that you can sign in this way too.',
  locked: 'Too many wrong codes. Try again later.',
};

function LoginForm() {
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = useRegistrationOpen();
  const [offered, setOffered] = useState<SsoOffered>({ google: false, microsoft: false });
  const sso = params.get('sso');
  const next = params.get('next');

  useEffect(() => {
    // Back from Google or Microsoft: the API has set the session, or the step before it.
    if (sso === 'ok') window.location.replace(safeNext(next));
    else if (sso === 'step') window.location.replace(`/verify?next=${encodeURIComponent(safeNext(next))}`);
    else if (sso) setError(SSO_ERROR[sso] ?? SSO_ERROR.failed);
    api<SsoOffered>('/auth/sso').then(setOffered, () => undefined);
  }, [sso, next]);

  const providerLink = (provider: string) => `/api/auth/sso/${provider}${next ? `?next=${encodeURIComponent(next)}` : ''}`;
  if (sso === 'ok' || sso === 'step') return <Card className="p-8"><p className="text-sm text-slate-600">Signing in…</p></Card>;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      enter(await api<SignedIn>('/auth/login', { body: { email: form.get('email'), password: form.get('password') } }), params.get('next'));
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Card className="p-8">
      <h1 className="text-xl font-semibold text-slate-900">Sign in</h1>
      <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-6 space-y-4">
        <ErrorBanner message={error} />
        <Field label="Work email">
          <Input name="email" type="email" autoComplete="email" required autoFocus />
        </Field>
        <Field label="Password">
          <Input name="password" type="password" autoComplete="current-password" required />
        </Field>
        <p className="-mt-2 text-right text-sm">
          <Link href="/forgot-password" className="text-brand-700 hover:underline">
            Forgot password?
          </Link>
        </p>
        <Button type="submit" disabled={busy} className="w-full">
          {busy ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
      {(offered.google || offered.microsoft) && (
        <div className="mt-6 space-y-3 border-t border-slate-200 pt-6">
          {offered.google && <a href={providerLink('google')} className="block w-full rounded-md bg-white px-4 py-2 text-center text-sm font-medium text-slate-900 ring-1 ring-inset ring-slate-300 hover:bg-slate-50">Sign in with Google</a>}
          {offered.microsoft && <a href={providerLink('microsoft')} className="block w-full rounded-md bg-white px-4 py-2 text-center text-sm font-medium text-slate-900 ring-1 ring-inset ring-slate-300 hover:bg-slate-50">Sign in with Microsoft</a>}
        </div>
      )}
      {open && (
        <p className="mt-6 text-center text-sm text-slate-600">
          New company?{' '}
          <Link href="/register" className="font-medium text-brand-700 hover:underline">
            Register your company
          </Link>
        </p>
      )}
    </Card>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
