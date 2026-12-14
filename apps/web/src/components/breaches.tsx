import type { Breach } from '@/lib/types';

/** Said after each rule. One that only warns needs nothing more. */
const THEN = { WARN: '', EXTRA_APPROVAL: ' Someone in finance must approve it too.', BLOCK: ' It cannot be submitted like this.' };

/** The spending rules a claim breaks, if any. Once it is decided, what would happen next is no longer said. */
export function Breaches({ items, draft = false, decided = false }: { items: Pick<Breach, 'message' | 'effect'>[]; draft?: boolean; decided?: boolean }) {
  if (items.length === 0) return null;
  return (
    <div className="rounded-md bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
      <p className="font-medium">{draft ? 'Check this against the spending rules' : items.length === 1 ? 'Breaks a spending rule' : `Breaks ${items.length} spending rules`}</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {items.map((b, i) => (
          <li key={i} className="break-words">
            {b.message}
            {!decided && THEN[b.effect]}
          </li>
        ))}
      </ul>
    </div>
  );
}
