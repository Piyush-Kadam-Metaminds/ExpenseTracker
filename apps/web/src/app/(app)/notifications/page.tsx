'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button, Card, EmptyState, ErrorBanner, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { dateTime } from '@/lib/format';
import { notificationsChanged, type AppNotification } from '@/lib/notifications';
import type { PushSettings } from '@/lib/push';

export default function NotificationsPage() {
  const router = useRouter();
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pushOffered, setPushOffered] = useState(false);

  async function load() {
    try {
      const r = await api<{ items: AppNotification[]; unread: number }>('/notifications?limit=100');
      setItems(r.items);
      setUnread(r.unread);
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  useEffect(() => {
    void load();
    api<PushSettings>('/push').then(
      (s) => setPushOffered(s.publicKey !== null),
      () => undefined,
    );
  }, []);

  async function open(n: AppNotification) {
    if (!n.readAt) {
      await api(`/notifications/${n.id}/read`, { method: 'POST' }).catch(() => undefined);
      notificationsChanged();
    }
    if (n.link) router.push(n.link);
    else void load();
  }

  async function readAll() {
    try {
      await api('/notifications/read-all', { method: 'POST' });
      notificationsChanged();
      await load();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <PageHeader
        title="Notifications"
        description={`Claims waiting for you and decisions on your own claims, newest 100 shown. The same updates are emailed to you.${unread ? ` ${unread} unread.` : ''}`}
        action={unread > 0 ? <Button variant="secondary" onClick={() => void readAll()}>Mark all as read</Button> : undefined}
      />
      {pushOffered && (
        <p className="-mt-2 mb-4 text-sm">
          <Link href="/account#devices" className="font-medium text-brand-700 hover:underline">Get these on your phone or computer</Link>
        </p>
      )}
      <ErrorBanner message={error} />
      <Card>
        {!items ? (
          error ? null : <Spinner />
        ) : items.length === 0 ? (
          <EmptyState title="Nothing yet">You will see approvals and payment updates here.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {items.map((n) => (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => void open(n)}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none"
                >
                  <span
                    aria-hidden
                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : 'bg-brand-600'}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className={`block text-sm ${n.readAt ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>
                      {n.title}
                      {!n.readAt && <span className="sr-only"> (unread)</span>}
                    </span>
                    <span className="mt-0.5 block whitespace-pre-line text-sm text-slate-600">{n.body}</span>
                    <span className="mt-1 block text-xs text-slate-500">{dateTime(n.createdAt)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
