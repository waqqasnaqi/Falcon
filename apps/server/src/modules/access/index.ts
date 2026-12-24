import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { sql } from 'kysely';
import { resolveAccess, type Access, type Capability, type Level, type Page, type Permission, type RoleGrant, type UsersView } from '@falcon/shared';
import type { Db, Tx } from '../../db.ts';
import { AppError, invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { getPersonNames } from '../people/index.ts';

export interface SignedInUser { id: string; username: string; access: Access }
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
    await sql`select pg_advisory_xact_lock(727002)`.execute(tx);
    if (!(await needsSetup(tx))) throw new AppError(409, { code: 'already-set-up', message: 'Falcon is already set up. Sign in instead.' });
    const user = await tx.insertInto('user_account').values({ username: input.username, password_hash, super_admin: true }).returning('id').executeTakeFirstOrThrow();
    await audit(tx, { id: user.id, username: input.username }, { record: 'user', recordId: user.id, action: 'set up workspace' });
    await prepare(tx, { id: user.id, username: input.username });
  });
}

export async function signIn(db: Db, username: string, password: string): Promise<{ token: string; expires: Date }> {
  const key = username.toLowerCase();
  const outcome = await db.transaction().execute(async (tx) => {
    // One attempt at a time per username, so parallel guesses cannot slip past the limit.
    await sql`select pg_advisory_xact_lock(727003, hashtext(${key}))`.execute(tx);
    const throttle = await tx.selectFrom('sign_in_throttle').selectAll().where('username', '=', key).executeTakeFirst();
    const wait = throttle?.locked_until ? Math.ceil((throttle.locked_until.getTime() - Date.now()) / 1000) : 0;
    if (wait > 0) return { wait };

    const user = await tx.selectFrom('user_account').selectAll().where(sql`lower(username)`, '=', key).executeTakeFirst();
    const matches = await verify(user?.password_hash ?? (await decoy), password);
    if (!user || !matches || !user.active) {
      const failures = (throttle?.failures ?? 0) + 1;
      const locked_until = failures >= 5 ? new Date(Date.now() + Math.min(900, 30 * 2 ** Math.min(failures - 5, 10)) * 1000) : null;
      await tx.insertInto('sign_in_throttle').values({ username: key, failures, locked_until })
        .onConflict((c) => c.column('username').doUpdateSet({ failures, locked_until })).execute();
      return { refused: true };
    }
    await tx.deleteFrom('sign_in_throttle').where('username', '=', key).execute();
    await tx.deleteFrom('session').where('expires_at', '<', new Date()).execute();
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(Date.now() + SESSION_HOURS * 3_600_000);
    await tx.insertInto('session').values({ token_hash: tokenHash(token), user_id: user.id, expires_at: expires }).execute();
    return { token, expires };
  });
  if ('wait' in outcome) {
    const minutes = Math.ceil(outcome.wait! / 60);
    throw new AppError(429, { code: 'throttled', message: `Too many attempts. Try again in ${outcome.wait! < 60 ? `${outcome.wait} seconds` : `${minutes} minute${minutes > 1 ? 's' : ''}`}.` }, { 'retry-after': String(outcome.wait) });
  }
  if ('refused' in outcome) throw new AppError(401, { code: 'refused', message: 'The username or password is not correct' });
  return outcome;
}

export const signOut = (db: Db, token: string) => db.deleteFrom('session').where('token_hash', '=', tokenHash(token)).execute();

/** Read on every request, so deactivation and permission changes apply to the next one. */
export async function findSession(db: Db, token: string): Promise<SignedInUser | undefined> {
  const user = await db.selectFrom('session').innerJoin('user_account', 'user_account.id', 'session.user_id')
    .select(['user_account.id', 'username', 'super_admin'])
    .where('token_hash', '=', tokenHash(token)).where('expires_at', '>', new Date()).where('active', '=', true).executeTakeFirst();
  if (!user) return undefined;
  return { id: user.id, username: user.username, access: resolveAccess(user.super_admin, user.super_admin ? [] : await rolesFor(db, user.id)) };
}

async function rolesFor(db: Db, userId: string): Promise<RoleGrant[]> {
  const rows = await sql<{ capabilities: Record<string, Level> | null; pages: Record<string, Level> | null; permissions: string[] | null }>`
    select (select jsonb_object_agg(capability, level) from role_capability_level where role_id = r.id) as capabilities,
           (select jsonb_object_agg(page, level) from role_page_level where role_id = r.id) as pages,
           (select array_agg(permission) from role_permission where role_id = r.id) as permissions
    from access_role r
    where r.id in (select gr.role_id from group_role gr join group_member gm using (group_id) where gm.user_id = ${userId})`.execute(db);
  return rows.rows.map((r) => ({
    capabilities: (r.capabilities ?? {}) as Partial<Record<Capability, Level>>,
    pages: (r.pages ?? {}) as Partial<Record<Page, Level>>,
    permissions: (r.permissions ?? []) as Permission[],
  }));
}

export async function changePassword(db: Db, user: SignedInUser, token: string, current: string, next: string): Promise<void> {
  const row = await db.selectFrom('user_account').select('password_hash').where('id', '=', user.id).executeTakeFirstOrThrow();
  if (!(await verify(row.password_hash, current))) throw invalid('Your current password is not correct', { current: 'Not correct' });
  const password_hash = await hash(next);
  await db.transaction().execute(async (tx) => {
    await tx.updateTable('user_account').set({ password_hash }).where('id', '=', user.id).execute();
    await tx.deleteFrom('session').where('user_id', '=', user.id).where('token_hash', '!=', tokenHash(token)).execute();
    await audit(tx, user, { record: 'user', recordId: user.id, action: 'change own password' });
  });
}

export async function listUsers(db: Db): Promise<UsersView> {
  const [users, members, groups, people] = await Promise.all([
    db.selectFrom('user_account').select(['id', 'username', 'active', 'super_admin', 'person_id']).orderBy(sql`lower(username)`).execute(),
    db.selectFrom('group_member').selectAll().execute(),
    db.selectFrom('access_group as g').leftJoin('group_role as gr', 'gr.group_id', 'g.id').leftJoin('access_role as r', 'r.id', 'gr.role_id')
      .select(['g.id', 'g.name', sql<string[]>`coalesce(array_agg(r.name) filter (where r.name is not null), '{}')`.as('roles')]).groupBy(['g.id', 'g.name']).orderBy('g.name').execute(),
    getPersonNames(db),
  ]);
  const names = new Map(people.map((p) => [p.id, p.name]));
  return {
    users: users.map((u) => ({ id: u.id, username: u.username, active: u.active, superAdmin: u.super_admin, groupIds: members.filter((m) => m.user_id === u.id).map((m) => m.group_id), personId: u.person_id, personName: names.get(u.person_id ?? '') ?? null })),
    groups,
  };
}

export async function createUser(db: Db, actor: Actor, input: { username: string; password: string; groupIds: string[]; personId: string | null }): Promise<string> {
  const password_hash = await hash(input.password);
  return db.transaction().execute(async (tx) => {
    const { id } = await tx.insertInto('user_account').values({ username: input.username, password_hash, person_id: input.personId }).returning('id').executeTakeFirstOrThrow();
    if (input.groupIds.length) await tx.insertInto('group_member').values(input.groupIds.map((group_id) => ({ group_id, user_id: id }))).execute();
    await audit(tx, actor, { record: 'user', recordId: id, action: 'create', changes: { username: input.username, groupIds: input.groupIds } });
    return id;
  });
}

export async function changeUser(db: Db, actor: Actor, id: string, change: { active?: boolean; superAdmin?: boolean; groupIds?: string[]; personId?: string | null }): Promise<void> {
  await db.transaction().execute(async (tx) => {
    await sql`select pg_advisory_xact_lock(727004)`.execute(tx);
    const user = await tx.selectFrom('user_account').selectAll().where('id', '=', id).executeTakeFirst();
    if (!user) throw notFound('user');
    const next = { active: change.active ?? user.active, super_admin: change.superAdmin ?? user.super_admin, person_id: change.personId === undefined ? user.person_id : change.personId };
    if (user.active && user.super_admin && !(next.active && next.super_admin)) {
      const other = await tx.selectFrom('user_account').select('id').where('active', '=', true).where('super_admin', '=', true).where('id', '!=', id).executeTakeFirst();
      if (!other) throw invalid('This is the last active SuperAdmin. Appoint another one first.');
    }
    await tx.updateTable('user_account').set(next).where('id', '=', id).execute();
    if (!next.active) await tx.deleteFrom('session').where('user_id', '=', id).execute();
    if (change.groupIds) {
      await tx.deleteFrom('group_member').where('user_id', '=', id).execute();
      if (change.groupIds.length) await tx.insertInto('group_member').values([...new Set(change.groupIds)].map((group_id) => ({ group_id, user_id: id }))).execute();
    }
    await audit(tx, actor, { record: 'user', recordId: id, action: 'change access', changes: change });
  });
}

export const peopleWithLogin = async (db: Db) => (await db.selectFrom('user_account').select('person_id').where('person_id', 'is not', null).execute()).map((u) => u.person_id!);
