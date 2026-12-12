'use client';

import Link from 'next/link';
import { day, money } from '@/lib/format';
import type { ExpenseListItem } from '@/lib/types';
import { StatusBadge } from './ui';

export function ExpenseTable({
  items,
  showOwner = false,
  approverId,
}: {
  items: ExpenseListItem[];
  showOwner?: boolean;
  /** On the Approvals list: the reader, so claims they are covering for someone else say so. */
  approverId?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
          <tr>
            <th scope="col" className="px-4 py-3">Date</th>
            {showOwner && <th scope="col" className="px-4 py-3">Employee</th>}
            <th scope="col" className="px-4 py-3">Merchant</th>
            <th scope="col" className="px-4 py-3">Category</th>
            <th scope="col" className="px-4 py-3 text-right">Amount</th>
            <th scope="col" className="px-4 py-3">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((e) => (
            <tr key={e.id} className="hover:bg-slate-50">
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{day(e.expenseDate)}</td>
              {showOwner && <td className="px-4 py-3 text-slate-900">{e.user.name}</td>}
              <td className="px-4 py-3">
                <Link href={`/expenses/${e.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">
                  {e.merchant}
                </Link>
                {e.project && <span className="ml-2 text-xs text-slate-500">{e.project.code}</span>}
                {e._count.receipts === 0 && <span className="ml-2 text-xs text-slate-400">no receipt</span>}
                {approverId && e.approver && e.approver.id !== approverId && (
                  <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">for {e.approver.name}</span>
                )}
              </td>
              <td className="px-4 py-3 text-slate-600">{e.category.name}</td>
              <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-slate-900">
                {money(e.amount, e.currency)}
              </td>
              <td className="px-4 py-3">
                <StatusBadge status={e.status} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
