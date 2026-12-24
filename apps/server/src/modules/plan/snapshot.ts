import { randomUUID } from 'node:crypto';
import type { VersionView } from '@falcon/shared';
import type { Db, Tx } from '../../db.ts';
import { notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { getUnits } from '../people/index.ts';
import { changePlan, insertAll } from './core.ts';

type NewId = (old: string) => string;
/** Lets another module keep its share of a plan in versions and copies. Runs after roles, teams and lines exist. */
export interface PlanPart { key: string; clear?: (tx: Tx, planId: string) => Promise<unknown>; read: (tx: Tx, planId: string) => Promise<unknown>; write: (tx: Tx, planId: string, data: never, newId: NewId) => Promise<void> }
const parts = new Map<string, PlanPart>();
export const registerPlanPart = (part: PlanPart) => { parts.set(part.key, part); };

type Row = Record<string, unknown>;
interface Snapshot { schema: 1; settings: Row; holidays: Row[]; roles: Row[]; teams: Row[]; teamRoles: Row[]; lines: Row[]; lineTeams: Row[]; milestones: Row[]; parts: Record<string, unknown> }

export async function takeSnapshot(tx: Tx, planId: string): Promise<Snapshot> {
  const all = (table: 'plan_holiday' | 'role' | 'delivery_team' | 'delivery_team_role' | 'project_line' | 'line_team' | 'milestone') =>
    tx.selectFrom(table).selectAll().where('plan_id', '=', planId).execute() as Promise<Row[]>;
  const settings = await tx.selectFrom('plan').select(['name', 'currency', 'start_date', 'end_date', 'hours_per_day', 'weekend', 'sponsor', 'manager', 'department', 'notes']).where('id', '=', planId).executeTakeFirst();
  if (!settings) throw notFound('plan');
  const extra: Record<string, unknown> = {};
  for (const part of parts.values()) extra[part.key] = await part.read(tx, planId);
  return {
    schema: 1, settings, holidays: await all('plan_holiday'), roles: await all('role'), teams: await all('delivery_team'), teamRoles: await all('delivery_team_role'),
    lines: await all('project_line'), lineTeams: await all('line_team'), milestones: await all('milestone'), parts: extra,
  };
}

/** Fills an empty plan. `newId` keeps ids for a restore and replaces them for a copy. */
export async function writeSnapshot(tx: Tx, planId: string, s: Snapshot, newId: NewId): Promise<void> {
  const own = (rows: Row[], ...ids: string[]) => rows.map((r) => ({ ...r, plan_id: planId, ...Object.fromEntries(ids.filter((k) => r[k]).map((k) => [k, newId(r[k] as string)])) }));
  await insertAll(tx, 'plan_holiday', own(s.holidays));
  await insertAll(tx, 'role', own(s.roles, 'id'));
  // An organisation team may have been deleted since; the delivery team then simply has no link.
  const units = new Set((await getUnits(tx)).map((u) => u.id));
  await insertAll(tx, 'delivery_team', own(s.teams, 'id').map((t: Row) => ({ ...t, organisation_team_id: units.has(t.organisation_team_id as string) ? t.organisation_team_id : null })));
  await insertAll(tx, 'delivery_team_role', own(s.teamRoles, 'team_id', 'role_id'));
  await insertAll(tx, 'project_line', own(s.lines, 'id'));
  await insertAll(tx, 'line_team', own(s.lineTeams, 'id', 'line_id', 'team_id'));
  await insertAll(tx, 'milestone', own(s.milestones, 'id', 'line_id'));
  for (const part of parts.values()) if (s.parts[part.key]) await part.write(tx, planId, s.parts[part.key] as never, newId);
}
export function freshIds(): NewId {
  const ids = new Map<string, string>();
  return (old) => { if (!ids.has(old)) ids.set(old, randomUUID()); return ids.get(old)!; };
}

export const listVersions = async (db: Db | Tx, planId: string): Promise<VersionView[]> =>
  (await db.selectFrom('plan_version').select(['id', 'name', 'created_at', 'created_by as createdBy', 'line_count as lineCount']).where('plan_id', '=', planId).orderBy('created_at', 'desc').execute())
    .map(({ created_at, ...v }) => ({ ...v, createdAt: created_at.toISOString() }));

async function insertVersion(tx: Tx, actor: Actor, planId: string, name: string): Promise<string> {
  const snapshot = await takeSnapshot(tx, planId);
  const { revision } = await tx.selectFrom('plan').select('revision').where('id', '=', planId).executeTakeFirstOrThrow();
  const { id } = await tx.insertInto('plan_version').values({
    plan_id: planId, name, created_by: actor.username, revision, line_count: snapshot.lines.filter((l) => !l.archived).length, snapshot: JSON.stringify(snapshot), created_at: new Date(),
  }).returning('id').executeTakeFirstOrThrow();
  return id;
}
export const saveVersion = (db: Db, actor: Actor, planId: string, name: string) => changePlan(db, actor, planId, async (tx) => {
  const id = await insertVersion(tx, actor, planId, name);
  return { entries: [{ record: 'version', recordId: id, label: name, action: 'save' }], result: id };
});

/** Status and Committed stay as they are now. The current state is saved first, so a restore can be undone. */
export const restoreVersion = (db: Db, actor: Actor, planId: string, versionId: string, confirmed: boolean) => changePlan(db, actor, planId, async (tx) => {
  const version = await tx.selectFrom('plan_version').select(['name', 'snapshot']).where('plan_id', '=', planId).where('id', '=', versionId).executeTakeFirst();
  if (!version) throw notFound('version');
  await insertVersion(tx, actor, planId, `Before restoring ${version.name}`.slice(0, 140));
  // Parts are cleared even if the version is older than they are, so nothing from the present is left behind.
  for (const part of parts.values()) await part.clear?.(tx, planId);
  for (const table of ['milestone', 'line_team', 'project_line', 'delivery_team_role', 'delivery_team', 'role', 'plan_holiday'] as const) await tx.deleteFrom(table).where('plan_id', '=', planId).execute();
  const snapshot = version.snapshot as Snapshot;
  await tx.updateTable('plan').set(snapshot.settings).where('id', '=', planId).execute();
  await writeSnapshot(tx, planId, snapshot, (id) => id);
  return { entries: [{ record: 'version', recordId: versionId, label: version.name, action: 'restore' }], result: undefined };
}, confirmed);
