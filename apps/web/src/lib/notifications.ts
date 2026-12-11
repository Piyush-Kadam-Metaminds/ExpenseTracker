'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

const CHANGED = 'et:notifications-changed';

/** Tells every unread badge on the page to refresh, after something was marked read. */
export function notificationsChanged() {
  window.dispatchEvent(new Event(CHANGED));
}

/** Unread count for the header badge: on load, every minute, when the tab regains focus, and on change. */
export function useUnreadCount(pathname: string) {
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(() => {
    api<{ unread: number }>('/notifications/unread-count')
      .then((r) => setUnread(r.unread))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh, pathname]);
  useEffect(() => {
    const timer = window.setInterval(refresh, 60_000);
    const onFocus = () => document.visibilityState === 'visible' && refresh();
    window.addEventListener(CHANGED, refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(CHANGED, refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [refresh]);
  return unread;
}
