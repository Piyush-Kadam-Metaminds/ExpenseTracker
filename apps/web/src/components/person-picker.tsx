import type { Person } from '@/lib/types';

export const SMALL_SELECT = 'max-w-44 rounded-md border-0 py-1 pl-2 pr-7 text-xs text-slate-700 ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-brand-600';

/** A small select for who heads a department or manages a project; saving happens on change. */
export function PersonPicker({
  label,
  empty,
  value,
  current,
  people,
  disabled,
  onChange,
}: {
  label: string;
  empty: string;
  value: string;
  current?: { id: string; name: string } | null;
  people: Person[];
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={SMALL_SELECT}
    >
      <option value="">{empty}</option>
      {current && !people.some((p) => p.id === current.id) && <option value={current.id}>{current.name} (inactive)</option>}
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}
