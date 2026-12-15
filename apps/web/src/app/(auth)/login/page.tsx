'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useRegistrationOpen } from '@/lib/registration';
import { enter, type SignedIn } from '@/lib/redirect';

function LoginForm() {
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = useRegistrationOpen();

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
