'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { onHere, turnOn } from '@/lib/push';
import { useSession } from './session';
import { QrCode } from './qr-code';
import { Button, Card, ErrorBanner, Field, Input, Notice, Spinner } from './ui';

/** `asksCode` is false without an app, and for a short time after signing in with a recovery code. */
interface Status { app: boolean; asksCode: boolean; required: boolean; recoveryCodesLeft: number }
type Change = 'app' | 'recovery-codes' | 'app/remove';
/** What the card shows: the state, a question for the password, the key for the app, or the recovery codes. */
type View = { name: 'status' } | { name: 'confirm'; change: Change } | { name: 'scan'; secret: string; uri: string } | { name: 'codes'; codes: string[]; setUp: boolean };

const QUESTION: Record<Change, { title: string; button: string }> = {
  app: { title: 'First, confirm that it is you.', button: 'Continue' },
  'recovery-codes': { title: 'The recovery codes you have now will stop working.', button: 'Make new codes' },
  'app/remove': { title: 'Your app and recovery codes will stop working.', button: 'Remove the app' },
};

/** The second step of signing in, for the person signed in. */
export function TwoStepCard({ onDevicesForgotten }: { onDevicesForgotten: () => void }) {
  const { me } = useSession();
  const [status, setStatus] = useState<Status | null>(null);
  const [view, setView] = useState<View>({ name: 'status' });
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const load = () => api<Status>('/me/two-step').then(setStatus);
  useEffect(() => {
    load().catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  /** Each view replaces the last, so the keyboard continues from the heading. */
  function show(next: View, message: string | null = null) {
    setView(next);
    setError(null);
    setDone(message);
    setCopied(false);
    heading.current?.focus();
  }

  /** Adding or removing the app turns notifications off on every device. Keeps them on here, where the person is. */
  async function keepNotifications<T>(change: () => Promise<T>): Promise<T> {
    const publicKey = await onHere();
    const result = await change();
    if (publicKey) await turnOn(publicKey).catch(() => undefined);
    onDevicesForgotten();
    return result;
  }

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function confirm(e: FormEvent<HTMLFormElement>, change: Change) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const body = { currentPassword: f.get('currentPassword'), code: f.get('code') || undefined };
    void run(async () => {
      if (change === 'app') return show({ name: 'scan', ...(await api<{ secret: string; uri: string }>('/me/two-step/app', { body })) });
      if (change === 'recovery-codes') {
        const r = await api<{ recoveryCodes: string[] }>('/me/two-step/recovery-codes', { body });
        return show({ name: 'codes', codes: r.recoveryCodes, setUp: false });
      }
      await keepNotifications(() => api('/me/two-step/app/remove', { body }));
      await load();
      show({ name: 'status' }, 'Authenticator app removed. Other devices have been signed out and get no more notifications.');
    });
  }

  function finish(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = new FormData(e.currentTarget).get('code');
    void run(async () => {
      const r = await keepNotifications(() => api<{ recoveryCodes: string[] }>('/me/two-step/app/confirm', { body: { code } }));
      show({ name: 'codes', codes: r.recoveryCodes, setUp: true });
    });
  }

  const cancel = <Button type="button" variant="secondary" onClick={() => show({ name: 'status' })}>Cancel</Button>;

  return (
    <Card className="max-w-lg p-6">
      <h2 ref={heading} tabIndex={-1} className="text-base font-semibold text-slate-900 outline-none">Two-step sign-in</h2>
      <div className="mt-1 space-y-4 text-sm text-slate-600">
        <div role="status">{done && <Notice>{done}</Notice>}</div>
        {!status && (error ? <ErrorBanner message={error} /> : <Spinner />)}

        {status && view.name === 'status' && (
          <>
            <p>
              {status.app
                ? 'After your password, you enter a code from your authenticator app.'
                : status.required
                  ? 'After your password, you enter a code that we email to you, because you are in finance or an admin. An authenticator app is safer: it also protects you if someone gets into your email.'
                  : 'You sign in with your password alone. An authenticator app on your phone keeps others out even if they learn it.'}
            </p>
            {status.app && (
              <p className={status.recoveryCodesLeft < 3 ? 'font-medium text-amber-800' : undefined}>
                {status.recoveryCodesLeft === 0 ? 'You have no recovery codes left. Make new ones now, or losing your phone locks you out.' : `${status.recoveryCodesLeft} recovery ${status.recoveryCodesLeft === 1 ? 'code' : 'codes'} left.`}
              </p>
            )}
            {status.app && !status.asksCode && <p className="font-medium text-amber-800">You signed in with a recovery code. If you lost your phone, move to another one now: in the next few minutes you need only your password for it.</p>}
            <div className="flex flex-wrap gap-3">
              <Button type="button" variant={status.app ? 'secondary' : 'primary'} onClick={() => show({ name: 'confirm', change: 'app' })}>{status.app ? 'Move to another phone' : 'Set up an authenticator app'}</Button>
              {status.app && <Button type="button" variant="secondary" onClick={() => show({ name: 'confirm', change: 'recovery-codes' })}>New recovery codes</Button>}
              {status.app && <Button type="button" variant="danger" onClick={() => show({ name: 'confirm', change: 'app/remove' })}>Remove</Button>}
            </div>
          </>
        )}

        {status && view.name === 'confirm' && (
          <form method="post" onSubmit={(e) => confirm(e, view.change)} className="space-y-4">
            <p>{QUESTION[view.change].title}{view.change === 'app/remove' && (status.required ? ' You will get codes by email again.' : ' You will sign in with your password alone.')}</p>
            <input type="text" name="username" autoComplete="username" value={me.email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />
            <Field label="Your password">
              <Input name="currentPassword" type="password" required autoComplete="current-password" />
            </Field>
            {status.asksCode && (
              <Field label="Code from your app, or a recovery code">
                <Input name="code" required maxLength={40} autoComplete="one-time-code" spellCheck={false} />
              </Field>
            )}
            <ErrorBanner message={error} />
            <div className="flex gap-3">
              <Button type="submit" variant={view.change === 'app/remove' ? 'danger' : 'primary'} aria-disabled={busy}>{busy ? 'Checking…' : QUESTION[view.change].button}</Button>
              {cancel}
            </div>
          </form>
        )}

        {view.name === 'scan' && (
          <form method="post" onSubmit={finish} className="space-y-4">
            <p>Scan this with an authenticator app, such as Google Authenticator, Microsoft Authenticator or your password manager.</p>
            <QrCode text={view.uri} label="QR code for your authenticator app" />
            <p>
              Cannot scan it? Enter this key in the app: <code className="break-all font-mono text-slate-900">{view.secret.replace(/(.{4})(?=.)/g, '$1 ')}</code>
            </p>
            <Field label="The 6-digit code your app shows now">
              <Input name="code" required maxLength={10} inputMode="numeric" autoComplete="one-time-code" />
            </Field>
            <ErrorBanner message={error} />
            <div className="flex gap-3">
              <Button type="submit" aria-disabled={busy}>{busy ? 'Checking…' : 'Turn on'}</Button>
              {cancel}
            </div>
          </form>
        )}

        {view.name === 'codes' && (
          <>
            <Notice>{view.setUp ? 'Your authenticator app is on. Other devices have been signed out and get no more notifications.' : 'You have new recovery codes. The old ones no longer work.'}</Notice>
            <p>Save these recovery codes somewhere other than your phone. Each one signs you in once if you lose it. They are shown only now.</p>
            <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-slate-900">
              {view.codes.map((c) => <li key={c}>{c}</li>)}
            </ul>
            <ErrorBanner message={error} />
            <div className="flex gap-3">
              <Button type="button" variant="secondary" onClick={() => void run(async () => { await navigator.clipboard.writeText(view.codes.join('\n')); setCopied(true); })}>
                {copied ? 'Copied' : 'Copy them'}
              </Button>
              <Button type="button" onClick={() => void run(async () => { await load(); show({ name: 'status' }); })}>I have saved them</Button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}
