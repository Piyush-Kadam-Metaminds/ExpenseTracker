'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import type { BankDetails } from '@/lib/types';
import { useSession } from './session';
import { Button, Card, ErrorBanner, Field, Input, Notice, Spinner } from './ui';

/** Where this person is reimbursed. The full account number is never shown again once saved. */
export function BankDetailsCard() {
  const { me, refresh } = useSession();
  const [account, setAccount] = useState<BankDetails | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    api<{ account: BankDetails | null }>('/me/bank-details')
      .then((r) => {
        if (!current) return;
        setAccount(r.account);
        setLoaded(true);
      })
      .catch((e: unknown) => current && setError(errorMessage(e)));
    return () => {
      current = false;
    };
  }, []);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await fn();
      // Clears or brings back the reminder on My expenses; saving worked either way.
      await refresh().catch(() => undefined);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const digits = (name: string) => String(f.get(name)).replace(/\s/g, '');
    if (digits('accountNumber') !== digits('again')) {
      setDone(null);
      setError('The two account numbers do not match');
      return;
    }
    void run(async () => {
      const body = { holderName: f.get('holderName'), accountNumber: f.get('accountNumber'), ifsc: f.get('ifsc'), currentPassword: f.get('currentPassword') };
      const r = await api<{ account: BankDetails }>('/me/bank-details', { method: 'PUT', body });
      setAccount(r.account);
      setEditing(false);
      setDone('Bank details saved. We sent you an email to confirm the change.');
    });
  }

  function remove() {
    if (!window.confirm('Remove your bank details? Finance will not be able to pay you by bank file until you add them again.')) return;
    void run(async () => {
      await api('/me/bank-details', { method: 'DELETE' });
      setAccount(null);
      setDone('Bank details removed.');
    });
  }

  return (
    <Card className="max-w-lg p-6">
      <h2 className="text-base font-semibold text-slate-900">Bank details</h2>
      <p className="mt-1 text-sm text-slate-600">
        Where your company reimburses you. They are stored encrypted. Only the bank payment file that finance downloads contains them in full.
      </p>
      <div className="mt-5 space-y-4">
        {done && <Notice>{done}</Notice>}
        {!loaded ? (
          error ? <ErrorBanner message={error} /> : <Spinner />
        ) : editing || !account ? (
          <form method="post" onSubmit={save} autoComplete="off" className="space-y-4">
            <Field label="Name on the account" hint="Exactly as your bank has it.">
              <Input name="holderName" required maxLength={100} defaultValue={account?.holderName} disabled={busy} />
            </Field>
            <Field label="Account number">
              <Input name="accountNumber" required inputMode="numeric" maxLength={32} autoComplete="off" disabled={busy} />
            </Field>
            <Field label="Account number again">
              <Input name="again" required inputMode="numeric" maxLength={32} autoComplete="off" disabled={busy} onPaste={(e) => e.preventDefault()} />
            </Field>
            <Field label="IFSC" hint="11 characters, on your cheque book or bank app.">
              <Input name="ifsc" required maxLength={14} defaultValue={account?.ifsc} className="uppercase" disabled={busy} />
            </Field>
            {/* Browsers fill the login email into the text box before a password; this gives them the right one, so it does not land in the IFSC. */}
            <input type="text" name="username" autoComplete="username" value={me.email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
            {/* "new-password" stops browsers filling a saved password in by themselves, which would let anyone at an unlocked computer through. */}
            <Field label="Your password" hint="So nobody else can change where your money goes.">
              <Input name="currentPassword" type="password" required autoComplete="new-password" disabled={busy} />
            </Field>
            <ErrorBanner message={error} />
            <div className="flex gap-3">
              <Button type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save bank details'}
              </Button>
              {account && (
                <Button type="button" variant="secondary" disabled={busy} onClick={() => {
                  setError(null);
                  setEditing(false);
                }}>
                  Cancel
                </Button>
              )}
            </div>
          </form>
        ) : (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
              <dt className="text-slate-500">Name</dt>
              <dd className="text-slate-900">{account.holderName}</dd>
              <dt className="text-slate-500">Account</dt>
              <dd className="tabular-nums text-slate-900">ending {account.ending}</dd>
              <dt className="text-slate-500">IFSC</dt>
              <dd className="text-slate-900">{account.ifsc}</dd>
              <dt className="text-slate-500">Last saved</dt>
              <dd className="text-slate-900">{dateTime(account.updatedAt)}</dd>
            </dl>
            <ErrorBanner message={error} />
            <div className="flex gap-3">
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setDone(null);
                  setError(null);
                  setEditing(true);
                }}
              >
                Change
              </Button>
              <Button type="button" variant="danger" disabled={busy} onClick={remove}>
                Remove
              </Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
