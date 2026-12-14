'use client';

import { useState, type FormEvent } from 'react';
import { BankDetailsCard } from '@/components/bank-details';
import { CompanyForBillsCard } from '@/components/company-for-bills';
import { DelegationsCard } from '@/components/delegations';
import { PushDevicesCard } from '@/components/push-devices';
import { EmailReportsCard } from '@/components/email-reports';
import { useSession } from '@/components/session';
import { TwoStepCard } from '@/components/two-step';
import { Button, Card, ErrorBanner, Field, Input, Notice, PageHeader } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { onHere, turnOn } from '@/lib/push';

export default function AccountPage() {
  const { me, has } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [devicesVersion, setDevicesVersion] = useState(0);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    if (f.get('newPassword') !== f.get('confirm')) {
      setError('The two new passwords do not match');
      return;
    }
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const publicKey = await onHere();
      await api('/auth/change-password', { body: { currentPassword: f.get('currentPassword'), newPassword: f.get('newPassword') } });
      form.reset();
      setDone(true);
      // A new password turns notifications off everywhere; keep them on here, where the person is.
      if (publicKey) await turnOn(publicKey).catch(() => undefined);
      setDevicesVersion((v) => v + 1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Your account" description={`${me.name} · ${me.email}`} />
      <div className="space-y-6">
      {has('EMPLOYEE', 'MANAGER', 'FINANCE', 'ADMIN') && <DelegationsCard />}
      {has('EMPLOYEE', 'MANAGER', 'FINANCE', 'ADMIN') && <BankDetailsCard />}
      <CompanyForBillsCard />
      <PushDevicesCard key={devicesVersion} />
      <EmailReportsCard />
      <TwoStepCard onDevicesForgotten={() => setDevicesVersion((v) => v + 1)} />
      <Card className="max-w-lg p-6">
        <h2 className="text-base font-semibold text-slate-900">Change password</h2>
        <p className="mt-1 text-sm text-slate-600">You stay signed in here. Every other device is signed out and stops getting notifications.</p>
        <form method="post" onSubmit={(e) => void onSubmit(e)} className="mt-5 space-y-4">
          <ErrorBanner message={error} />
          {done && <Notice>Password changed. Other devices have been signed out.</Notice>}
          <Field label="Current password">
            <Input name="currentPassword" type="password" required autoComplete="current-password" />
          </Field>
          <Field label="New password" hint="At least 12 characters.">
            <Input name="newPassword" type="password" required minLength={12} autoComplete="new-password" />
          </Field>
          <Field label="Confirm new password">
            <Input name="confirm" type="password" required minLength={12} autoComplete="new-password" />
          </Field>
          <Button type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Change password'}
          </Button>
        </form>
      </Card>
      </div>
    </>
  );
}
