'use client';

import { useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import type { Company } from '@/lib/types';
import { Card, ErrorBanner } from './ui';

/** What a shop needs to make out a bill to the company. Everyone can see it. */
export function CompanyForBillsCard() {
  const [company, setCompany] = useState<Company | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Company>('/company')
      .then(setCompany)
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  if (!company) return error ? <ErrorBanner message={error} /> : null;
  const lines = [
    ['Name', company.legalName ?? company.name],
    ['Address', company.address],
    ['GSTIN', company.gstin],
    ['PAN', company.pan],
  ].filter(([, value]) => value);
  if (lines.length === 1) return null;
  return (
    <Card className="max-w-lg p-6">
      <h2 className="text-base font-semibold text-slate-900">For bills in the company&apos;s name</h2>
      <p className="mt-1 text-sm text-slate-600">Ask shops and suppliers to put this on the bill.</p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        {lines.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-slate-500">{label}</dt>
            <dd className="whitespace-pre-line break-words text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
