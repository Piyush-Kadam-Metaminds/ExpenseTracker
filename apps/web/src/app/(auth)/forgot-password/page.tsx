'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input, Notice } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ message: string }>('/auth/forgot-password', { body: { email: f.get('email') } });
      setSent(r.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-8">
      <h1 className="text-xl font-semibold text-slate-900">Reset your password</h1>
      <p className="mt-1 text-sm text-slate-600">Enter your work email and we will send you a link to choose a new password.</p>
      {sent ? (
        <div className="mt-6 space-y-4">
          <Notice>{sent} The link expires in 60 minutes.</Notice>
        </div>
      ) : (
        <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-6 space-y-4">
          <ErrorBanner message={error} />
          <Field label="Work email">
            <Input name="email" type="email" autoComplete="email" required autoFocus />
          </Field>
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? 'Sending…' : 'Send reset link'}
          </Button>
        </form>
      )}
      <p className="mt-6 text-center text-sm text-slate-600">
        <Link href="/login" className="font-medium text-brand-700 hover:underline">
          Back to sign in
        </Link>
      </p>
    </Card>
  );
}
