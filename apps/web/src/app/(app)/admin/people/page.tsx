'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { PeopleImport } from '@/components/people-import';
import { useSession } from '@/components/session';
import { Button, Card, ErrorBanner, Field, Input, Notice, PageHeader, Select, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { gradesOf } from '@/lib/people';
import type { Department, Person, Role } from '@/lib/types';

const ROLES: Role[] = ['EMPLOYEE', 'MANAGER', 'FINANCE', 'ADMIN', 'AUDITOR'];
const roleLabel = (r: Role) => r.charAt(0) + r.slice(1).toLowerCase();

export default function PeoplePage() {
  const { me, has } = useSession();
  const isAdmin = has('ADMIN');
  const [people, setPeople] = useState<Person[] | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<{ name: string; url: string } | null>(null);
  const [editing, setEditing] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [p, d] = await Promise.all([api<Person[]>('/users'), api<Department[]>('/departments')]);
    setPeople(p);
    setDepartments(d);
  }, []);

  useEffect(() => {
    load().catch((e: unknown) => setError(errorMessage(e)));
  }, [load]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function readForm(f: FormData) {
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

  async function onInvite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const f = new FormData(formEl);
    const body = { ...readForm(f), email: String(f.get('email')) };
    await run(async () => {
      const res = await api<{ user: Person; inviteUrl: string }>('/users', {
        body: {
          ...body,
          employeeCode: body.employeeCode || undefined,
          departmentId: body.departmentId ?? undefined,
          managerId: body.managerId ?? undefined,
          roles: body.roles.length ? body.roles : undefined,
        },
      });
      setInviteLink({ name: res.user.name, url: res.inviteUrl });
      formEl.reset();
    });
  }

  async function onSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const body = readForm(new FormData(e.currentTarget));
    await run(async () => {
      await api(`/users/${editing.id}`, { method: 'PATCH', body: { ...body, designation: body.designation ?? '' } });
      setEditing(null);
    });
  }

  if (!people) return error ? <ErrorBanner message={error} /> : <Spinner />;
  const managers = people.filter((p) => p.status !== 'DEACTIVATED');

  const personFields = (p?: Person) => (
    <div className="grid gap-4 sm:grid-cols-2">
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
        <Input name="grade" maxLength={40} list="grades" defaultValue={p?.grade ?? ''} />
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

  return (
    <>
      <PageHeader title="People" description="Everyone who can sign in, their manager and their roles." />
      <datalist id="grades">{gradesOf(people).map((g) => <option key={g} value={g} />)}</datalist>
      <div className="space-y-6">
        <ErrorBanner message={error} />
        {inviteLink && (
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
        )}

        {isAdmin && editing && (
          <Card className="p-6">
            <h2 className="mb-4 text-sm font-semibold text-slate-900">Edit {editing.name}</h2>
            <form method="post" key={editing.id} onSubmit={(e) => void onSave(e)} className="space-y-4">
              {personFields(editing)}
              <div className="flex gap-3">
                <Button type="submit" disabled={busy}>
                  Save
                </Button>
                <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          </Card>
        )}

        <Card>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Manager</th>
                  <th className="px-4 py-3">Roles</th>
                  <th className="px-4 py-3">Status</th>
                  {isAdmin && <th className="px-4 py-3" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {people.map((p) => (
                  <tr key={p.id} className={p.status === 'DEACTIVATED' ? 'text-slate-400' : ''}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-900">{p.name}</p>
                      <p className="text-xs text-slate-500">{p.email}{p.grade && ` · Grade ${p.grade}`}</p>
                    </td>
                    <td className="px-4 py-3">{p.department?.name ?? '—'}</td>
                    <td className="px-4 py-3">{p.manager?.name ?? '—'}</td>
                    <td className="px-4 py-3 text-xs">{p.roles.map(roleLabel).join(', ')}</td>
                    <td className="px-4 py-3 text-xs">
                      {p.status === 'INVITED' ? 'Invited' : p.status === 'ACTIVE' ? 'Active' : 'Deactivated'}
                      {p.authenticatorApp && <span className="block text-slate-500">Authenticator app</span>}
                    </td>
                    {isAdmin && (
                      <td className="whitespace-nowrap px-4 py-3 text-right text-xs">
                        {p.status !== 'DEACTIVATED' && (
                          <button className="text-brand-700 hover:underline" onClick={() => setEditing(p)}>
                            Edit
                          </button>
                        )}
                        {p.status === 'INVITED' && (
                          <button
                            disabled={busy}
                            className="ml-3 text-brand-700 hover:underline"
                            onClick={() =>
                              void run(async () => {
                                const r = await api<{ inviteUrl: string }>(`/users/${p.id}/reinvite`, { method: 'POST' });
                                setInviteLink({ name: p.name, url: r.inviteUrl });
                              })
                            }
                          >
                            New invite link
                          </button>
                        )}
                        {p.status === 'ACTIVE' && p.authenticatorApp && p.id !== me.id && (
                          <button
                            disabled={busy}
                            className="ml-3 text-brand-700 hover:underline"
                            onClick={() => {
                              if (window.confirm(`Remove the authenticator app of ${p.name}? Do this only if they lost their phone and asked you themselves. They will be signed out everywhere.`)) {
                                void run(() => api(`/users/${p.id}/reset-two-step`, { method: 'POST' }));
                              }
                            }}
                          >
                            Reset authenticator app
                          </button>
                        )}
                        {p.status !== 'DEACTIVATED' && p.id !== me.id && (
                          <button
                            disabled={busy}
                            className="ml-3 text-red-600 hover:underline"
                            onClick={() => {
                              if (window.confirm(`Deactivate ${p.name}? They will be signed out and cannot sign in again.`)) {
                                void run(() => api(`/users/${p.id}/deactivate`, { method: 'POST' }));
                              }
                            }}
                          >
                            Deactivate
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {isAdmin && (
          <Card className="p-6">
            <h2 className="mb-4 text-sm font-semibold text-slate-900">Invite someone</h2>
            <form method="post" onSubmit={(e) => void onInvite(e)} className="space-y-4">
              {personFields()}
              <Button type="submit" disabled={busy}>
                Create invite
              </Button>
            </form>
          </Card>
        )}
        {isAdmin && <PeopleImport onAdded={load} />}
      </div>
    </>
  );
}
