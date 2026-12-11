'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input, Notice } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

function ResetForm() {
  const token = useSearchParams().get('token');
  const [error, setError] = useState<string | null>(token ? null : 'This reset link is missing its token.');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('password') !== f.get('confirm')) {
      setError('The two passwords do not match');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api('/auth/reset-password', { body: { token, password: f.get('password') } });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-8">
      <h1 className="text-xl font-semibold text-slate-900">Choose a new password</h1>
      {done ? (
        <div className="mt-6 space-y-4">
          <Notice>Your password has been changed. Every device that was signed in has been signed out.</Notice>
          <Link href="/login" className="block text-center text-sm font-medium text-brand-700 hover:underline">
            Sign in with your new password
          </Link>
        </div>
      ) : (
        <form onSubmit={(e) => void onSubmit(e)} className="mt-6 space-y-4">
          <ErrorBanner message={error} />
          <Field label="New password" hint="At least 12 characters.">
            <Input name="password" type="password" required minLength={12} autoComplete="new-password" autoFocus />
          </Field>
          <Field label="Confirm new password">
            <Input name="confirm" type="password" required minLength={12} autoComplete="new-password" />
          </Field>
          <Button type="submit" disabled={busy || !token} className="w-full">
            {busy ? 'Saving…' : 'Change password'}
          </Button>
          {error && (
            <p className="text-center text-sm">
              <Link href="/forgot-password" className="font-medium text-brand-700 hover:underline">
                Ask for a new link
              </Link>
            </p>
          )}
        </form>
      )}
    </Card>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetForm />
    </Suspense>
  );
}
