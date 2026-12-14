'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { enter, type SignedIn } from '@/lib/redirect';

function AcceptInviteForm() {
  const token = useSearchParams().get('token');
  const [error, setError] = useState<string | null>(token ? null : 'This invite link is missing its token.');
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
      enter(await api<SignedIn>('/auth/accept-invite', { body: { token, password: f.get('password') } }), '/expenses');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <Card className="p-8">
      <h1 className="text-xl font-semibold text-slate-900">Set your password</h1>
      <p className="mt-1 text-sm text-slate-600">You have been invited to file expenses. Choose a password to finish.</p>
      <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-6 space-y-4">
        <ErrorBanner message={error} />
        <Field label="Password" hint="At least 12 characters.">
          <Input name="password" type="password" required minLength={12} autoComplete="new-password" autoFocus />
        </Field>
        <Field label="Confirm password">
          <Input name="confirm" type="password" required minLength={12} autoComplete="new-password" />
        </Field>
        <Button type="submit" disabled={busy || !token} className="w-full">
          {busy ? 'Saving…' : 'Set password and continue'}
        </Button>
      </form>
    </Card>
  );
}

export default function AcceptInvitePage() {
  return (
    <Suspense>
      <AcceptInviteForm />
    </Suspense>
  );
}
