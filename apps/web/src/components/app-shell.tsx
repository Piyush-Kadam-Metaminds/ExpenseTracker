'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { api } from '@/lib/api';
import type { Role } from '@/lib/types';
import { useSession } from './session';

const NAV: { href: string; label: string; roles?: Role[] }[] = [
  { href: '/expenses', label: 'My expenses' },
  { href: '/approvals', label: 'Approvals', roles: ['MANAGER', 'ADMIN'] },
  { href: '/finance', label: 'Payouts', roles: ['FINANCE', 'ADMIN', 'AUDITOR'] },
  { href: '/admin/people', label: 'People', roles: ['ADMIN', 'AUDITOR'] },
  { href: '/admin/organization', label: 'Organization', roles: ['ADMIN'] },
];

export function AppShell({ children }: { children: ReactNode }) {
  const { me, has } = useSession();
  const pathname = usePathname();

  async function signOut() {
    await api('/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  }

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-3 sm:px-6">
          <Link href="/expenses" className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-brand-600 text-xs font-bold text-white">ET</span>
            <span className="hidden sm:inline">{me.tenant.name}</span>
          </Link>
          <nav className="flex flex-1 flex-wrap gap-1" aria-label="Main">
            {NAV.filter((n) => !n.roles || has(...n.roles)).map((n) => {
              // An open expense can belong to someone else, so only the list and New expense light up My expenses.
              const active =
                pathname === n.href ||
                (n.href === '/expenses' ? pathname === '/expenses/new' : pathname.startsWith(`${n.href}/`));
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                    active ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-slate-600 md:inline">{me.name}</span>
            <button onClick={() => void signOut()} className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
