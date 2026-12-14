'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSession } from '@/components/session';
import { Button, Card, ErrorBanner, Field, Input, Notice, PageHeader, Select, Spinner, Textarea } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import type { Category, CategoryField, FieldType, Subcategory } from '@/lib/types';

const TYPE_LABEL: Record<FieldType, string> = { TEXT: 'Text', NUMBER: 'Number', DATE: 'Date', MONTH: 'Month', TIME: 'Time', CHOICE: 'One from a list' };

/** `row` keeps an input with its line while lines are added and moved. Saved ones use their own id. */
type FieldRow = Omit<CategoryField, 'key' | 'options'> & { row: string; key?: string; options: string };
type SubRow = Omit<Subcategory, 'id'> & { row: string; id?: string };
interface Draft { updatedAt: string; name: string; glCode: string; receiptRequiredAbove: string; gstCredit: boolean; billable: boolean; active: boolean; fields: FieldRow[]; subcategories: SubRow[] }

const draftOf = (c: Category): Draft => ({
  ...c,
  glCode: c.glCode ?? '',
  fields: c.fields.map((f) => ({ ...f, row: f.key, options: f.options?.join('\n') ?? '' })),
  subcategories: c.subcategories.map((s) => ({ ...s, row: s.id })),
});
let rows = 0;

export default function CategoryPage() {
  const { id } = useParams<{ id: string }>();
  const { me, has } = useSession();
  const [title, setTitle] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  // Read out by screen readers, for changes that are only seen otherwise.
  const [said, setSaid] = useState('');
  const addSub = useRef<HTMLButtonElement>(null);
  const addField = useRef<HTMLButtonElement>(null);
  const canEdit = has('ADMIN');

  useEffect(() => {
    api<Category[]>('/categories?includeInactive=true')
      .then((all) => {
        const c = all.find((x) => x.id === id);
        if (!c) return setError('This category does not exist');
        setTitle(c.name);
        setDraft(draftOf(c));
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, [id]);

  if (!draft) return error ? <ErrorBanner message={error} /> : <Spinner />;

  const set = (change: Partial<Draft>) => {
    setDraft({ ...draft, ...change });
    setSaved(false);
  };
  const setField = (row: string, change: Partial<FieldRow>) => set({ fields: draft.fields.map((f) => (f.row === row ? { ...f, ...change } : f)) });
  const setSub = (row: string, change: Partial<SubRow>) => set({ subcategories: draft.subcategories.map((s) => (s.row === row ? { ...s, ...change } : s)) });
  const moveUp = (i: number) => {
    if (i === 0) return;
    const fields = [...draft.fields];
    [fields[i - 1], fields[i]] = [fields[i], fields[i - 1]];
    set({ fields });
    setSaid(`${fields[i - 1].label || 'The field'} is now number ${i}`);
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    const { name, glCode, receiptRequiredAbove, gstCredit, billable, active, updatedAt, fields, subcategories } = draft;
    try {
      const c = await api<Category>(`/categories/${id}`, {
        method: 'PATCH',
        body: {
          updatedAt, name, glCode, gstCredit, billable, active,
          receiptRequiredAbove: Number(receiptRequiredAbove),
          fields: fields.map(({ key, label, type, required, active, options }) => ({ key, label, type, required, active, ...(type === 'CHOICE' && { options: options.split('\n').map((o) => o.trim()).filter(Boolean) }) })),
          subcategories: subcategories.map((s) => ({ id: s.id, name: s.name, glCode: s.glCode, active: s.active })),
        },
      });
      setTitle(c.name);
      setDraft(draftOf(c));
      setSaved(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const add = 'mt-4 rounded-md bg-white px-3.5 py-2 text-sm font-medium text-slate-800 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 disabled:text-slate-400';
  const check = 'h-4 w-4 rounded border-slate-300 text-brand-600';
  return (
    <>
      <Link href="/admin/organization" className="text-sm text-slate-500 hover:text-slate-800">← Organization</Link>
      <div className="mt-2"><PageHeader title={title} description="Required fields and the receipt limit are checked each time a claim is submitted. The name, GL codes and GST setting also apply to earlier claims." /></div>
      <form method="post" onSubmit={(e) => void save(e)} className="space-y-6">
        <fieldset disabled={!canEdit} className="min-w-0 space-y-6">
        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Settings</h2>
          <div className="mt-4 grid gap-5 sm:grid-cols-3">
            <Field label="Name"><Input required maxLength={80} value={draft.name} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Field label="GL code" hint="The account in your books. Shown in the register."><Input maxLength={30} value={draft.glCode} onChange={(e) => set({ glCode: e.target.value })} /></Field>
            <Field label={`Receipt needed above (${me.tenant.baseCurrency})`}>
              <Input type="number" required min="0" max="999999999" step="0.01" value={draft.receiptRequiredAbove} onChange={(e) => set({ receiptRequiredAbove: e.target.value })} />
            </Field>
          </div>
          <div className="mt-5 flex flex-wrap gap-x-8 gap-y-3 text-sm text-slate-700">
            <label className="flex items-center gap-2"><input type="checkbox" className={check} checked={draft.active} onChange={(e) => set({ active: e.target.checked })} />Can be chosen for new claims</label>
            <label className="flex items-center gap-2"><input type="checkbox" className={check} checked={draft.billable} onChange={(e) => set({ billable: e.target.checked })} />New claims start as billable to the client</label>
            {me.tenant.baseCurrency === 'INR' && (
              <label className="flex items-center gap-2"><input type="checkbox" className={check} checked={draft.gstCredit} onChange={(e) => set({ gstCredit: e.target.checked })} />GST is claimed back</label>
            )}
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">Sub-categories</h2>
          <p className="mt-1 text-sm text-slate-600">People can choose one on a claim. A GL code here replaces the one of the category.</p>
          <ul className="mt-4 space-y-3">
            {draft.subcategories.map((s, i) => (
              <li key={s.row} className="flex flex-wrap items-center gap-3">
                <Input aria-label={`Name of sub-category ${i + 1}`} required maxLength={60} className="!w-56" value={s.name} onChange={(e) => setSub(s.row, { name: e.target.value })} />
                <Input aria-label={`GL code of sub-category ${i + 1}`} placeholder="GL code" maxLength={30} className="!w-32" value={s.glCode ?? ''} onChange={(e) => setSub(s.row, { glCode: e.target.value })} />
                <RowEnd saved={!!s.id} active={s.active} onActive={(active) => setSub(s.row, { active })} onRemove={() => { set({ subcategories: draft.subcategories.filter((x) => x.row !== s.row) }); addSub.current?.focus(); }} />
              </li>
            ))}
          </ul>
          <button type="button" ref={addSub} className={add} onClick={() => set({ subcategories: [...draft.subcategories, { row: `new-${++rows}`, name: '', glCode: null, active: true }] })}>Add a sub-category</button>
        </Card>

        <Card className="p-6">
          <h2 className="text-sm font-semibold text-slate-900">What claims are asked</h2>
          <p className="mt-1 text-sm text-slate-600">Besides date, amount, merchant, project and department. A draft can be saved without the required ones, but not submitted.</p>
          <ul className="mt-4 divide-y divide-slate-100">
            {draft.fields.map((f, i) => (
              <li key={f.row} className="flex flex-wrap items-start gap-3 py-3">
                <Input aria-label={`Name of field ${i + 1}`} required maxLength={60} className="!w-56" value={f.label} onChange={(e) => setField(f.row, { label: e.target.value })} />
                <Select aria-label={`Kind of field ${i + 1}`} className="!w-40" value={f.type} disabled={!!f.key} onChange={(e) => setField(f.row, { type: e.target.value as FieldType })}>
                  {Object.entries(TYPE_LABEL).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </Select>
                {f.type === 'CHOICE' && (
                  <Textarea aria-label={`Choices of field ${i + 1}, one on each line`} placeholder="One choice on each line" required rows={Math.min(6, Math.max(2, f.options.split('\n').length))} className="!w-56" value={f.options} onChange={(e) => setField(f.row, { options: e.target.value })} />
                )}
                <label className="flex items-center gap-2 py-2 text-sm text-slate-700"><input type="checkbox" className={check} checked={f.required} onChange={(e) => setField(f.row, { required: e.target.checked })} />Required</label>
                <RowEnd saved={!!f.key} active={f.active} onActive={(active) => setField(f.row, { active })} onRemove={() => { set({ fields: draft.fields.filter((x) => x.row !== f.row) }); addField.current?.focus(); }} />
                {/* Stays at the top too, so the keyboard keeps its place. */}
                <button type="button" aria-label={`Move ${f.label || 'this field'} up`} aria-disabled={i === 0} className="py-2 text-sm text-brand-700 hover:underline aria-disabled:text-slate-400 aria-disabled:no-underline" onClick={() => moveUp(i)}>Move up</button>
              </li>
            ))}
          </ul>
          <button type="button" ref={addField} className={add} onClick={() => set({ fields: [...draft.fields, { row: `new-${++rows}`, label: '', type: 'TEXT', required: false, active: true, options: '' }] })}>Add a field</button>
        </Card>
        </fieldset>

        <ErrorBanner message={error} />
        <p aria-live="polite" className="sr-only">{said}</p>
        <div aria-live="polite">{saved && <Notice>Saved.</Notice>}</div>
        {canEdit && <Button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</Button>}
      </form>
    </>
  );
}

/** Claims may hold what was saved before, so that goes out of use. A new line can simply go. */
function RowEnd({ saved, active, onActive, onRemove }: { saved: boolean; active: boolean; onActive: (active: boolean) => void; onRemove: () => void }) {
  if (!saved) return <button type="button" className="py-2 text-sm text-slate-500 hover:text-slate-900" onClick={onRemove}>Remove</button>;
  return (
    <label className="flex items-center gap-2 py-2 text-sm text-slate-700">
      <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600" checked={active} onChange={(e) => onActive(e.target.checked)} />In use
    </label>
  );
}
