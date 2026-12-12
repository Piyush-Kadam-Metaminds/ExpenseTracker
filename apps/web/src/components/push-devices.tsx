'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { day } from '@/lib/format';
import { pushSupported, thisEndpoint, turnOff, turnOn, type PushDevice, type PushSettings } from '@/lib/push';
import { Button, Card, ErrorBanner, Notice, Spinner } from './ui';

/** Notifications on this person's phones and computers. Shows nothing where the installation has no push keys. */
export function PushDevicesCard() {
  const [settings, setSettings] = useState<PushSettings | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const status = useRef<HTMLDivElement>(null);
  // The button that was pressed is gone by then.
  useEffect(() => {
    if (done) status.current?.focus();
  }, [done]);

  const load = useCallback(async () => {
    const [s, endpoint] = await Promise.all([api<PushSettings>('/push'), thisEndpoint()]);
    setHere(endpoint);
    setSettings(s);
  }, []);
  useEffect(() => {
    load().catch((e: unknown) => setError(errorMessage(e)));
  }, [load]);

  async function run(change: () => Promise<unknown>, message: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await change();
      await load();
      setDone(message);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (settings && settings.publicKey === null) return null;
  const isHere = (d: PushDevice) => d.endpoint === here;
  const onHere = settings?.devices.some(isHere) ?? false;
  return (
    <Card className="max-w-lg p-6">
      <h2 id="devices" className="text-base font-semibold text-slate-900">Notifications on your devices</h2>
      <p className="mt-1 text-sm text-slate-600">
        Get approvals and updates on this phone or computer, and approve a claim straight from the notification. They show names, amounts and merchants, also on a locked screen if your device allows it. Anyone who can use the device can approve from them.
      </p>
      <div className="mt-4 space-y-4">
        <ErrorBanner message={error} />
        <div role="status" ref={status} tabIndex={-1} className="focus:outline-none">{done && <Notice>{done}</Notice>}</div>
        {!settings ? (
          error ? null : <Spinner />
        ) : (
          <>
            {settings.devices.length > 0 && (
              <ul className="divide-y divide-slate-100 text-sm">
                {settings.devices.map((d) => (
                  <li key={d.id} className="flex items-center justify-between gap-4 py-2">
                    <span className="text-slate-900">
                      {d.label}
                      {isHere(d) && <span className="text-slate-500"> (this device)</span>}
                      <span className="block text-xs text-slate-500">Since {day(d.createdAt)}</span>
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={`Turn off on ${d.label}${isHere(d) ? ', this device' : ''}`}
                      onClick={() => void run(() => turnOff(d), `Turned off on ${d.label}.`)}
                    >
                      Turn off
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {!onHere &&
              (pushSupported() ? (
                <Button type="button" onClick={() => void run(() => turnOn(settings.publicKey!), 'Turned on for this device.')}>
                  {busy ? 'Please wait…' : 'Turn on for this device'}
                </Button>
              ) : (
                <p className="text-sm text-slate-600">
                  This browser cannot show them. On an iPhone or iPad, add this site to your Home Screen from the Share menu and open it from there.
                </p>
              ))}
          </>
        )}
      </div>
    </Card>
  );
}
