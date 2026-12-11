'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import type { Me, Role } from '@/lib/types';

interface SessionValue {
  me: Me;
  has: (...roles: Role[]) => boolean;
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);

  const refresh = useCallback(async () => {
    setMe(await api<Me>('/auth/me'));
  }, []);

  useEffect(() => {
    refresh().catch((e: unknown) => {
      // On a 401, api() has already sent the browser to /login with the page to return to.
      if (!(e instanceof ApiError && e.status === 401)) window.location.href = '/login';
    });
  }, [refresh]);

  if (!me) return <p className="p-10 text-center text-sm text-slate-500">Loading…</p>;
  const has = (...roles: Role[]) => roles.some((r) => me.roles.includes(r));
  return <SessionContext.Provider value={{ me, has, refresh }}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
