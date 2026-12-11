'use client';

import { Button } from './ui';

export function LoadMore({
  shown,
  total,
  onClick,
  busy,
  error,
}: {
  shown: number;
  total: number;
  onClick: () => void;
  busy: boolean;
  error?: string | null;
}) {
  if (shown >= total) return null;
  return (
    <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
      <span>
        Showing {shown} of {total}
        {error && <span className="ml-3 text-red-700">Could not load more: {error}</span>}
      </span>
      <Button variant="secondary" onClick={onClick} disabled={busy}>
        {busy ? 'Loading…' : error ? 'Try again' : 'Show more'}
      </Button>
    </div>
  );
}
