import { sql } from 'kysely';
import type { z } from 'zod';
import { CAPABILITY_NAMES, PAGES, PAGE_NAMES, PERMISSIONS, PERMISSION_NAMES, accessGroupFields, accessRoleFields, type AccessGroupView, type AccessRoleView, type AreaLevels, type Capability, type Level, type Page, type Permission, type RoleGrant } from '@falcon/shared';
import { applyChanges, sortedList, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { AREA_WORDS, getAreas, tidyAreas } from './areas.ts';

const CAPABILITIES = Object.keys(CAPABILITY_NAMES) as Capability[], ALL_PAGES = Object.keys(PAGES) as Page[];
/** One fixed order, so two copies of the same role always compare as equal. Pages equal to their capability say nothing, so they go. */
function tidy({ capabilities, pages, permissions, areas }: RoleGrant): RoleGrant {
  const levels = Object.fromEntries(CAPABILITIES.map((c) => [c, capabilities[c] ?? 'none'])) as Record<Capability, Level>;
  return {
    capabilities: levels, permissions: PERMISSIONS.filter((p) => permissions.includes(p)),
    pages: Object.fromEntries(ALL_PAGES.filter((p) => pages[p] && pages[p] !== levels[PAGES[p]]).map((p) => [p, pages[p]!])), areas: tidyAreas(areas),
  };
}

export async function getRoles(db: Db | Tx): Promise<AccessRoleView[]> {
  const [roles, levels, pages, permissions, used, areas, known] = await Promise.all([
    db.selectFrom('access_role').select(['id', 'name']).orderBy(sql`fold(name)`).execute(),
    db.selectFrom('role_capability_level').selectAll().execute(), db.selectFrom('role_page_level').selectAll().execute(), db.selectFrom('role_permission').selectAll().execute(),
    db.selectFrom('group_role').innerJoin('access_group', 'access_group.id', 'group_id').select(['role_id', 'name']).orderBy(sql`fold(name)`).execute(),
    db.selectFrom('role_area_level').selectAll().execute(), getAreas(db),
  ]);
  // An area may have been deleted since. It stops counting then.
  const exists = new Set(['all', 'own', ...known.map((a) => a.id)]);
  return roles.map((r) => ({
    ...r, groups: used.filter((u) => u.role_id === r.id).map((u) => u.name),
    ...tidy({
      capabilities: Object.fromEntries(levels.filter((l) => l.role_id === r.id).map((l) => [l.capability, l.level])), pages: Object.fromEntries(pages.filter((p) => p.role_id === r.id).map((p) => [p.page, p.level])),
      permissions: permissions.filter((p) => p.role_id === r.id).map((p) => p.permission as Permission),
      areas: Object.fromEntries(areas.filter((a) => a.role_id === r.id && exists.has(a.area)).map((a) => [a.area, a.level])),
    }),
  }));
}
export async function getGroups(db: Db | Tx): Promise<AccessGroupView[]> {
  const [groups, roles, members] = await Promise.all([
    db.selectFrom('access_group').select(['id', 'name']).orderBy(sql`fold(name)`).execute(),
    db.selectFrom('group_role').innerJoin('access_role', 'access_role.id', 'role_id').select(['group_id', 'role_id']).orderBy(sql`fold(name)`).execute(), db.selectFrom('group_member').selectAll().execute(),
  ]);
  return groups.map((g) => ({ ...g, roleIds: roles.filter((r) => r.group_id === g.id).map((r) => r.role_id), members: members.filter((m) => m.group_id === g.id).length }));
}

const taken = () => invalid('That name is already in use', { name: 'Already in use' });
const differs = (list: { id: string; name: string }[], name: string, id?: string) => { if (list.some((x) => x.id !== id && x.name.toLowerCase() === name.toLowerCase())) throw taken(); };
const LEVEL_WORDS: Record<Level, string> = { none: 'no access', read: 'view', write: 'view and change' };
type Named = { id: string; name: string }[];
/** What a role allows, by name, for the history. */
const inWords = (r: RoleGrant, areas: Named): Record<string, string | boolean> => ({
  ...Object.fromEntries(CAPABILITIES.map((c) => [CAPABILITY_NAMES[c], LEVEL_WORDS[r.capabilities[c] ?? 'none']])),
  ...Object.fromEntries(ALL_PAGES.map((p) => [`${PAGE_NAMES[p]} page`, r.pages[p] ? LEVEL_WORDS[r.pages[p]] : 'same as the rest'])),
  ...Object.fromEntries(PERMISSIONS.map((p) => [PERMISSION_NAMES[p], r.permissions.includes(p)])),
  ...Object.fromEntries([{ id: 'all', name: 'every area' }, { id: 'own', name: 'their own area' }, ...areas].map((a) => [`Kudos garden: ${a.name}`, r.areas[a.id] ? AREA_WORDS[r.areas[a.id]!] : a.id === 'all' ? AREA_WORDS.none : 'same as the rest'])),
});
function difference(before: RoleGrant, after: RoleGrant, areas: Named) {
  const [a, b] = [inWords(before, areas), inWords(after, areas)];
  return Object.fromEntries(Object.keys(b).filter((k) => a[k] !== b[k]).map((k) => [k, { from: a[k], to: b[k] }]));
}
async function writeGrants(tx: Tx, id: string, { capabilities, pages, permissions, areas }: RoleGrant): Promise<void> {
  for (const table of ['role_capability_level', 'role_page_level', 'role_permission', 'role_area_level'] as const) await tx.deleteFrom(table).where('role_id', '=', id).execute();
  await tx.insertInto('role_capability_level').values(CAPABILITIES.map((capability) => ({ role_id: id, capability, level: capabilities[capability] ?? 'none' }))).execute();
  const own = Object.entries(pages);
  if (own.length) await tx.insertInto('role_page_level').values(own.map(([page, level]) => ({ role_id: id, page, level }))).execute();
  if (permissions.length) await tx.insertInto('role_permission').values(permissions.map((permission) => ({ role_id: id, permission }))).execute();
  const islands = Object.entries(areas);
  if (islands.length) await tx.insertInto('role_area_level').values(islands.map(([area, level]) => ({ role_id: id, area, level: level! }))).execute();
}

const NOTHING: RoleGrant = { capabilities: {}, pages: {}, permissions: [], areas: {} };
export const createRole = (db: Db, actor: Actor, input: z.output<typeof accessRoleFields>) => db.transaction().execute(async (tx) => {
  differs(await getRoles(tx), input.name);
  const grants = tidy(input), { id } = await tx.insertInto('access_role').values({ name: input.name }).returning('id').executeTakeFirstOrThrow();
  await writeGrants(tx, id, grants);
  await audit(tx, actor, { record: 'role in access', recordId: id, label: input.name, action: 'create', changes: Object.fromEntries(Object.entries(difference(tidy(NOTHING), grants, await getAreas(tx))).map(([k, v]) => [k, v.to])) });
  return id;
});
/** The browser may list the same things in another order, which is not a change. */
const comparable = (changes: Changes<string>): Changes<string> => Object.fromEntries(Object.entries(changes).map(([field, change]) => {
  if (!change || !(field in NOTHING)) return [field, change];
  const parsed = accessRoleFields.shape[field as keyof RoleGrant];
  const inOrder = (v: unknown) => {
    const result = parsed.safeParse(v);
    if (!result.success) return v;
    if (field === 'permissions') return PERMISSIONS.filter((p) => (result.data as Permission[]).includes(p));
    if (field === 'areas') return tidyAreas(result.data as AreaLevels);
    const levels = result.data as Record<string, Level>;
    return Object.fromEntries((field === 'pages' ? ALL_PAGES : CAPABILITIES).filter((k) => levels[k]).map((k) => [k, levels[k]]));
  };
  return [field, { from: inOrder(change.from), to: inOrder(change.to) }];
}));
export const updateRole = (db: Db, actor: Actor, id: string, changes: Changes<string>) => db.transaction().execute(async (tx) => {
  const roles = await getRoles(tx), role = roles.find((r) => r.id === id);
  if (!role) throw notFound('role');
  const { name, capabilities, pages, permissions, areas } = role;
  const { next, changed } = applyChanges(accessRoleFields, { name, capabilities, pages, permissions, areas }, comparable(changes));
  const grants = tidy(next), log = { ...(name !== next.name && { name: { from: name, to: next.name } }), ...difference(role, grants, await getAreas(tx)) };
  if (!changed.length || !Object.keys(log).length) return;
  differs(roles, next.name, id);
  await tx.updateTable('access_role').set({ name: next.name }).where('id', '=', id).execute();
  await writeGrants(tx, id, grants);
  await audit(tx, actor, { record: 'role in access', recordId: id, label: next.name, action: 'change', changes: log });
});
export const deleteRole = (db: Db, actor: Actor, id: string) => db.transaction().execute(async (tx) => {
  const role = (await getRoles(tx)).find((r) => r.id === id);
  if (!role) throw notFound('role');
  if (role.groups.length) throw invalid(`${role.name} is part of ${role.groups.join(' and ')}. Take it out of ${role.groups.length === 1 ? 'that group' : 'those groups'} first.`);
  await tx.deleteFrom('access_role').where('id', '=', id).execute();
  await audit(tx, actor, { record: 'role in access', recordId: id, label: role.name, action: 'delete' });
});

async function roleNames(tx: Tx, ids: string[]): Promise<string> {
  const roles = await getRoles(tx), names = [...new Set(ids)].map((id) => roles.find((r) => r.id === id)?.name);
  if (names.includes(undefined)) throw notFound('role');
  return names.sort().join(', ');
}
const writeRoles = async (tx: Tx, id: string, roleIds: string[]) => {
  await tx.deleteFrom('group_role').where('group_id', '=', id).execute();
  if (roleIds.length) await tx.insertInto('group_role').values([...new Set(roleIds)].map((role_id) => ({ group_id: id, role_id }))).execute();
};
export const createGroup = (db: Db, actor: Actor, { name, roleIds }: z.output<typeof accessGroupFields>) => db.transaction().execute(async (tx) => {
  differs(await getGroups(tx), name);
  const roles = await roleNames(tx, roleIds);
  const { id } = await tx.insertInto('access_group').values({ name }).returning('id').executeTakeFirstOrThrow();
  await writeRoles(tx, id, roleIds);
  await audit(tx, actor, { record: 'group', recordId: id, label: name, action: 'create', changes: { roles } });
  return id;
});
export const updateGroup = (db: Db, actor: Actor, id: string, changes: Changes<string>) => db.transaction().execute(async (tx) => {
  const groups = await getGroups(tx), group = groups.find((g) => g.id === id);
  if (!group) throw notFound('group');
  const { next, changed } = applyChanges(accessGroupFields, { name: group.name, roleIds: group.roleIds.toSorted() }, sortedList(changes, 'roleIds'));
  if (!changed.length) return;
  differs(groups, next.name, id);
  const log = { ...(changed.includes('name') && { name: { from: group.name, to: next.name } }), ...(changed.includes('roleIds') && { roles: { from: await roleNames(tx, group.roleIds), to: await roleNames(tx, next.roleIds) } }) };
  await tx.updateTable('access_group').set({ name: next.name }).where('id', '=', id).execute();
  await writeRoles(tx, id, next.roleIds);
  await audit(tx, actor, { record: 'group', recordId: id, label: next.name, action: 'change', changes: log });
});
export const deleteGroup = (db: Db, actor: Actor, id: string) => db.transaction().execute(async (tx) => {
  const group = (await getGroups(tx)).find((g) => g.id === id);
  if (!group) throw notFound('group');
  if (group.members) throw invalid(`${group.members === 1 ? '1 user is' : `${group.members} users are`} in ${group.name}, including anyone inactive. Take them out first.`);
  await tx.deleteFrom('access_group').where('id', '=', id).execute();
  await audit(tx, actor, { record: 'group', recordId: id, label: group.name, action: 'delete' });
});
