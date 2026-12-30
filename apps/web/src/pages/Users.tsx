import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { CAPABILITY_NAMES, PAGES, PAGE_NAMES, PERMISSIONS, PERMISSION_NAMES, type AccessGroupView, type AccessRoleView, type Capability, type Level, type AreaLevels, type Choice, type Page, type PersonName, type UserView, type UsersView } from '@falcon/shared';
import { api, get, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { Button, Confirm, Dialog, Empty, ExportButton, Failed, Field, Form, Loading, RowMenu, Segments, saveChanges, useNotify } from '../components/ui.tsx';
import { dateTime, plural } from '../format.ts';
import { useSession } from '../session.ts';
import { AREA_LEVELS, KudosAreas } from '../components/KudosAreas.tsx';
import { LEVEL_NAMES } from './Access.tsx';

const CAPABILITIES = Object.keys(CAPABILITY_NAMES) as Capability[], ALL_PAGES = Object.keys(PAGES) as Page[];
type Open = { kind: 'user'; user?: UserView } | { kind: 'bulk'; users: UserView[] } | { kind: 'password'; user: UserView } | { kind: 'group'; group?: AccessGroupView } | { kind: 'role'; role?: AccessRoleView; /** Starts a new role from an existing one. */ copy?: AccessRoleView } | { kind: 'delete'; title: string; note: string; path: string };
const Ticks = ({ legend, name, options, chosen }: { legend: string; name: string; options: { id: string; name: string }[]; chosen: readonly string[] }) => (
  <fieldset><legend className="mb-1 font-medium">{legend}</legend>
    {options.map((g) => <label key={g.id} className="flex items-center gap-2 py-1"><input type="checkbox" name={name} value={g.id} defaultChecked={chosen.includes(g.id)} className="size-4 accent-(--slate)" />{g.name}</label>)}
  </fieldset>
);
/** Easy to read out loud: no letters or digits that look alike. */
function suggestPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789', random = crypto.getRandomValues(new Uint32Array(16));
  return [...random].map((n, i) => (i && i % 4 === 0 ? '-' : '') + letters[n % letters.length]).join('');
}

export function Users() {
  const { view: tab = 'users', ...filter } = useSearch({ from: '/users' });
  const navigate = useNavigate(), { username: me } = useSession();
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['users', query], queryFn: () => get<UsersView>(`/users?${query}`), placeholderData: keepPreviousData });
  const people = useQuery({ queryKey: ['person-names'], queryFn: () => get<PersonName[]>('/people/names') });
  const [open, setOpen] = useState<Open>();
  const [picked, setPicked] = useState<string[]>([]);
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { users, total, groups, roles, areas } = view.data;
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); close(); notify({ message }); };
  const chosen = users.filter((u) => picked.includes(u.id)), allChosen = users.length > 0 && chosen.length === users.length;
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const roleNames = (g: AccessGroupView) => g.roleIds.map((id) => roles.find((r) => r.id === id)?.name).join(', ');
  const box = 'relative overflow-x-auto rounded-[8px] border border-line bg-surface', actions = <th><span className="sr-only">Actions</span></th>;
  return (
    <main className="w-full max-w-[1600px] px-6 pt-5 pb-10">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-sm:flex-1"><h1>Users and access</h1><p className="text-quiet">Roles say what is allowed. A group holds roles, and people get access by being in groups.</p></div>
        <div className="flex gap-2"><ExportButton path={`/users?${query}`} />{tab === 'users' ? <Button variant="main" onClick={() => setOpen({ kind: 'user' })}>Add user</Button> : tab === 'groups' ? <Button variant="main" onClick={() => setOpen({ kind: 'group' })}>Add group</Button> : tab === 'roles' && <Button variant="main" onClick={() => setOpen({ kind: 'role' })}>Add role</Button>}</div>
      </div>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <Segments label="Show" value={tab} onChange={(v) => void navigate({ to: '/users', search: { ...filter, view: v === 'users' ? undefined : v } })} options={[['users', 'Users'], ['groups', 'Groups'], ['roles', 'Roles'], ['areas', 'Kudos areas']]} />
        {(tab === 'users' || tab === 'areas') && <FilterBar filter={filter} fields={[
          { key: 'q', label: 'Search', type: 'search' }, { key: 'group', label: 'Group', many: true, options: groups.map((g) => ({ value: g.id, label: g.name })) }, { key: 'role', label: 'Role', many: true, options: roles.map((r) => ({ value: r.id, label: r.name })) },
          { key: 'status', label: 'Status', options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }] }, { key: 'show', label: 'Show', all: 'Everyone', more: true, options: [{ value: 'super', label: 'SuperAdmins' }, { value: 'never', label: 'Never signed in' }] }, { key: 'dates', label: 'Last signed in', type: 'dates', all: 'Any time', more: true }]} />}
      </div>

      {tab === 'users' && chosen.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[8px] border border-line bg-raised px-4 py-2">
        <span className="font-medium">{plural(chosen.length, 'user')} selected</span>
        <Button variant="main" onClick={() => setOpen({ kind: 'bulk', users: chosen })}>Change groups</Button><Button onClick={() => setPicked([])}>Clear selection</Button></div>}
      {tab === 'users' && (users.length ? <div className={box}><table className="table">
        <thead><tr><th className="w-10"><input type="checkbox" aria-label="Select all shown users" checked={allChosen} onChange={() => setPicked(allChosen ? [] : users.map((u) => u.id))} className="size-4 accent-(--slate)" /></th><th>Username</th><th>Person</th><th>Groups</th><th>Last signed in</th><th>Status</th>{actions}</tr></thead>
        <tbody>{users.map((u) => (
          <tr key={u.id}><td><input type="checkbox" aria-label={`Select ${u.username}`} checked={picked.includes(u.id)} onChange={() => toggle(u.id)} className="size-4 accent-(--slate)" /></td><td className="font-medium">{u.username}</td><td>{u.personName ?? <span className="text-quiet">Not linked</span>}</td>
            <td>{u.superAdmin ? 'SuperAdmin, full access' : groups.filter((g) => u.groupIds.includes(g.id)).map((g) => g.name).join(', ') || <span className="text-quiet">None, so no access</span>}</td>
            <td className="whitespace-nowrap">{u.lastSignIn ? dateTime(u.lastSignIn) : <span className="text-quiet">Not recorded</span>}</td><td>{u.active ? 'Active' : <span className="text-quiet">Inactive</span>}</td>
            <td className="num py-1!"><RowMenu label={`Actions for ${u.username}`} items={[{ label: 'Change access', run: () => setOpen({ kind: 'user', user: u }) }, u.username !== me && { label: 'Reset password', run: () => setOpen({ kind: 'password', user: u }) }]} /></td></tr>
        ))}</tbody></table></div> : <Empty title="No users match these filters">{total} in all. Change or clear the filters to see more.</Empty>)}

      {tab === 'groups' && (groups.length ? <div className={box}><table className="table">
        <thead><tr><th>Group</th><th>Roles</th><th className="num">Users</th>{actions}</tr></thead>
        <tbody>{groups.map((g) => <tr key={g.id}><td className="font-medium">{g.name}</td><td>{roleNames(g) || <span className="text-quiet">None, so it gives no access</span>}</td><td className="num">{g.members}</td>
          <td className="num py-1!"><RowMenu label={`Actions for ${g.name}`} items={[{ label: 'Edit', run: () => setOpen({ kind: 'group', group: g }) }, { label: 'See its users', run: () => void navigate({ to: '/users', search: { group: [g.id] } }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', title: `Delete ${g.name}?`, note: 'This works only when nobody is in it. Its roles stay.', path: `/groups/${g.id}` }) }]} /></td></tr>)}</tbody></table></div> : <Empty title="No groups yet">Add one, then put people in it.</Empty>)}

      {tab === 'roles' && (roles.length ? <div className={box}><table className="table">
        <thead><tr><th>Role</th>{CAPABILITIES.map((c) => <th key={c}>{CAPABILITY_NAMES[c]}</th>)}<th>Kudos garden</th><th>Also allows</th><th>In groups</th>{actions}</tr></thead>
        <tbody>{roles.map((r) => <tr key={r.id}><td className="font-medium">{r.name}</td>
          {CAPABILITIES.map((c) => { const apart = ALL_PAGES.filter((p) => PAGES[p] === c && r.pages[p]); return <td key={c}><span className={(r.capabilities[c] ?? 'none') === 'none' ? 'text-quiet' : ''}>{LEVEL_NAMES[r.capabilities[c] ?? 'none']}</span>{apart.map((p) => <span key={p} className="block text-[13px] text-quiet">{PAGE_NAMES[p]}: {LEVEL_NAMES[r.pages[p]!].toLowerCase()}</span>)}</td>; })}
          <td><span className={r.areas.all ? '' : 'text-quiet'}>{AREA_LEVELS[r.areas.all ?? 'none']}</span>{[{ id: 'own', name: 'Their own area' }, ...areas].filter((a) => r.areas[a.id]).map((a) => <span key={a.id} className="block text-[13px] text-quiet">{a.name}: {AREA_LEVELS[r.areas[a.id]!].toLowerCase()}</span>)}</td>
          <td>{r.permissions.map((p) => <span key={p} className="block">{PERMISSION_NAMES[p]}</span>)}</td><td>{r.groups.join(', ') || <span className="text-quiet">None</span>}</td>
          <td className="num py-1!"><RowMenu label={`Actions for ${r.name}`} items={[{ label: 'Edit', run: () => setOpen({ kind: 'role', role: r }) }, { label: 'Copy', run: () => setOpen({ kind: 'role', copy: r }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', title: `Delete ${r.name}?`, note: 'This works only when no group includes it.', path: `/roles/${r.id}` }) }]} /></td></tr>)}</tbody></table></div> : <Empty title="No roles yet">Add one, then include it in a group.</Empty>)}

      {tab === 'areas' && (users.length || !areas.length ? <KudosAreas users={users} areas={areas} /> : <Empty title="No users match these filters">{total} in all. Change or clear the filters to see more.</Empty>)}

      {open?.kind === 'user' && <Dialog title={open.user ? `Change access for ${open.user.username}` : 'Add user'} {...(open.user && { description: 'Changes apply from their next click.' })} onClose={close}>
        <Form submit={open.user ? 'Save access' : 'Add user'} onCancel={close} action={async (v, data) => {
          const shared = { groupIds: data.getAll('groupIds'), personId: v.personId || null };
          if (open.user) { const { active, superAdmin, groupIds, personId } = open.user; await saveChanges(`/users/${open.user.id}`, { active, superAdmin, groupIds, personId }, { ...shared, active: data.has('active'), superAdmin: data.has('superAdmin') }); } else await api('POST', '/users', { ...shared, username: v.username, password: v.password });
          await done(open.user ? 'Access saved' : `${v.username} added`);
        }}>
          {open.user ? <><label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={open.user.active} className="size-4 accent-(--slate)" />Active, can sign in</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="superAdmin" defaultChecked={open.user.superAdmin} className="size-4 accent-(--slate)" />SuperAdmin, full access to everything</label></>
            : <><Field label="Username" name="username" autoComplete="off" /><Field label="Password" name="password" type="password" autoComplete="new-password" hint="At least 12 characters. Share it privately; they can change it after signing in." /></>}
          <Field label="Person in the directory" name="personId" defaultValue={open.user?.personId ?? ''} hint="Optional. Links this login to one person.">
            <option value="">Not linked</option>{people.data?.filter((p) => p.active || p.id === open.user?.personId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </Field>
          <Ticks legend="Groups" name="groupIds" options={groups} chosen={open.user?.groupIds ?? []} />
        </Form></Dialog>}
      {open?.kind === 'bulk' && <Dialog title={`Change groups for ${plural(open.users.length, 'user')}`} description="Ticked groups are added to everyone selected. Groups ticked under Remove are taken away. Other groups are left alone." onClose={close}>
        <Form submit="Apply" onCancel={close} action={async (_v, data) => {
          const add = data.getAll('add'), remove = data.getAll('remove');
          const { changed } = await api<{ changed: number }>('POST', '/users/groups', { userIds: open.users.map((u) => u.id), add, remove });
          setPicked([]);
          await done(`Groups changed for ${plural(changed, 'user')}`);
        }}>
          <Ticks legend="Add to" name="add" options={groups} chosen={[]} /><Ticks legend="Remove from" name="remove" options={groups} chosen={[]} />
        </Form></Dialog>}
      {open?.kind === 'password' && <Dialog title={`Reset the password of ${open.user.username}`} description="They are signed out everywhere, and the old password stops working." onClose={close}>
        <Form submit="Reset password" onCancel={close} action={async ({ password }) => { await api('POST', `/users/${open.user.id}/password`, { password }); await done(`Password of ${open.user.username} reset`); }}>
          <Field label="New password" name="password" autoComplete="off" spellCheck={false} defaultValue={suggestPassword()} hint="Copy it now, because it is not shown again. Share it privately, and ask them to change it from their own menu." /></Form></Dialog>}
      {open?.kind === 'group' && <Dialog title={open.group ? `Edit ${open.group.name}` : 'Add group'} {...(!!open.group?.members && { description: `Changes apply to ${plural(open.group.members, 'user')} from their next click.` })} onClose={close}>
        <Form submit={open.group ? 'Save group' : 'Add group'} onCancel={close} action={async ({ name }, data) => {
          const next = { name, roleIds: data.getAll('roleIds') };
          if (open.group) await saveChanges(`/groups/${open.group.id}`, { name: open.group.name, roleIds: open.group.roleIds }, next); else await api('POST', '/groups', next);
          await done(open.group ? 'Group saved' : `${name} added`);
        }}>
          <Field label="Name" name="name" defaultValue={open.group?.name} /><Ticks legend="Roles" name="roleIds" options={roles} chosen={open.group?.roleIds ?? []} />
        </Form></Dialog>}
      {open?.kind === 'role' && <RoleDialog {...open} areas={areas} onClose={close} onDone={done} />}
      {open?.kind === 'delete' && <Confirm title={open.title} action="Delete" danger onClose={close} run={async () => { await api('DELETE', open.path); await done('Deleted'); }}>{open.note}</Confirm>}
    </main>
  );
}

/** One level for each area, and only the pages that differ from it. */
function RoleDialog({ role, copy, areas, onClose, onDone }: { areas: Choice[]; role?: AccessRoleView; copy?: AccessRoleView; onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const from = role ?? copy;
  const [levels, setLevels] = useState<Record<Capability, Level>>({ plan: 'none', capacity: 'none', people: 'none', ...from?.capabilities });
  // A new role starts like the others: every island to see, their own to thank.
  const startAreas: AreaLevels = from?.areas ?? { all: 'read', own: 'write' };
  const [garden, setGarden] = useState<Level>(startAreas.all ?? 'none'), singles = areas.filter((a) => from?.areas[a.id]);
  const inside = (c: Capability) => ALL_PAGES.filter((p) => PAGES[p] === c);
  const select = 'control w-52! max-sm:w-40!';
  return <Dialog side title={role ? `Edit ${role.name}` : copy ? `Copy ${copy.name}` : 'Add role'} {...(!!role?.groups.length && { description: `Changes apply to everyone in ${role.groups.join(', ')} from their next click.` })} onClose={onClose}>
    <Form submit={role ? 'Save role' : 'Add role'} onCancel={onClose} action={async (v, data) => {
      const pages = Object.fromEntries(ALL_PAGES.filter((p) => v[`page ${p}`]).map((p) => [p, v[`page ${p}`]]));
      const next = { name: v.name, capabilities: Object.fromEntries(CAPABILITIES.map((c) => [c, levels[c]])), pages, permissions: PERMISSIONS.filter((p) => data.getAll('permissions').includes(p)),
        areas: Object.fromEntries(['all', 'own', ...areas.map((a) => a.id)].filter((a) => v[`area ${a}`]).map((a) => [a, v[`area ${a}`]])) as AreaLevels };
      if (role) await saveChanges(`/roles/${role.id}`, { name: role.name, capabilities: role.capabilities, pages: role.pages, permissions: role.permissions, areas: role.areas }, next); else await api('POST', '/roles', next);
      await onDone(role ? 'Role saved' : `${v.name} added`);
    }}>
      <Field label="Name" name="name" defaultValue={role?.name ?? (copy && `${copy.name} copy`)} />
      {CAPABILITIES.map((c) => <fieldset key={c} className="rounded-[8px] border border-line">
        <legend className="sr-only">{CAPABILITY_NAMES[c]}</legend>
        <label className="flex items-center justify-between gap-3 px-4 py-2.5 font-semibold">{CAPABILITY_NAMES[c]}<select className={select} value={levels[c]} onChange={(e) => setLevels({ ...levels, [c]: e.target.value as Level })}>{Object.entries(LEVEL_NAMES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        {inside(c).length > 1 && <details open={inside(c).some((p) => from?.pages[p])} className="border-t border-line"><summary className="px-4 py-2 text-slate">Set single pages</summary>
          {inside(c).map((p) => <label key={p} className="flex items-center justify-between gap-3 border-t border-line px-4 py-1.5">{PAGE_NAMES[p]}
            <select name={`page ${p}`} defaultValue={from?.pages[p] ?? ''} className={select}><option value="">Same: {LEVEL_NAMES[levels[c]].toLowerCase()}</option>{Object.entries(LEVEL_NAMES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>)}</details>}
      </fieldset>)}
      <fieldset className="rounded-[8px] border border-line">
        <legend className="sr-only">Kudos garden</legend>
        <label className="flex items-center justify-between gap-3 px-4 py-2.5 font-semibold">Kudos garden, every area<select name="area all" className={select} value={garden} onChange={(e) => setGarden(e.target.value as Level)}>{Object.entries(AREA_LEVELS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
        {[{ id: 'own', name: 'Their own area' }].map((a) => <AreaLevel key={a.id} {...a} level={startAreas[a.id]} same={garden} className={select} />)}
        {areas.length > 0 && <details open={singles.length > 0} className="border-t border-line"><summary className="px-4 py-2 text-slate">Set single areas</summary>{areas.map((a) => <AreaLevel key={a.id} {...a} level={from?.areas[a.id]} className={select} />)}</details>}
      </fieldset>
      <Ticks legend="Also allows" name="permissions" options={PERMISSIONS.map((id) => ({ id, name: PERMISSION_NAMES[id] }))} chosen={from?.permissions ?? []} />
    </Form></Dialog>;
}
const AreaLevel = ({ id, name, level, same, className }: Choice & { level: Level | undefined; same?: Level; className: string }) => <label className="flex items-center justify-between gap-3 border-t border-line px-4 py-1.5">{name}
  <select name={`area ${id}`} defaultValue={level ?? ''} className={className}><option value="">{same ? `Same: ${AREA_LEVELS[same].toLowerCase()}` : 'Same as above'}</option>{Object.entries(AREA_LEVELS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>;
