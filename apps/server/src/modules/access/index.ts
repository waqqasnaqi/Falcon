import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { sql } from 'kysely';
import { LEVELS, PAGES, PERMISSIONS, resolveAccess, type Access, type AreaLevels, type Capability, type Level, type OwnAccessView, type Page, type Permission, type RoleGrant, type UserFilter, type UsersView, userFields } from '@falcon/shared';
import { applyChanges, sortedList, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { AppError, invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { findPerson, getPersonNames } from '../people/index.ts';
import { areasOf, areasOfAll, getAreas } from './areas.ts';
import { hash, verify } from './password.ts';
import { getGroups, getRoles } from './roles.ts';

export * from './roles.ts';
export { setUserArea } from './areas.ts';

export interface SignedInUser { id: string; username: string; access: Access; personId: string | null }
const SESSION_HOURS = 12;
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');
// Checked when a username is unknown, so response time does not reveal which names exist.
const decoy = hash(randomBytes(16).toString('hex'));

export const needsSetup = async (db: Db | Tx) => !(await db.selectFrom('user_account').select('id').limit(1).executeTakeFirst());

export async function setUp(db: Db, expectedCode: string, input: { code: string; username: string; password: string }, prepare: (tx: Tx, actor: Actor) => Promise<unknown>): Promise<void> {
  if (!timingSafeEqual(Buffer.from(tokenHash(input.code)), Buffer.from(tokenHash(expectedCode)))) {
    throw invalid('That setup code is not correct', { code: 'Not correct' });
  }
  const password_hash = await hash(input.password);
  await db.transaction().execute(async (tx) => {
    if (!(await needsSetup(tx))) throw new AppError(409, { code: 'already-set-up', message: 'Falcon is already set up. Sign in instead.' });
    const user = await tx.insertInto('user_account').values({ username: input.username, password_hash, super_admin: true }).returning('id').executeTakeFirstOrThrow();
    await audit(tx, { id: user.id, username: input.username }, { record: 'user', recordId: user.id, label: input.username, action: 'set up workspace' });
    await prepare(tx, { id: user.id, username: input.username });
  });
}

export async function signIn(db: Db, username: string, password: string): Promise<{ token: string; expires: Date }> {
  const key = username.toLowerCase();
  // The attempt is counted before the password is checked, so parallel guesses cannot slip past the limit,
  // and the slow check runs outside the transaction, so it does not hold up anyone else.
  const attempt = await db.transaction().execute(async (tx) => {
    const throttle = await tx.selectFrom('sign_in_throttle').selectAll().where('username', '=', key).executeTakeFirst();
    const wait = throttle?.locked_until ? Math.ceil((throttle.locked_until.getTime() - Date.now()) / 1000) : 0;
    if (wait > 0) return { wait };
    const failures = (throttle?.failures ?? 0) + 1;
    const locked_until = failures >= 5 ? new Date(Date.now() + Math.min(900, 30 * 2 ** Math.min(failures - 5, 10)) * 1000) : new Date();
    await tx.insertInto('sign_in_throttle').values({ username: key, failures, locked_until }).onConflict((c) => c.column('username').doUpdateSet({ failures, locked_until })).execute();
    return { user: await tx.selectFrom('user_account').select(['id', 'password_hash', 'active']).where(sql`fold(username)`, '=', key).executeTakeFirst() };
  });
  if (attempt.wait) {
    const minutes = Math.ceil(attempt.wait / 60);
    throw new AppError(429, { code: 'throttled', message: `Too many attempts. Try again in ${attempt.wait < 60 ? `${attempt.wait} seconds` : `${minutes} minute${minutes > 1 ? 's' : ''}`}.` }, { 'retry-after': String(attempt.wait) });
  }
  const { user } = attempt;
  const matches = await verify(user?.password_hash ?? (await decoy), password);
  if (!user || !matches || !user.active) throw new AppError(401, { code: 'refused', message: 'The username or password is not correct' });
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_HOURS * 3_600_000);
  await db.transaction().execute(async (tx) => {
    await tx.deleteFrom('sign_in_throttle').where('username', '=', key).execute();
    await tx.deleteFrom('session').where('expires_at', '<', new Date()).execute();
    // Most of these are names that do not exist, which nobody will ever sign in with.
    await tx.deleteFrom('sign_in_throttle').where((e) => e.or([e('locked_until', 'is', null), e('locked_until', '<', new Date(Date.now() - 86_400_000))])).execute();
    await tx.insertInto('session').values({ token_hash: tokenHash(token), user_id: user.id, expires_at: expires }).execute();
    await tx.updateTable('user_account').set({ last_sign_in: new Date() }).where('id', '=', user.id).execute();
  });
  return { token, expires };
}

export const signOut = (db: Db, token: string) => db.deleteFrom('session').where('token_hash', '=', tokenHash(token)).execute();

/** Read on every request, so deactivation and permission changes apply to the next one. */
export async function findSession(db: Db, token: string): Promise<SignedInUser | undefined> {
  const user = await db.selectFrom('session').innerJoin('user_account', 'user_account.id', 'session.user_id')
    .select(['user_account.id', 'username', 'super_admin', 'person_id'])
    .where('token_hash', '=', tokenHash(token)).where('expires_at', '>', new Date()).where('active', '=', true).executeTakeFirst();
  if (!user) return undefined;
  const roles = user.super_admin ? [] : await rolesFor(db, user.id);
  const areas = await areasOf(db, { id: user.id, personId: user.person_id, superAdmin: user.super_admin }, roles);
  return { id: user.id, username: user.username, personId: user.person_id, access: resolveAccess(user.super_admin, roles, areas) };
}

async function rolesFor(db: Db, userId: string): Promise<RoleGrant[]> {
  const rows = await sql<{ capabilities: string; pages: string; permissions: string; areas: string }>`
    select (select json_group_object(capability, level) from role_capability_level where role_id = r.id) as capabilities,
           (select json_group_object(page, level) from role_page_level where role_id = r.id) as pages,
           (select json_group_array(permission) from role_permission where role_id = r.id) as permissions,
           (select json_group_object(area, level) from role_area_level where role_id = r.id) as areas
    from access_role r
    where r.id in (select gr.role_id from group_role gr join group_member gm using (group_id) where gm.user_id = ${userId})`.execute(db);
  return rows.rows.map((r) => ({
    capabilities: JSON.parse(r.capabilities) as Partial<Record<Capability, Level>>,
    pages: JSON.parse(r.pages) as Partial<Record<Page, Level>>,
    permissions: JSON.parse(r.permissions) as Permission[],
    areas: JSON.parse(r.areas) as AreaLevels,
  }));
}

export async function changePassword(db: Db, user: SignedInUser, token: string, current: string, next: string): Promise<void> {
  const row = await db.selectFrom('user_account').select('password_hash').where('id', '=', user.id).executeTakeFirstOrThrow();
  if (!(await verify(row.password_hash, current))) throw invalid('Your current password is not correct', { current: 'Not correct' });
  const password_hash = await hash(next);
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('user_account').set({ password_hash }).where('id', '=', user.id).execute();
    await tx.deleteFrom('session').where('user_id', '=', user.id).where('token_hash', '!=', tokenHash(token)).execute();
    await audit(tx, user, { record: 'user', recordId: user.id, label: user.username, action: 'change own password' });
  });
}

/** Signs the user out everywhere and lifts any wait, so the new password works at once. For the app and the command on the server. */
export async function setPassword(tx: Tx, actor: Actor, user: { id: string; username: string }, password_hash: string): Promise<void> {
  await tx.updateTable('user_account').set({ password_hash }).where('id', '=', user.id).execute();
  await tx.deleteFrom('session').where('user_id', '=', user.id).execute();
  await tx.deleteFrom('sign_in_throttle').where('username', '=', user.username.toLowerCase()).execute();
  await audit(tx, actor, { record: 'user', recordId: user.id, label: user.username, action: 'reset password' });
}
export async function resetPassword(db: Db, actor: Actor, id: string, password: string): Promise<void> {
  if (id === actor.id) throw invalid('Use Change password in your own menu, so you stay signed in');
  const password_hash = await hash(password);
  await db.transaction().execute(async (tx) => {
    const user = await tx.selectFrom('user_account').select(['id', 'username']).where('id', '=', id).executeTakeFirst();
    if (!user) throw notFound('user');
    await setPassword(tx, actor, user, password_hash);
  });
}
/** For the command run on the server, when nobody who could reset it can sign in. */
export async function resetPasswordByName(db: Db, username: string): Promise<{ username: string; password: string; active: boolean } | undefined> {
  const user = await db.selectFrom('user_account').select(['id', 'username', 'active']).where(sql`fold(username)`, '=', username.trim().toLowerCase()).executeTakeFirst();
  if (!user) return undefined;
  const password = randomBytes(12).toString('base64url'), password_hash = await hash(password);
  await db.transaction().execute((tx) => setPassword(tx, { id: null, username: 'Server command' }, user, password_hash));
  return { username: user.username, password, active: user.active };
}

export const superAdmins = async (db: Db) => (await db.selectFrom('user_account').select('username').where('super_admin', '=', true).orderBy('username').execute()).map((u) => u.username);

export async function listUsers(db: Db, filter: UserFilter, timeZone: string): Promise<UsersView> {
  const [rows, members, groups, roles, people, { areas, forUser }] = await Promise.all([
    db.selectFrom('user_account').select(['id', 'username', 'active', 'super_admin', 'person_id', 'last_sign_in']).orderBy(sql`fold(username)`).execute(),
    db.selectFrom('group_member').selectAll().execute(), getGroups(db), getRoles(db), getPersonNames(db), areasOfAll(db),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const rolesOf = new Map(groups.map((g) => [g.id, roles.filter((r) => g.roleIds.includes(r.id))]));
  const users = rows.map((u) => ({ u, groupIds: members.filter((m) => m.user_id === u.id).map((m) => m.group_id) })).map(({ u, groupIds }) => ({
    id: u.id, username: u.username, active: u.active, superAdmin: u.super_admin, groupIds, areas: forUser({ id: u.id, personId: u.person_id, superAdmin: u.super_admin }, groupIds.flatMap((g) => rolesOf.get(g) ?? [])),
    personId: u.person_id, personName: names.get(u.person_id ?? '') ?? null, lastSignIn: u.last_sign_in?.toISOString() ?? null,
  }));
  const local = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const withRole = filter.role && new Set(groups.filter((g) => g.roleIds.some((r) => filter.role!.includes(r))).map((g) => g.id));
  return {
    total: users.length, groups, roles, areas,
    users: users.filter((u) => {
      const day = u.lastSignIn && local.format(new Date(u.lastSignIn));
      return (!filter.q || `${u.username} ${u.personName ?? ''}`.toLowerCase().includes(filter.q.toLowerCase())) && (!filter.group || u.groupIds.some((g) => filter.group!.includes(g))) && (!withRole || u.groupIds.some((g) => withRole.has(g)))
        && (!filter.status || u.active === (filter.status === 'active')) && (!filter.show || (filter.show === 'super' ? u.superAdmin : !u.lastSignIn)) && (!filter.from || (day && day >= filter.from)) && (!filter.to || (day && day <= filter.to));
    }),
  };
}

/** The reader's own access, with the groups each part comes from. */
export async function ownAccess(db: Db, user: SignedInUser): Promise<OwnAccessView> {
  const [groups, roles, member, person] = await Promise.all([getGroups(db), getRoles(db), db.selectFrom('group_member').select('group_id').where('user_id', '=', user.id).execute(), personName(db, user.personId)]);
  const mine = groups.filter((g) => member.some((m) => m.group_id === g.id)).map((g) => ({ name: g.name, roles: roles.filter((r) => g.roleIds.includes(r.id)) }));
  const { superAdmin } = user.access;
  return {
    username: user.username, person, superAdmin, groups: mine.map((g) => ({ name: g.name, roles: g.roles.map((r) => r.name) })),
    pages: (Object.keys(PAGES) as Page[]).map((page) => {
      const level = user.access.pages[page];
      return { page, level, from: superAdmin || level === LEVELS[0] ? [] : mine.filter((g) => resolveAccess(false, g.roles).pages[page] === level).map((g) => g.name) };
    }),
    permissions: PERMISSIONS.filter((p) => user.access.permissions.includes(p)).map((permission) => ({ permission, from: superAdmin ? [] : mine.filter((g) => g.roles.some((r) => r.permissions.includes(permission))).map((g) => g.name) })),
    areas: (await getAreas(db)).filter((a) => user.access.areas[a.id]).map((a) => ({ name: a.name, thank: user.access.areas[a.id] === 'write' })),
  };
}
const personName = async (db: Db | Tx, id: string | null) => (id ? (await getPersonNames(db)).find((p) => p.id === id)?.name ?? null : null);
const mustBeKnown = async (tx: Tx, personId: string | null) => { if (personId && (await findPerson(tx, personId)).erased) throw invalid('The personal details of this person were erased, so a login cannot say who they are', { personId: 'Choose someone else' }); };
const groupNames = async (tx: Tx, ids: string[]) => (await getGroups(tx)).filter((g) => ids.includes(g.id)).map((g) => g.name).join(', ');

export async function createUser(db: Db, actor: Actor, input: { username: string; password: string; groupIds: string[]; personId: string | null }): Promise<string> {
  const password_hash = await hash(input.password);
  return db.transaction().execute(async (tx) => {
    await mustBeKnown(tx, input.personId);
    const { id } = await tx.insertInto('user_account').values({ username: input.username, password_hash, person_id: input.personId }).returning('id').executeTakeFirstOrThrow();
    if (input.groupIds.length) await tx.insertInto('group_member').values(input.groupIds.map((group_id) => ({ group_id, user_id: id }))).execute();
    await audit(tx, actor, { record: 'user', recordId: id, label: input.username, action: 'create', changes: { groups: await groupNames(tx, input.groupIds), person: await personName(tx, input.personId) } });
    return id;
  });
}

/** Someone else may have taken access away since this was opened, so every field says what it was. */
export async function changeUser(db: Db, actor: Actor, id: string, changes: Changes<string>): Promise<void> {
  await db.transaction().execute(async (tx) => {
    const user = await tx.selectFrom('user_account').selectAll().where('id', '=', id).executeTakeFirst();
    if (!user) throw notFound('user');
    const before = (await tx.selectFrom('group_member').select('group_id').where('user_id', '=', id).execute()).map((m) => m.group_id).sort();
    const saved = { active: user.active, superAdmin: user.super_admin, groupIds: before, personId: user.person_id };
    const { next, changed } = applyChanges(userFields, saved, sortedList(changes, 'groupIds'));
    if (!changed.length) return;
    if (changed.includes('personId')) await mustBeKnown(tx, next.personId);
    if (user.active && user.super_admin && !(next.active && next.superAdmin)) {
      const other = await tx.selectFrom('user_account').select('id').where('active', '=', true).where('super_admin', '=', true).where('id', '!=', id).executeTakeFirst();
      if (!other) throw invalid('This is the last active SuperAdmin. Appoint another one first.');
    }
    const inWords = async (v: typeof saved) => ({ active: v.active, superAdmin: v.superAdmin, groups: await groupNames(tx, v.groupIds), person: await personName(tx, v.personId) });
    const was = await inWords(saved), is = await inWords(next);
    await tx.updateTable('user_account').set({ active: next.active, super_admin: next.superAdmin, person_id: next.personId }).where('id', '=', id).execute();
    if (!next.active) await tx.deleteFrom('session').where('user_id', '=', id).execute();
    if (changed.includes('groupIds')) {
      await tx.deleteFrom('group_member').where('user_id', '=', id).execute();
      if (next.groupIds.length) await tx.insertInto('group_member').values([...new Set(next.groupIds)].map((group_id) => ({ group_id, user_id: id }))).execute();
    }
    await audit(tx, actor, { record: 'user', recordId: id, label: user.username, action: 'change', changes: Object.fromEntries((Object.keys(is) as (keyof typeof is)[]).filter((k) => was[k] !== is[k]).map((k) => [k, { from: was[k], to: is[k] }])) });
  });
}

/** Puts many users in some groups and takes them out of others, in one save. Users already in the right state are left alone. */
export async function changeUsersGroups(db: Db, actor: Actor, input: { userIds: string[]; add: string[]; remove: string[] }): Promise<{ changed: number }> {
  const userIds = [...new Set(input.userIds)];
  return db.transaction().execute(async (tx) => {
    const users = await tx.selectFrom('user_account').select(['id', 'username']).where('id', 'in', userIds).execute();
    if (users.length !== userIds.length) throw notFound('user');
    const groups = new Set((await getGroups(tx)).map((g) => g.id));
    if ([...input.add, ...input.remove].some((g) => !groups.has(g))) throw notFound('group');
    const members = await tx.selectFrom('group_member').select(['user_id', 'group_id']).where('user_id', 'in', userIds).execute();
    let changed = 0;
    for (const user of users) {
      const before = members.filter((m) => m.user_id === user.id).map((m) => m.group_id);
      const next = [...new Set([...before, ...input.add])].filter((g) => !input.remove.includes(g));
      const adding = next.filter((g) => !before.includes(g)), removing = before.filter((g) => !next.includes(g));
      if (!adding.length && !removing.length) continue;
      if (removing.length) await tx.deleteFrom('group_member').where('user_id', '=', user.id).where('group_id', 'in', removing).execute();
      if (adding.length) await tx.insertInto('group_member').values(adding.map((group_id) => ({ group_id, user_id: user.id }))).execute();
      await audit(tx, actor, { record: 'user', recordId: user.id, label: user.username, action: 'change', changes: { groups: { from: await groupNames(tx, before.sort()), to: await groupNames(tx, next.sort()) } } });
      changed++;
    }
    return { changed };
  });
}

export const loginOf = (tx: Tx, personId: string) => tx.selectFrom('user_account').select(['username', 'active']).where('person_id', '=', personId).executeTakeFirst();
export const unlinkPerson = (tx: Tx, personId: string) => tx.updateTable('user_account').set({ person_id: null }).where('person_id', '=', personId).execute();
export const peopleWithLogin = async (db: Db) => (await db.selectFrom('user_account').select('person_id').where('person_id', 'is not', null).execute()).map((u) => u.person_id!);
