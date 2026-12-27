import type { z } from 'zod';
import { areaLevel, type Access, type AreaLevels, type Level, type RoleGrant, type UserView, type userAreaChange } from '@falcon/shared';
import { outOfDate } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { getHomes, getUnits } from '../people/index.ts';
import { getWorkspace } from '../workspace/index.ts';

// Whose islands someone can see in the Kudos garden, and where they can thank people.

export const getAreas = async (db: Db | Tx) => (await getUnits(db)).filter((u) => u.kind === 'area').map(({ id, name }) => ({ id, name }));
export const AREA_WORDS: Record<Level, string> = { none: 'no access', read: 'see', write: 'see and thank' };

/** One fixed order, without what says nothing: no access is the start, and a level equal to the one it would replace changes nothing. */
export function tidyAreas({ all = 'none', own, ...single }: AreaLevels): AreaLevels {
  const mine = own && own !== all ? own : undefined;
  return {
    ...(all !== 'none' && { all }), ...(mine && { own: mine }),
    ...Object.fromEntries(Object.entries(single).filter(([, level]) => level && (mine || level !== all)).sort(([a], [b]) => (a < b ? -1 : 1))),
  };
}

/** What one user gets in every area. A level chosen for them replaces what their roles say. */
function levelsFor(areas: { id: string }[], roles: Pick<RoleGrant, 'areas'>[], own: string | null, chosen: ReadonlyMap<string, Level>): UserView['areas'] {
  return Object.fromEntries(areas.map(({ id }) => [id, { roles: areaLevel(roles, id, own), set: chosen.get(id) ?? null }]));
}
const ownArea = async (db: Db | Tx, personId: string | null) => (personId ? (await getHomes(db, (await getWorkspace(db)).today, personId)).get(personId) ?? null : null);

/** Runs on every request, so where someone belongs is looked up only if one of their roles depends on it. */
export async function areasOf(db: Db, user: { id: string; personId: string | null; superAdmin: boolean }, roles: RoleGrant[]): Promise<Access['areas']> {
  const areas = await getAreas(db);
  if (user.superAdmin) return Object.fromEntries(areas.map((a) => [a.id, 'write' as const]));
  const chosen = new Map((await db.selectFrom('user_area_level').select(['area_id', 'level']).where('user_id', '=', user.id).execute()).map((r) => [r.area_id, r.level]));
  const levels = levelsFor(areas, roles, roles.some((r) => r.areas.own) ? await ownArea(db, user.personId) : null, chosen);
  return Object.fromEntries(Object.entries(levels).flatMap(([id, l]) => { const level = l.set ?? l.roles; return level === 'none' ? [] : [[id, level]]; }));
}

/** The same for every user at once, for the page where it is decided. */
export async function areasOfAll(db: Db): Promise<{ areas: { id: string; name: string }[]; forUser: (user: { id: string; personId: string | null; superAdmin: boolean }, roles: RoleGrant[]) => UserView['areas'] }> {
  const [areas, rows, homes] = [await getAreas(db), await db.selectFrom('user_area_level').selectAll().execute(), await getHomes(db, (await getWorkspace(db)).today)];
  const byUser = Map.groupBy(rows, (r) => r.user_id);
  return {
    areas,
    forUser: (user, roles) => (user.superAdmin ? Object.fromEntries(areas.map((a) => [a.id, { roles: 'write' as const, set: null }]))
      : levelsFor(areas, roles, homes.get(user.personId ?? '') ?? null, new Map(byUser.get(user.id)?.map((r) => [r.area_id, r.level])))),
  };
}

export const setUserArea = (db: Db, actor: Actor, userId: string, { areaId, from, to }: z.output<typeof userAreaChange>) => db.transaction().execute(async (tx) => {
  const user = await tx.selectFrom('user_account').select(['username', 'super_admin']).where('id', '=', userId).executeTakeFirst();
  if (!user) throw notFound('user');
  if (user.super_admin) throw invalid('A SuperAdmin can see and thank everyone');
  const area = (await getAreas(tx)).find((a) => a.id === areaId);
  if (!area) throw notFound('area');
  const saved = (await tx.selectFrom('user_area_level').select('level').where('user_id', '=', userId).where('area_id', '=', areaId).executeTakeFirst())?.level ?? null;
  if (saved === to) return;
  if (saved !== from) throw outOfDate([`what ${user.username} can do in ${area.name}`]);
  await tx.deleteFrom('user_area_level').where('user_id', '=', userId).where('area_id', '=', areaId).execute();
  if (to) await tx.insertInto('user_area_level').values({ user_id: userId, area_id: areaId, level: to }).execute();
  const words = (level: Level | null) => (level ? AREA_WORDS[level] : 'same as their groups');
  await audit(tx, actor, { record: 'user', recordId: userId, label: user.username, action: 'change', changes: { [`Kudos garden: ${area.name}`]: { from: words(saved), to: words(to) } } });
});
