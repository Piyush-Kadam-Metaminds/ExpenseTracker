'use client';

import { Button } from './ui';

export function LoadMore({ shown, total, onClick, busy }: { shown: number; total: number; onClick: () => void; busy: boolean }) {
  if (shown >= total) return null;
  return (
    <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
      <span>
        Showing {shown} of {total}
      </span>
      <Button variant="secondary" onClick={onClick} disabled={busy}>
        {busy ? 'Loading…' : 'Show more'}
      </Button>
    </div>
  );
}
