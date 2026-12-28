import { randomUUID } from 'node:crypto';
import type { VersionView } from '@falcon/shared';
import type { Db, Tx } from '../../db.ts';
import { notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { getUnits } from '../people/index.ts';
import { changePlan, insertAll } from './core.ts';

type NewId = (old: string) => string;
/** Lets another module keep its share of a plan in versions and copies. Runs after roles, teams and lines exist. */
export interface PlanPart { key: string; clear?: (tx: Tx, planId: string) => Promise<unknown>; read: (tx: Tx, planId: string) => Promise<unknown>; write: (tx: Tx, planId: string, data: never, newId: NewId, setupOnly: boolean) => Promise<void>;
  /** Cost groups that something outside versions still needs, so restoring one must not remove them. */ keepsGroups?: (tx: Tx, planId: string) => Promise<string[]>;
  /** Copies what the part holds for one line to its duplicate. */ copyLine?: (tx: Tx, planId: string, from: string, to: string) => Promise<void> }
const parts = new Map<string, PlanPart>();
export const registerPlanPart = (part: PlanPart) => { parts.set(part.key, part); };
export async function copyLineParts(tx: Tx, planId: string, from: string, to: string): Promise<void> { for (const part of parts.values()) await part.copyLine?.(tx, planId, from, to); }

type Row = Record<string, unknown>;
interface Snapshot { schema: 1; settings: Row; holidays: Row[]; roles: Row[]; teams: Row[]; teamRoles: Row[]; lines: Row[]; lineTeams: Row[]; milestones: Row[]; /** Missing in versions saved before cost groups. */ costGroups?: Row[]; /** Missing in versions saved before dependencies. */ dependencies?: Row[]; parts: Record<string, unknown> }

export async function takeSnapshot(tx: Tx, planId: string): Promise<Snapshot> {
  const all = (table: 'plan_holiday' | 'role' | 'delivery_team' | 'delivery_team_role' | 'project_line' | 'line_team' | 'milestone' | 'cost_group' | 'line_dependency') =>
    tx.selectFrom(table).selectAll().where('plan_id', '=', planId).execute() as Promise<Row[]>;
  const settings = await tx.selectFrom('plan').select(['name', 'currency', 'start_date', 'end_date', 'hours_per_day', 'weekend', 'own_calendar', 'country_id', 'sponsor', 'manager', 'department', 'notes']).where('id', '=', planId).executeTakeFirst();
  if (!settings) throw notFound('plan');
  const extra: Record<string, unknown> = {};
  for (const part of parts.values()) extra[part.key] = await part.read(tx, planId);
  return {
    schema: 1, settings, holidays: await all('plan_holiday'), roles: await all('role'), teams: await all('delivery_team'), teamRoles: await all('delivery_team_role'),
    lines: await all('project_line'), lineTeams: await all('line_team'), milestones: await all('milestone'), costGroups: await all('cost_group'), dependencies: await all('line_dependency'), parts: extra,
  };
}

/** Fills an empty plan. `newId` keeps ids for a restore and replaces them for a copy. */
export async function writeSnapshot(tx: Tx, planId: string, s: Snapshot, newId: NewId, setupOnly = false): Promise<void> {
  const own = (rows: Row[], ...ids: string[]) => rows.map((r) => ({ ...r, plan_id: planId, ...Object.fromEntries(ids.filter((k) => r[k]).map((k) => [k, newId(r[k] as string)])) }));
  await insertAll(tx, 'plan_holiday', own(s.holidays));
  await insertAll(tx, 'role', own(s.roles, 'id'));
  // An organisation team may have been deleted since; the delivery team then simply has no link.
  const units = new Set((await getUnits(tx)).map((u) => u.id));
  await insertAll(tx, 'delivery_team', own(s.teams, 'id').map((t: Row) => ({ ...t, organisation_team_id: units.has(t.organisation_team_id as string) ? t.organisation_team_id : null })));
  await insertAll(tx, 'delivery_team_role', own(s.teamRoles, 'team_id', 'role_id'));
  await insertAll(tx, 'cost_group', own(s.costGroups ?? [], 'id', 'parent_id'));
  await insertAll(tx, 'project_line', own(s.lines, 'id', 'cost_group_id'));
  await insertAll(tx, 'line_team', own(s.lineTeams, 'id', 'line_id', 'team_id', 'cost_group_id'));
  await insertAll(tx, 'line_dependency', own(s.dependencies ?? [], 'id', 'line_id', 'after_id'));
  await insertAll(tx, 'milestone', own(s.milestones, 'id', 'line_id'));
  for (const part of parts.values()) if (s.parts[part.key]) await part.write(tx, planId, s.parts[part.key] as never, newId, setupOnly);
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

/** The version's groups, plus any present ones that are still needed, each with the groups it sits in. */
function groupsAfterRestore(wanted: Row[], now: Row[], needed: string[]): Row[] {
  const result = [...wanted];
  const has = (key: 'id' | 'name', value: unknown) => result.some((g) => (key === 'name' ? String(g.name).toLowerCase() === String(value).toLowerCase() : g.id === value));
  for (const id of needed) for (let g = now.find((x) => x.id === id); g && !has('id', g.id); g = now.find((x) => x.id === g!.parent_id)) {
    let name = String(g.name);
    while (has('name', name)) name += ' (kept)';
    result.push({ ...g, name });
  }
  return result;
}

/** Status, Committed and actuals stay as they are now. The current state is saved first, so a restore can be undone. */
export const restoreVersion = (db: Db, actor: Actor, planId: string, versionId: string, confirmed: boolean) => changePlan(db, actor, planId, async (tx) => {
  const version = await tx.selectFrom('plan_version').select(['name', 'snapshot']).where('plan_id', '=', planId).where('id', '=', versionId).executeTakeFirst();
  if (!version) throw notFound('version');
  await insertVersion(tx, actor, planId, `Before restoring ${version.name}`.slice(0, 140));
  const needed = (await Promise.all([...parts.values()].map((p) => p.keepsGroups?.(tx, planId) ?? []))).flat();
  const groupsNow = await tx.selectFrom('cost_group').selectAll().where('plan_id', '=', planId).execute() as Row[];
  // Versions saved before roles had a capability do not say what it was, so each role keeps the one it has now.
  const capabilities = new Map((await tx.selectFrom('role').select(['id', 'capability_id']).where('plan_id', '=', planId).execute()).map((r) => [r.id, r.capability_id]));
  // Parts are cleared even if the version is older than they are, so nothing from the present is left behind.
  for (const part of parts.values()) await part.clear?.(tx, planId);
  for (const table of ['milestone', 'line_dependency', 'line_team', 'project_line', 'delivery_team_role', 'delivery_team', 'role', 'plan_holiday', 'cost_group'] as const) await tx.deleteFrom(table).where('plan_id', '=', planId).execute();
  const snapshot = version.snapshot as Snapshot;
  // Versions saved before plans could follow a calendar in Capacity had their own.
  await tx.updateTable('plan').set({ own_calendar: true, country_id: null, ...snapshot.settings }).where('id', '=', planId).execute();
  await writeSnapshot(tx, planId, { ...snapshot, roles: snapshot.roles.map((r) => ('capability_id' in r ? r : { ...r, capability_id: capabilities.get(r.id as string) ?? null })), costGroups: groupsAfterRestore(snapshot.costGroups ?? [], groupsNow, needed) }, (id) => id);
  return { entries: [{ record: 'version', recordId: versionId, label: version.name, action: 'restore' }], result: undefined };
}, confirmed);
