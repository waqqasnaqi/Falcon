import { sql } from 'kysely';
import type { z } from 'zod';
import type { TeamShare } from '@falcon/engine';
import { unitFields, type UnitKind, type UnitView, type newUnit, type placement } from '@falcon/shared';
import { applyChanges, columnsFor, outOfDate, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { namesOf } from './names.ts';

const RECORD: Record<UnitKind, string> = { portfolio: 'portfolio', area: 'area', team: 'organisation team' };
const PARENT: Record<UnitKind, UnitKind | null> = { portfolio: null, area: 'portfolio', team: 'area' };

export const getUnits = async (db: Db | Tx): Promise<UnitView[]> =>
  (await db.selectFrom('organisation_unit').select(['id', 'kind', 'name', 'parent_id as parentId']).orderBy(sql`fold(name)`).execute()) as UnitView[];
/** Each person's teams over time, oldest first. The first set also covers the time before it. */
export async function getPlacements(db: Db | Tx, personId?: string): Promise<Map<string, { from: string; shares: TeamShare[] }[]>> {
  const rows = await db.selectFrom('team_allocation').select(['person_id', 'start_date', 'team_id', 'share']).orderBy('start_date').orderBy('share', 'desc').$if(!!personId, (q) => q.where('person_id', '=', personId!)).execute();
  return new Map([...Map.groupBy(rows, (r) => r.person_id)].map(([id, mine]) => [id, [...Map.groupBy(mine, (r) => r.start_date)].map(([from, set]) => ({ from, shares: set.map((r) => ({ teamId: r.team_id, share: Number(r.share) })) }))]));
}
/** The set that applies on a day. */
export const teamsOn = (sets: { from: string; shares: TeamShare[] }[] | undefined, day: string): TeamShare[] => (sets?.findLast((s) => s.from <= day) ?? sets?.[0])?.shares ?? [];

/** The area someone belongs to on a day: the one whose team has most of their time. Teams outside an area do not count. */
export async function getHomes(db: Db | Tx, day: string, personId?: string): Promise<Map<string, string>> {
  const [units, placements] = [await getUnits(db), await getPlacements(db, personId)];
  const areas = new Set(units.filter((u) => u.kind === 'area').map((u) => u.id)), areaOf = new Map(units.flatMap((u) => (u.parentId && areas.has(u.parentId) ? [[u.id, u.parentId] as const] : [])));
  return new Map([...placements].flatMap(([id, sets]) => {
    const [main] = teamsOn(sets, day).flatMap(({ teamId, share }) => { const area = areaOf.get(teamId ?? ''); return area ? [{ teamId: teamId!, share, area }] : []; }).toSorted((a, b) => b.share - a.share || (a.teamId < b.teamId ? -1 : 1));
    return main ? [[id, main.area] as const] : [];
  }));
}

/** Every parent must be one level up. */
export async function checkOrganisation(tx: Tx): Promise<void> {
  const units = await getUnits(tx);
  const byId = new Map(units.map((u) => [u.id, u]));
  for (const u of units) if (u.parentId && byId.get(u.parentId)?.kind !== PARENT[u.kind]) throw invalid(PARENT[u.kind] ? `${u.name} can only belong to ${PARENT[u.kind] === 'area' ? 'an area' : 'a portfolio'}` : `${u.name} is a portfolio, so it cannot belong to anything`, { parentId: 'Not allowed here' });
  const people = new Map((await tx.selectFrom('person').select(['id', 'name']).execute()).map((p) => [p.id, p.name]));
  for (const [id, sets] of await getPlacements(tx)) for (const s of sets) {
    if (s.shares.some((x) => x.teamId && byId.get(x.teamId)?.kind !== 'team')) throw invalid(`${people.get(id)} is placed in something that is not a team`);
    if (s.shares.reduce((n, x) => n + x.share, 0) > 100 + 1e-6) throw invalid(`${people.get(id)} has more than 100% across teams from ${s.from}`);
  }
}

export const createUnit = (db: Db, actor: Actor, input: z.output<typeof newUnit>) => db.transaction().execute(async (tx) => {
  const { id } = await tx.insertInto('organisation_unit').values({ kind: input.kind, name: input.name, parent_id: input.parentId }).returning('id').executeTakeFirstOrThrow();
  await checkOrganisation(tx);
  await audit(tx, actor, { record: RECORD[input.kind], recordId: id, label: input.name, action: 'create' });
  return id;
});
async function findUnit(tx: Tx, id: string): Promise<UnitView> {
  const unit = (await getUnits(tx)).find((u) => u.id === id);
  if (!unit) throw notFound('part of the organisation');
  return unit;
}
export const updateUnit = (db: Db, actor: Actor, id: string, changes: Changes<string>) => db.transaction().execute(async (tx) => {
  const unit = await findUnit(tx, id);
  const { next, changed, log } = applyChanges(unitFields, { name: unit.name, parentId: unit.parentId }, changes);
  if (!changed.length) return;
  await tx.updateTable('organisation_unit').set(columnsFor({ name: 'name', parentId: 'parent_id' }, changed, next)).where('id', '=', id).execute();
  await checkOrganisation(tx);
  if (log.parentId) { const names = new Map((await getUnits(tx)).map((u) => [u.id, u.name])); log.belongsTo = { from: names.get(unit.parentId ?? '') ?? null, to: names.get(next.parentId ?? '') ?? null }; delete log.parentId; }
  await audit(tx, actor, { record: RECORD[unit.kind], recordId: id, label: next.name, action: 'change', changes: log });
});
/** `usedBy` lets other modules object, since this one does not know about plans or PIs. */
export const deleteUnit = (db: Db, actor: Actor, id: string, usedBy: (tx: Tx) => Promise<string | undefined>) => db.transaction().execute(async (tx) => {
  const unit = await findUnit(tx, id);
  const inside = (await getUnits(tx)).filter((u) => u.parentId === id);
  if (inside.length) throw invalid(`${unit.name} still contains ${inside.map((u) => u.name).join(', ')}. Move or delete ${inside.length === 1 ? 'it' : 'them'} first.`);
  if (await tx.selectFrom('team_allocation').select('id').where('team_id', '=', id).executeTakeFirst()) throw invalid(`${unit.name} has or had people in it, so it is kept for past capacity. You can rename it.`);
  const user = await usedBy(tx);
  if (user) throw invalid(`${unit.name} is ${user}`);
  await tx.deleteFrom('organisation_unit').where('id', '=', id).execute();
  await audit(tx, actor, { record: RECORD[unit.kind], recordId: id, label: unit.name, action: 'delete' });
});

/** Puts everyone chosen in the same teams from one date on, or changes nobody. Later dates already planned stay. */
export const placePeople = (db: Db, actor: Actor, { people: shown, startDate, teams }: z.output<typeof placement>) => db.transaction().execute(async (tx) => {
  const personIds = [...new Set(shown.map((p) => p.id))];
  const people = await namesOf(tx, personIds);
  const units = new Map((await getUnits(tx)).map((u) => [u.id, u.name]));
  const now = await getPlacements(tx), key = (list: { teamId: string | null; share: number }[]) => list.flatMap((t) => (t.teamId ? [`${t.teamId} ${t.share}`] : [])).sort().join();
  const newer = shown.filter((p) => { const saved = key(teamsOn(now.get(p.id), startDate)); return saved !== key(p.teams) && saved !== key(teams); });
  if (newer.length) throw outOfDate([`the teams of ${newer.length > 3 ? `${newer.length} people` : newer.map((p) => people.get(p.id)).join(' and ')}`]);
  await tx.deleteFrom('team_allocation').where('person_id', 'in', personIds).where('start_date', '=', startDate).execute();
  const rows = personIds.flatMap((person_id) => (teams.length ? teams.map((t) => ({ person_id, start_date: startDate, team_id: t.teamId as string | null, share: t.share })) : [{ person_id, start_date: startDate, team_id: null, share: 100 }]));
  for (let i = 0; i < rows.length; i += 1000) await tx.insertInto('team_allocation').values(rows.slice(i, i + 1000)).execute();
  await checkOrganisation(tx);
  const inWords = teams.map((t) => `${t.share}% ${units.get(t.teamId)}`).join(', ') || 'no team';
  await audit(tx, actor, ...personIds.map((id) => ({ record: 'team allocation', recordId: id, label: people.get(id)!, action: 'change', changes: { from: startDate, teams: inWords } })));
});
export const removePlacement = (db: Db, actor: Actor, personId: string, startDate: string) => db.transaction().execute(async (tx) => {
  const people = await namesOf(tx, [personId]);
  const gone = await tx.deleteFrom('team_allocation').where('person_id', '=', personId).where('start_date', '=', startDate).returning('id').execute();
  if (!gone.length) throw notFound('change of team');
  await audit(tx, actor, { record: 'team allocation', recordId: personId, label: people.get(personId)!, action: 'delete', changes: { from: startDate } });
});
export const includePeople = (db: Db, actor: Actor, personIds: string[], included: boolean) => db.transaction().execute(async (tx) => {
  const people = await namesOf(tx, personIds);
  await tx.updateTable('person').set({ in_capacity: included }).where('id', 'in', personIds).execute();
  await audit(tx, actor, ...personIds.map((id) => ({ record: 'person', recordId: id, label: people.get(id)!, action: included ? 'include in capacity' : 'leave out of capacity' })));
});
