'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { day, money } from '@/lib/format';
import type { ExpenseListItem } from '@/lib/types';
import { StatusBadge } from './ui';

export function ExpenseTable({
  items,
  showOwner = false,
  approverId,
  selection,
  inReport = false,
  action,
}: {
  items: ExpenseListItem[];
  showOwner?: boolean;
  /** On the Approvals list: the reader, so claims they are covering for someone else say so. */
  approverId?: string;
  /** On the page of a report, where each row would name the same one. */
  inReport?: boolean;
  /** Adds a column with what can be done with a claim. */
  action?: (e: ExpenseListItem) => ReactNode;
  /** Adds a checkbox to each row. */
  selection?: { ids: ReadonlySet<string>; disabled: boolean; onChange: (ids: Set<string>) => void };
}) {
  const allSelected = !!selection && items.every((e) => selection.ids.has(e.id));
  const toggle = (id: string) => {
    if (!selection) return;
    const ids = new Set(selection.ids);
    if (!ids.delete(id)) ids.add(id);
    selection.onChange(ids);
  };
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
          <tr>
            {selection && (
              <th scope="col" className="w-10 py-3 pl-4">
                <input
                  type="checkbox"
                  aria-label="Select all shown"
                  className="h-4 w-4 rounded border-slate-300 text-brand-600"
                  checked={allSelected}
                  disabled={selection.disabled}
                  onChange={() => selection.onChange(new Set(allSelected ? [] : items.map((e) => e.id)))}
                />
              </th>
            )}
            <th scope="col" className="px-4 py-3">Date</th>
            {showOwner && <th scope="col" className="px-4 py-3">Employee</th>}
            <th scope="col" className="px-4 py-3">Merchant</th>
            <th scope="col" className="px-4 py-3">Category</th>
            <th scope="col" className="px-4 py-3 text-right">Amount</th>
            <th scope="col" className="px-4 py-3">Status</th>
            {action && <th scope="col" className="px-4 py-3"><span className="sr-only">Action</span></th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((e) => (
            <tr key={e.id} className="hover:bg-slate-50">
              {selection && (
                <td className="w-10 py-3 pl-4">
                  <input
                    type="checkbox"
                    aria-label={`Select ${e.merchant}, ${money(e.amount, e.currency)}, ${e.user.name}`}
                    className="h-4 w-4 rounded border-slate-300 text-brand-600"
                    checked={selection.ids.has(e.id)}
                    disabled={selection.disabled}
                    onChange={() => toggle(e.id)}
                  />
                </td>
              )}
              <td className="whitespace-nowrap px-4 py-3 text-slate-600">{day(e.expenseDate)}</td>
              {showOwner && <td className="px-4 py-3 text-slate-900">{e.user.name}</td>}
              <td className="px-4 py-3">
                <Link href={`/expenses/${e.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">
                  {e.merchant}
                </Link>
                {e.project && <span className="ml-2 text-xs text-slate-500">{e.project.code}</span>}
                {e._count.receipts === 0 && !e.missingReceiptReason && <span className="ml-2 text-xs text-slate-400">no receipt</span>}
                {!inReport && e.report && (
                  <span className="mt-1 block text-xs text-slate-500">
                    In <Link href={`/expense-reports/${e.report.id}`} className="text-brand-700 hover:underline">{e.report.title}</Link>
                  </span>
                )}
                {e.missingReceiptReason && <span className="mt-1 block max-w-md break-words text-xs text-amber-800">Receipt declared missing: {e.missingReceiptReason}</span>}
                {showOwner && e.brokenRules > 0 && (
                  <span className="ml-2 whitespace-nowrap rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800 ring-1 ring-inset ring-amber-200">breaks {e.brokenRules === 1 ? 'a rule' : `${e.brokenRules} rules`}</span>
                )}
                {showOwner && e.billedNote?.look && <span className="mt-1 block max-w-md text-xs text-amber-800">{e.billedNote.text}</span>}
                {approverId && e.approver && e.approver.id !== approverId && (
                  <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">for {e.approver.name}</span>
                )}
              </td>
              <td className="px-4 py-3 text-slate-600">{e.category.name}</td>
              <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums text-slate-900">
                {money(e.amount, e.currency)}
                {e.billedAmount && e.billedCurrency && <span className="block text-xs font-normal text-slate-500">{money(e.billedAmount, e.billedCurrency, 3)}</span>}
              </td>
              <td className="px-4 py-3">
                <StatusBadge status={e.status} />
                {e.expectedPayDate && <span className="ml-2 whitespace-nowrap text-xs text-slate-500">expected {day(e.expectedPayDate)}</span>}
              </td>
              {action && <td className="whitespace-nowrap px-4 py-3 text-right">{action(e)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
