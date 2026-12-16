'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { dropOthers, turnOffHere } from '@/lib/push';
import { useUnreadCount } from '@/lib/notifications';
import type { Role } from '@/lib/types';
import { useSession } from './session';

const NAV: { href: string; label: string; roles?: Role[]; only?: 'approves' | 'seesBudgets' }[] = [
  { href: '/overview', label: 'Overview', roles: ['FINANCE', 'ADMIN', 'AUDITOR'] },
  { href: '/expenses', label: 'My expenses' },
  { href: '/approvals', label: 'Approvals', only: 'approves' },
  { href: '/finance', label: 'Payouts', roles: ['FINANCE', 'ADMIN', 'AUDITOR'] },
  { href: '/budgets', label: 'Budgets', only: 'seesBudgets' },
  { href: '/analytics', label: 'Analytics' },
  { href: '/admin/people', label: 'People', roles: ['ADMIN', 'AUDITOR'] },
  { href: '/admin/organization', label: 'Organization', roles: ['ADMIN', 'AUDITOR'] },
  { href: '/admin/approvals', label: 'Approval rules', roles: ['ADMIN', 'AUDITOR'] },
  { href: '/admin/policies', label: 'Spending rules', roles: ['ADMIN', 'AUDITOR'] },
  { href: '/admin/audit', label: 'Audit log', roles: ['ADMIN', 'AUDITOR'] },
];

type Area = { href: string; roles?: Role[] };

// The pages under the menu's entries, and the admin pages it has no entry for: setup, and the bank file,
// which finance and auditors also read. The most specific match counts.
const AREAS: Area[] = [...NAV, { href: '/admin', roles: ['ADMIN', 'AUDITOR'] }, { href: '/admin/bank-file', roles: ['ADMIN', 'FINANCE', 'AUDITOR'] }];

/**
 * Whether the person's roles allow the area a page belongs to. After a session ends on a page, the next
 * person to sign in on that browser is sent back to it; one their roles do not allow goes to My expenses
 * instead of showing "You do not have permission for this action". `approves` and `seesBudgets` are left
 * out: they are read once at sign-in and can become true meanwhile, and those pages refuse nobody.
 */
function canOpen(pathname: string, has: (...roles: Role[]) => boolean): boolean {
  const area = AREAS.filter((a) => pathname === a.href || pathname.startsWith(`${a.href}/`)).sort((a, b) => b.href.length - a.href.length)[0];
  return !area?.roles || has(...area.roles);
}

export function AppShell({ children }: { children: ReactNode }) {
  const { me, has } = useSession();
  const pathname = usePathname();
  const router = useRouter();
  const unread = useUnreadCount(pathname);
  const allowed = canOpen(pathname, has);

  useEffect(() => {
    if (!allowed) router.replace('/expenses');
  }, [allowed, router]);

  useEffect(() => {
    void dropOthers();
  }, [me.id]);

  async function signOut() {
    // Someone else may use this browser next.
    await turnOffHere();
    await api('/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  }

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 py-3 sm:px-6">
          <Link href="/expenses" className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-brand-600 text-xs font-bold text-white">ET</span>
            <span className="hidden sm:inline">{me.tenant.name}</span>
          </Link>
          <nav className="flex flex-1 flex-wrap gap-1" aria-label="Main">
            {NAV.filter((n) => (!n.roles || has(...n.roles)) && (!n.only || me[n.only])).map((n) => {
              // An open expense can belong to someone else, so only the lists and New expense light up My expenses.
              const active =
                pathname === n.href ||
                (n.href === '/expenses' ? pathname === '/expenses/new' || pathname === '/expense-reports' : pathname.startsWith(`${n.href}/`));
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-md px-2 py-1.5 text-sm font-medium ${
                    active ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="flex items-center gap-3 text-sm">
            <Link
              href="/notifications"
              aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
              className="relative rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <svg aria-hidden viewBox="0 0 20 20" fill="currentColor" className="h-5 w-5">
                <path d="M10 2a5 5 0 0 0-5 5v2.6l-1.4 2.8A1 1 0 0 0 4.5 14h11a1 1 0 0 0 .9-1.6L15 9.6V7a5 5 0 0 0-5-5Zm0 16a2.5 2.5 0 0 1-2.45-2h4.9A2.5 2.5 0 0 1 10 18Z" />
              </svg>
              {unread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-semibold leading-none text-white">
                  {unread > 99 ? '99+' : unread}
                </span>
              )}
            </Link>
            <Link href="/account" className="hidden rounded-md px-2 py-1 text-slate-600 hover:bg-slate-100 hover:text-slate-900 md:inline">
              {me.name}
            </Link>
            <button onClick={() => void signOut()} className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900">
              Sign out
            </button>
          </div>
        </div>
      </header>
      {me.needsSetup && pathname !== '/admin/setup' && (
        <p className="border-b border-brand-100 bg-brand-50 px-4 py-2 text-center text-sm text-brand-800">
          Your company is not set up yet. <Link href="/admin/setup" className="font-medium underline">Go on with the setup</Link>
        </p>
      )}
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{allowed ? children : null}</main>
    </div>
  );
}
