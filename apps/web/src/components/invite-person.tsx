'use client';

import { useId, useState, type FormEvent } from 'react';
import { api, errorMessage } from '@/lib/api';
import { gradesOf } from '@/lib/people';
import type { Department, Person, Role } from '@/lib/types';
import { Button, Card, ErrorBanner, Field, Input, Notice, Select } from './ui';

const ROLES: Role[] = ['EMPLOYEE', 'MANAGER', 'FINANCE', 'ADMIN', 'AUDITOR'];
export const roleLabel = (r: Role) => r.charAt(0) + r.slice(1).toLowerCase();

/** The inputs for someone's details. Read them with personFrom. */
export function PersonFields({ person: p, people, departments }: { person?: Person; people: Person[]; departments: Department[] }) {
  const grades = useId();
  const managers = people.filter((m) => m.status !== 'DEACTIVATED');
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <datalist id={grades}>{gradesOf(people).map((g) => <option key={g} value={g} />)}</datalist>
      <Field label="Name">
        <Input name="name" required maxLength={120} defaultValue={p?.name} />
      </Field>
      {!p && (
        <Field label="Work email">
          <Input name="email" type="email" required />
        </Field>
      )}
      <Field label="Designation">
        <Input name="designation" maxLength={80} defaultValue={p?.designation ?? ''} />
      </Field>
      <Field label="Employee code">
        <Input name="employeeCode" maxLength={40} defaultValue={p?.employeeCode ?? ''} />
      </Field>
      <Field label="Grade" hint="Spending and approval rules can be for one grade. Write it the same way for everyone.">
        <Input name="grade" maxLength={40} list={grades} defaultValue={p?.grade ?? ''} />
      </Field>
      <Field label="Department">
        <Select name="departmentId" defaultValue={p?.department?.id ?? ''}>
          <option value="">None</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Reporting manager" hint="Approves this person's expenses.">
        <Select name="managerId" defaultValue={p?.manager?.id ?? ''}>
          <option value="">None</option>
          {managers
            .filter((m) => m.id !== p?.id)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </Select>
      </Field>
      <fieldset className="sm:col-span-2">
        <legend className="mb-1 text-sm font-medium text-slate-700">Roles</legend>
        <div className="flex flex-wrap gap-4">
          {ROLES.map((r) => (
            <label key={r} className="flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                name={`role-${r}`}
                defaultChecked={p ? p.roles.includes(r) : r === 'EMPLOYEE'}
                className="h-4 w-4 rounded border-slate-300 text-brand-600"
              />
              {roleLabel(r)}
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

export function personFrom(f: FormData) {
  return {
    name: String(f.get('name')),
    designation: String(f.get('designation') ?? '') || undefined,
    employeeCode: String(f.get('employeeCode') ?? ''),
    grade: String(f.get('grade') ?? ''),
    departmentId: (f.get('departmentId') as string) || null,
    managerId: (f.get('managerId') as string) || null,
    roles: ROLES.filter((r) => f.get(`role-${r}`) === 'on'),
  };
}

export interface InviteLink { name: string; url: string }

/** The link of an invite, for when the email does not arrive. */
export function InviteLinkNotice({ link: inviteLink }: { link: InviteLink }) {
  return (
    <Notice>
      <p className="font-medium">Invite link for {inviteLink.name} (valid 7 days, works once)</p>
      <p className="mt-1">We have emailed it to them. If it does not arrive, send them this link yourself:</p>
      <div className="mt-2 flex gap-2">
        <Input readOnly value={inviteLink.url} onFocus={(e) => e.currentTarget.select()} />
        <Button variant="secondary" type="button" onClick={() => void navigator.clipboard.writeText(inviteLink.url)}>
          Copy
        </Button>
      </div>
    </Notice>
  );
}

/** Adds one person, who gets an email with a link to choose a password. The page keeps the link, as it may make newer ones. */
export function InviteCard({ people, departments, link, setLink, onAdded }: {
  people: Person[];
  departments: Department[];
  link: InviteLink | null;
  setLink: (link: InviteLink | null) => void;
  onAdded: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onInvite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const f = new FormData(form);
    const body = personFrom(f);
    setBusy(true);
    setError(null);
    setLink(null);
    try {
      const res = await api<{ user: Person; inviteUrl: string }>('/users', {
        body: {
          ...body,
          email: String(f.get('email')),
          employeeCode: body.employeeCode || undefined,
          departmentId: body.departmentId ?? undefined,
          managerId: body.managerId ?? undefined,
          roles: body.roles.length ? body.roles : undefined,
        },
      });
      setLink({ name: res.user.name, url: res.inviteUrl });
      form.reset();
      await onAdded();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-6">
      <h2 className="mb-4 text-sm font-semibold text-slate-900">Invite someone</h2>
      <form method="post" onSubmit={(e) => void onInvite(e)} className="space-y-4">
        <ErrorBanner message={error} />
        <div role="status">{link && <InviteLinkNotice link={link} />}</div>
        <PersonFields people={people} departments={departments} />
        <Button type="submit" disabled={busy}>
          Create invite
        </Button>
      </form>
    </Card>
  );
}
