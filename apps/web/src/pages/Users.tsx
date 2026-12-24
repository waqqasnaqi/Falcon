import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { PersonName, UserView, UsersView } from '@falcon/shared';
import { api, get, queryClient } from '../api.ts';
import { Button, Dialog, Failed, Field, Form, Loading, useNotify, ExportButton } from '../components/ui.tsx';

const Groups = ({ groups, chosen }: { groups: UsersView['groups']; chosen: string[] }) => (
  <fieldset><legend className="mb-1 font-medium">Groups</legend>
    {groups.map((g) => <label key={g.id} className="flex items-center gap-2 py-1"><input type="checkbox" name="groupIds" value={g.id} defaultChecked={chosen.includes(g.id)} className="size-4 accent-(--slate)" />{g.name}</label>)}
  </fieldset>
);

export function Users() {
  const view = useQuery({ queryKey: ['users'], queryFn: () => get<UsersView>('/users') });
  const people = useQuery({ queryKey: ['person-names'], queryFn: () => get<PersonName[]>('/people/names') });
  const [open, setOpen] = useState<'new' | UserView>();
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { users, groups } = view.data;
  /** People who already have a login are left out, except the one being edited. */
  const person = (current: string | null) => (
    <Field label="Person in the directory" name="personId" defaultValue={current ?? ''} hint="Optional. Links this login to one person.">
      <option value="">Not linked</option>
      {people.data?.filter((p) => p.id === current || !users.some((u) => u.personId === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </Field>
  );
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await queryClient.invalidateQueries({ queryKey: ['users'] }); close(); notify({ message }); };
  return (
    <main className="mx-auto w-full max-w-[1080px] px-6 py-8">
      <div className="mb-5 flex items-center justify-between"><h1>Users</h1><div className="flex gap-2"><ExportButton path="/users" /><Button variant="main" onClick={() => setOpen('new')}>Add user</Button></div></div>
      <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
        <thead><tr><th>Username</th><th>Person</th><th>Groups</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{users.map((u) => (
          <tr key={u.id}><td className="font-medium">{u.username}</td><td>{u.personName ?? <span className="text-quiet">Not linked</span>}</td>
            <td>{u.superAdmin ? 'SuperAdmin, full access' : groups.filter((g) => u.groupIds.includes(g.id)).map((g) => g.name).join(', ') || <span className="text-quiet">None, so no access</span>}</td>
            <td>{u.active ? 'Active' : <span className="text-quiet">Inactive</span>}</td>
            <td className="num"><button type="button" className="text-slate underline underline-offset-3" aria-label={`Change access for ${u.username}`} onClick={() => setOpen(u)}>Change access</button></td></tr>
        ))}</tbody></table></div>
      {open === 'new' && <Dialog title="Add user" onClose={close}>
        <Form submit="Add user" onCancel={close} action={async (v, data) => { await api('POST', '/users', { username: v.username, password: v.password, groupIds: data.getAll('groupIds'), personId: v.personId || null }); await done(`${v.username} added`); }}>
          <Field label="Username" name="username" autoComplete="off" /><Field label="Password" name="password" type="password" autoComplete="new-password" hint="At least 12 characters. Share it privately; they can change it after signing in." />
          {person(null)}
          <Groups groups={groups} chosen={[]} />
        </Form></Dialog>}
      {typeof open === 'object' && <Dialog title={`Change access for ${open.username}`} description="Changes apply from their next click." onClose={close}>
        <Form submit="Save access" onCancel={close} action={async (v, data) => { await api('PATCH', `/users/${open.id}`, { active: data.has('active'), superAdmin: data.has('superAdmin'), groupIds: data.getAll('groupIds'), personId: v.personId || null }); await done('Access saved'); }}>
          <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={open.active} className="size-4 accent-(--slate)" />Active, can sign in</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="superAdmin" defaultChecked={open.superAdmin} className="size-4 accent-(--slate)" />SuperAdmin, full access to everything</label>
          {person(open.personId)}
          <Groups groups={groups} chosen={open.groupIds} />
        </Form></Dialog>}
    </main>
  );
}
