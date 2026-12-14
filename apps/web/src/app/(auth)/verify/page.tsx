'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input, Notice, Spinner } from '@/components/ui';
import { api, ApiError, errorMessage } from '@/lib/api';
import { safeNext } from '@/lib/redirect';

function VerifyForm() {
  const next = useSearchParams().get('next');
  const [waiting, setWaiting] = useState<{ step: 'APP' | 'EMAIL' | null; email: string } | null>(null);
  const [over, setOver] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  function failed(e: unknown) {
    // The password step has run out, so no code can help any more.
    if (e instanceof ApiError && e.status === 401) setOver(true);
    setError(errorMessage(e));
  }

  useEffect(() => {
    api<{ step: 'APP' | 'EMAIL' | null; email: string }>('/auth/step').then(setWaiting).catch(failed);
  }, []);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      await api('/auth/step', { body: { code: new FormData(form).get('code') } });
      window.location.href = safeNext(next);
    } catch (err) {
      failed(err);
      form.reset();
      form.querySelector('input')?.focus();
      setBusy(false);
    }
  }

  async function resend() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      await api('/auth/step/resend', { method: 'POST' });
      setSent(true);
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }

  const again = (
    <Link href={`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`} className="text-brand-700 hover:underline">
      Back to sign in
    </Link>
  );
  if (over || !waiting) {
    return (
      <Card className="space-y-4 p-8">
        {error ? <ErrorBanner message={error} /> : <Spinner />}
        <p className="text-center text-sm">{again}</p>
      </Card>
    );
  }
  const app = waiting.step === 'APP';
  return (
    <Card className="p-8">
      <h1 className="text-xl font-semibold text-slate-900">Enter your code</h1>
      <p className="mt-1 text-sm text-slate-600">
        {!app ? <>We emailed a 6-digit code to <span className="font-medium">{waiting.email}</span>.</> : recovery ? 'Enter one of the recovery codes you saved. Each works once.' : 'Enter the 6-digit code your authenticator app shows now.'}
      </p>
      <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-6 space-y-4">
        <ErrorBanner message={error} />
        <div role="status">{sent && <Notice>A new code is on its way. Older ones no longer work.</Notice>}</div>
        {/* A new key, so switching gives an empty box with the right keyboard. */}
        <Field key={String(recovery)} label={recovery ? 'Recovery code' : 'Code'}>
          {recovery ? (
            <Input name="code" required autoFocus maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="uppercase tracking-widest" />
          ) : (
            <Input name="code" required autoFocus maxLength={10} inputMode="numeric" autoComplete="one-time-code" className="text-lg tracking-widest" />
          )}
        </Field>
        <Button type="submit" aria-disabled={busy} className="w-full">
          {busy ? 'Checking…' : 'Continue'}
        </Button>
      </form>
      <div className="mt-6 flex flex-wrap justify-between gap-2 text-sm">
        {again}
        {app ? (
          <button type="button" className="text-brand-700 hover:underline" onClick={() => { setRecovery(!recovery); setError(null); }}>
            {recovery ? 'Use the app' : 'Use a recovery code'}
          </button>
        ) : (
          <button type="button" className="text-brand-700 hover:underline" aria-disabled={busy} onClick={() => void resend()}>
            Send a new code
          </button>
        )}
      </div>
      {app && <p className="mt-4 text-xs text-slate-500">Lost your phone and your recovery codes? Ask an admin in your company to reset your authenticator app.</p>}
    </Card>
  );
}

export default function VerifyPage() {
  return (
    <Suspense>
      <VerifyForm />
    </Suspense>
  );
}
