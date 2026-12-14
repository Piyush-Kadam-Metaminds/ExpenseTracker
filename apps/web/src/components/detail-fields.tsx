import { day } from '@/lib/format';
import type { CategoryField, Details, FieldType } from '@/lib/types';
import { Field, Input, Select } from './ui';

const PREFIX = 'detail.';
const inputType: Partial<Record<FieldType, string>> = { NUMBER: 'number', DATE: 'date', MONTH: 'month', TIME: 'time' };

/** The inputs for a category's own fields. Read them with detailsFrom. */
export function DetailFields({ fields, initial = {} }: { fields: CategoryField[]; initial?: Details }) {
  return fields.filter((f) => f.active).map((f) => {
    const value = initial[f.key];
    const name = PREFIX + f.key;
    return (
      <Field key={f.key} label={f.label} hint={f.required ? 'Needed to submit.' : undefined}>
        {f.type === 'CHOICE' ? (
          <Select name={name} defaultValue={value ?? ''}>
            <option value="">Choose one</option>
            {value !== undefined && !f.options?.includes(String(value)) && <option value={value}>{value} (no longer in the list)</option>}
            {f.options?.map((o) => <option key={o}>{o}</option>)}
          </Select>
        ) : (
          <Input
            name={name}
            type={inputType[f.type] ?? 'text'}
            defaultValue={value}
            {...(f.type === 'TEXT' && { maxLength: 200 })}
            {...(f.type === 'NUMBER' && { min: 0, max: 1_000_000_000, step: 0.01, inputMode: 'decimal' as const })}
            {...(f.type === 'MONTH' && { placeholder: 'YYYY-MM', pattern: '(19|20)[0-9]{2}-(0[1-9]|1[0-2])', title: 'A month as YYYY-MM' })}
          />
        )}
      </Field>
    );
  });
}

export function detailsFrom(fields: CategoryField[], form: FormData): Details {
  const answers = fields.filter((f) => f.active).map((f) => [f.key, f.type, String(form.get(PREFIX + f.key) ?? '').trim()] as const);
  return Object.fromEntries(answers.filter(([, , v]) => v !== '').map(([key, type, v]) => [key, type === 'NUMBER' ? Number(v) : v]));
}

export function detailText(field: CategoryField, value: string | number): string {
  if (field.type === 'DATE') return day(String(value));
  if (field.type === 'MONTH') return new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}-01T00:00:00Z`));
  return field.type === 'NUMBER' ? Number(value).toLocaleString('en-IN') : String(value);
}
