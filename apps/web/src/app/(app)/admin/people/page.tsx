'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { InviteCard, InviteLinkNotice, PersonFields, personFrom, roleLabel, type InviteLink } from '@/components/invite-person';
import { PeopleImport } from '@/components/people-import';
import { useSession } from '@/components/session';
import { Button, Card, ErrorBanner, PageHeader, Spinner } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import type { Department, Person } from '@/lib/types';

export default function PeoplePage() {
  const { me, has } = useSession();
  const isAdmin = has('ADMIN');
  const [people, setPeople] = useState<Person[] | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [error, setError] = useState<string | null>(null);
  // One at a time: a new link for someone makes their older one useless.
  const [inviteLink, setInviteLink] = useState<(InviteLink & { again: boolean }) | null>(null);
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

  async function onSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editing) return;
    const body = personFrom(new FormData(e.currentTarget));
    await run(async () => {
      await api(`/users/${editing.id}`, { method: 'PATCH', body: { ...body, designation: body.designation ?? '' } });
      setEditing(null);
    });
  }

  if (!people) return error ? <ErrorBanner message={error} /> : <Spinner />;

  return (
    <>
      <PageHeader title="People" description="Everyone who can sign in, their manager and their roles." />
      <div className="space-y-6">
        <ErrorBanner message={error} />
        {inviteLink?.again && <InviteLinkNotice link={inviteLink} />}

        {isAdmin && editing && (
          <Card className="p-6">
            <h2 className="mb-4 text-sm font-semibold text-slate-900">Edit {editing.name}</h2>
            <form method="post" key={editing.id} onSubmit={(e) => void onSave(e)} className="space-y-4">
              <PersonFields person={editing} people={people} departments={departments} />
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
                      <p className="text-xs text-slate-500">{p.email}{p.phone && ` · ${p.phone}`}{p.grade && ` · Grade ${p.grade}`}</p>
                      {p.projects.length > 0 && <p className="text-xs text-slate-500">{p.projects.map((x) => x.code).join(', ')}</p>}
                    </td>
                    <td className="px-4 py-3">
                      {p.department?.name ?? '—'}
                      {p.costCenter && <span className="block text-xs text-slate-500">Cost centre {p.costCenter.code}</span>}
                    </td>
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
                                setInviteLink({ name: p.name, url: r.inviteUrl, again: true });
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

        {isAdmin && <InviteCard people={people} departments={departments} link={inviteLink?.again ? null : inviteLink} setLink={(l) => setInviteLink(l && { ...l, again: false })} onAdded={load} />}
        {isAdmin && <PeopleImport onAdded={load} />}
      </div>
    </>
  );
}
