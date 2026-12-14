'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Card, ErrorBanner, Field, Input, Select, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useRegistrationOpen } from '@/lib/registration';
import { enter, type SignedIn } from '@/lib/redirect';

const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'];

export default function RegisterPage() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = useRegistrationOpen();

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
      const signedIn = await api<SignedIn>('/auth/register-company', {
        body: {
          companyName: f.get('companyName'),
          baseCurrency: f.get('baseCurrency'),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          adminName: f.get('adminName'),
          email: f.get('email'),
          password: f.get('password'),
        },
      });
      enter(signedIn, '/admin/setup');
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const closed = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (open === false) closed.current?.focus();
  }, [open]);

  // Not the form before the answer is there: it would go away while someone types.
  if (open === undefined) return <Spinner />;
  if (open === false) {
    return (
      <Card className="p-8">
        <h1 ref={closed} tabIndex={-1} className="text-xl font-semibold text-slate-900 outline-none">New companies cannot register here</h1>
        <p className="mt-2 text-sm text-slate-600">If your company uses this app, ask your admin for an invite. Otherwise ask the person who runs this app.</p>
        <p className="mt-6 text-center text-sm">
          <Link href="/login" className="font-medium text-brand-700 hover:underline">Sign in</Link>
        </p>
      </Card>
    );
  }

  return (
    <Card className="p-8">
      <h1 className="text-xl font-semibold text-slate-900">Register your company</h1>
      <p className="mt-1 text-sm text-slate-600">You become the company admin. A short guide then helps you set it up.</p>
      <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-6 space-y-4">
        <ErrorBanner message={error} />
        <Field label="Company name">
          <Input name="companyName" required maxLength={120} autoFocus />
        </Field>
        <Field label="Base currency" hint="Expenses are recorded and reimbursed in this currency.">
          <Select name="baseCurrency" defaultValue="INR">
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Your name">
          <Input name="adminName" required maxLength={120} autoComplete="name" />
        </Field>
        <Field label="Work email">
          <Input name="email" type="email" required autoComplete="email" />
        </Field>
        <Field label="Password" hint="At least 12 characters.">
          <Input name="password" type="password" required minLength={12} autoComplete="new-password" />
        </Field>
        <Field label="Confirm password">
          <Input name="confirm" type="password" required minLength={12} autoComplete="new-password" />
        </Field>
        <Button type="submit" disabled={busy} className="w-full">
          {busy ? 'Creating…' : 'Create company'}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-600">
        Already registered?{' '}
        <Link href="/login" className="font-medium text-brand-700 hover:underline">
          Sign in
        </Link>
      </p>
    </Card>
  );
}
