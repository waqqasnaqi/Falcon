import { sql } from 'kysely';
import type { z } from 'zod';
import { lineFields, lineTeamFields, type LineField, type LineFilter, type bulkChange, type linePlace, type newLine, type newLineTeam } from '@falcon/shared';
import { applyChanges, columnsFor, outOfDate, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { changePlan, insertAll, type PlanRow } from './core.ts';
import { costGroupName, groupChange } from './groups.ts';
import { copyLineParts } from './snapshot.ts';

function insidePlan(plan: PlanRow, line: { startDate: string; endDate: string }): void {
  if (line.startDate > line.endDate) throw invalid('The end date must be on or after the start date', { endDate: 'Before the start date' });
  if (line.startDate < plan.startDate) throw invalid(`The plan starts on ${plan.startDate}`, { startDate: 'Before the plan starts' });
  if (line.endDate > plan.endDate) throw invalid(`The plan ends on ${plan.endDate}`, { endDate: 'After the plan ends' });
}
async function findLine(tx: Tx, planId: string, lineId: string) {
  const row = await tx.selectFrom('project_line').selectAll().where('plan_id', '=', planId).where('id', '=', lineId).executeTakeFirst();
  if (!row) throw notFound('line');
  return row;
}

export const getLineName = async (tx: Tx, planId: string, lineId: string) => (await findLine(tx, planId, lineId)).name;

/** Where a line that joins a workstream goes: last if its lines were put in order by hand, and otherwise by date like the rest. */
const lastPlace = async (tx: Tx, planId: string, workstream: string) =>
  (await tx.selectFrom('project_line').select(sql<number>`coalesce(nullif(max(position), 0) + 1, 0)`.as('n')).where('plan_id', '=', planId).where('workstream', '=', workstream).executeTakeFirstOrThrow()).n;

export const createLine = (db: Db, actor: Actor, planId: string, input: z.output<typeof newLine>) => changePlan(db, actor, planId, async (tx, plan) => {
  insidePlan(plan, input);
  const costGroup = await costGroupName(tx, planId, input.costGroupId);
  const { id } = await tx.insertInto('project_line').values({ plan_id: planId, name: input.name, workstream: input.workstream, start_date: input.startDate, end_date: input.endDate, status: input.status, description: input.description, cost_group_id: input.costGroupId, position: await lastPlace(tx, planId, input.workstream) }).returning('id').executeTakeFirstOrThrow();
  const { costGroupId: _, ...changes } = input;
  return { entries: [{ record: 'project line', recordId: id, label: input.name, action: 'create', changes: { ...changes, ...(costGroup && { costGroup }) } }], result: id };
});

const COLUMN: Record<LineField, string> = { name: 'name', workstream: 'workstream', startDate: 'start_date', endDate: 'end_date', status: 'status', description: 'description', costGroupId: 'cost_group_id' };
export const updateLine = (db: Db, actor: Actor, planId: string, lineId: string, changes: Changes<LineField>) => changePlan(db, actor, planId, async (tx, plan) => {
  const row = await findLine(tx, planId, lineId);
  const saved = Object.fromEntries(Object.entries(COLUMN).map(([f, c]) => [f, row[c as keyof typeof row]]));
  const { next, changed, log } = applyChanges(lineFields, saved, changes);
  insidePlan(plan, next);
  if (!changed.length) return { entries: [], result: undefined };
  const { costGroupId: moved, ...rest } = log;
  const group = moved ? await groupChange(tx, planId, row.cost_group_id, next.costGroupId) : {};
  const joins = changed.includes('workstream') && { position: await lastPlace(tx, planId, next.workstream) };
  await tx.updateTable('project_line').set({ ...columnsFor(COLUMN, changed, next), ...joins }).where('id', '=', lineId).execute();
  return { entries: [{ record: 'project line', recordId: lineId, label: next.name, action: 'change', changes: { ...rest, ...group } }], result: undefined };
});

/** Changes every chosen line or none of them. Teams and other costs with their own cost group keep it. */
export const changeLines = (db: Db, actor: Actor, planId: string, { lines, startDate, endDate, costGroupId, workstream, status, archived }: z.output<typeof bulkChange>) => changePlan(db, actor, planId, async (tx, plan) => {
  const shown = new Map(lines.map((l) => [l.id, l])), unique = [...shown.keys()];
  const rows = await tx.selectFrom('project_line').selectAll().where('plan_id', '=', planId).where('id', 'in', unique).execute();
  if (rows.length !== unique.length) throw notFound('line');
  const newer = rows.filter((r) => {
    const was = shown.get(r.id)!, differs = (to: unknown, saved: unknown, from: unknown) => to !== undefined && saved !== from && saved !== to;
    return differs(startDate, r.start_date, was.startDate) || differs(endDate, r.end_date, was.endDate) || differs(costGroupId, r.cost_group_id, was.costGroupId) || differs(workstream, r.workstream, was.workstream) || differs(status, r.status, was.status);
  });
  if (newer.length) throw outOfDate(newer.map((r) => r.name));
  const entries = [];
  for (const row of rows) {
    const next = { startDate: startDate ?? row.start_date, endDate: endDate ?? row.end_date, costGroupId: costGroupId === undefined ? row.cost_group_id : costGroupId, workstream: workstream ?? row.workstream, status: status ?? row.status };
    try { insidePlan(plan, next); } catch (e) { throw invalid(`${row.name}: ${(e as Error).message}. No lines were changed.`); }
    const log = { ...(next.startDate !== row.start_date && { startDate: { from: row.start_date, to: next.startDate } }), ...(next.endDate !== row.end_date && { endDate: { from: row.end_date, to: next.endDate } }), ...(next.costGroupId !== row.cost_group_id && await groupChange(tx, planId, row.cost_group_id, next.costGroupId)) };
    for (const k of ['workstream', 'status'] as const) if (next[k] !== row[k]) Object.assign(log, { [k]: { from: row[k], to: next[k] } });
    const filed = archived !== undefined && archived !== row.archived;
    if (!filed && !Object.keys(log).length) continue;
    await tx.updateTable('project_line').set({ start_date: next.startDate, end_date: next.endDate, cost_group_id: next.costGroupId, workstream: next.workstream, status: next.status, archived: archived ?? row.archived, ...(next.workstream !== row.workstream && { position: await lastPlace(tx, planId, next.workstream) }) }).where('id', '=', row.id).execute();
    entries.push({ record: 'project line', recordId: row.id, label: row.name, action: filed ? (archived ? 'archive' : 'restore') : 'change', changes: log });
  }
  return { entries, result: entries.length };
});

const inOrder = (tx: Tx | Db, planId: string) => tx.selectFrom('project_line').where('plan_id', '=', planId).orderBy('position').orderBy('start_date').orderBy('name', (o) => o.collate('nocase').asc());
/** Moves a line up or down, or to another workstream. Every line there gets a number, also those a filter hides. */
export const placeLine = (db: Db, actor: Actor, planId: string, lineId: string, { from, workstream, before }: z.output<typeof linePlace>) => changePlan(db, actor, planId, async (tx) => {
  const row = await findLine(tx, planId, lineId);
  if (row.workstream !== from) throw outOfDate([row.name]);
  const now = (await inOrder(tx, planId).select('id').where('workstream', '=', workstream).execute()).map((l) => l.id), others = now.filter((id) => id !== lineId);
  const at = before === null ? others.length : others.indexOf(before);
  if (at < 0) throw outOfDate(['The order']);
  const was = now.indexOf(lineId);
  if (was === at) return { entries: [], result: undefined };
  for (const [i, id] of others.toSpliced(at, 0, lineId).entries()) await tx.updateTable('project_line').set({ position: i + 1, ...(id === lineId && { workstream }) }).where('id', '=', id).execute();
  const changes = workstream === from ? { order: { from: was + 1, to: at + 1 } } : { workstream: { from, to: workstream } };
  return { entries: [{ record: 'project line', recordId: lineId, label: row.name, action: 'change', changes }], result: undefined };
});

export const setArchived = (db: Db, actor: Actor, planId: string, lineId: string, archived: boolean) => changePlan(db, actor, planId, async (tx) => {
  const row = await findLine(tx, planId, lineId);
  if (row.archived === archived) return { entries: [], result: undefined };
  await tx.updateTable('project_line').set({ archived }).where('id', '=', lineId).execute();
  return { entries: [{ record: 'project line', recordId: lineId, label: row.name, action: archived ? 'archive' : 'restore' }], result: undefined };
});

export const duplicateLine = (db: Db, actor: Actor, planId: string, lineId: string) => changePlan(db, actor, planId, async (tx) => {
  const { id: _, created_at: __, ...row } = await findLine(tx, planId, lineId);
  const name = `${row.name} (copy)`.slice(0, 200);
  const { id } = await tx.insertInto('project_line').values({ ...row, name, archived: false }).returning('id').executeTakeFirstOrThrow();
  const teams = await tx.selectFrom('line_team').select(['plan_id', 'team_id', 'allocation', 'cost_excluded', 'cost_group_id']).where('line_id', '=', lineId).execute();
  await insertAll(tx, 'line_team', teams.map((team) => ({ ...team, line_id: id })));
  // The copy waits for the same work. Nothing waits for the copy until someone says so.
  const after = await tx.selectFrom('line_dependency').select(['plan_id', 'after_id', 'gap_days']).where('line_id', '=', lineId).execute();
  await insertAll(tx, 'line_dependency', after.map((d) => ({ ...d, line_id: id })));
  await copyLineParts(tx, planId, lineId, id);
  return { entries: [{ record: 'project line', recordId: id, label: name, action: 'duplicate', changes: { copiedFrom: row.name } }], result: id };
});

export const deleteLine = (db: Db, actor: Actor, planId: string, lineId: string) => changePlan(db, actor, planId, async (tx) => {
  const row = await findLine(tx, planId, lineId);
  await tx.updateTable('milestone').set({ line_id: null }).where('plan_id', '=', planId).where('line_id', '=', lineId).execute();
  await tx.deleteFrom('project_line').where('id', '=', lineId).execute();
  return { entries: [{ record: 'project line', recordId: lineId, label: row.name, action: 'delete' }], result: undefined };
});

// Team assignments
async function describe(tx: Tx, planId: string, id: string) {
  const row = await tx.selectFrom('line_team as lt').innerJoin('delivery_team as t', 't.id', 'lt.team_id').innerJoin('project_line as l', 'l.id', 'lt.line_id')
    .select(['lt.allocation', 'lt.cost_excluded', 'lt.cost_group_id', 't.name as team', 'l.name as line']).where('lt.plan_id', '=', planId).where('lt.id', '=', id).executeTakeFirst();
  if (!row) throw notFound('assignment');
  return { ...row, label: `${row.team} on ${row.line}` };
}
export const assignTeam = (db: Db, actor: Actor, planId: string, lineId: string, input: z.output<typeof newLineTeam>) => changePlan(db, actor, planId, async (tx) => {
  const { id } = await tx.insertInto('line_team').values({ plan_id: planId, line_id: lineId, team_id: input.teamId, allocation: input.allocation }).returning('id').executeTakeFirstOrThrow();
  return { entries: [{ record: 'team assignment', recordId: id, label: (await describe(tx, planId, id)).label, action: 'create', changes: { allocation: input.allocation } }], result: id };
});
export const updateAssignment = (db: Db, actor: Actor, planId: string, id: string, changes: Changes<string>) => changePlan(db, actor, planId, async (tx) => {
  const row = await describe(tx, planId, id);
  // 50, "50" and "50.0" are the same allocation.
  const plain = (v: unknown) => (v === '' || v === null || Number.isNaN(Number(v)) ? v : Number(v)), c = changes.allocation;
  const { next, changed, log } = applyChanges(lineTeamFields, { allocation: Number(row.allocation), costExcluded: row.cost_excluded, costGroupId: row.cost_group_id }, c ? { ...changes, allocation: { from: plain(c.from), to: plain(c.to) } } : changes);
  if (!changed.length) return { entries: [], result: undefined };
  const { costGroupId: moved, ...rest } = log;
  const group = moved ? await groupChange(tx, planId, row.cost_group_id, next.costGroupId) : {};
  await tx.updateTable('line_team').set({ allocation: next.allocation, cost_excluded: next.costExcluded, cost_group_id: next.costGroupId }).where('id', '=', id).execute();
  return { entries: [{ record: 'team assignment', recordId: id, label: row.label, action: 'change', changes: { ...rest, ...group } }], result: undefined };
});
export const unassignTeam = (db: Db, actor: Actor, planId: string, id: string) => changePlan(db, actor, planId, async (tx) => {
  const { label } = await describe(tx, planId, id);
  await tx.deleteFrom('line_team').where('id', '=', id).execute();
  return { entries: [{ record: 'team assignment', recordId: id, label, action: 'delete' }], result: undefined };
});

/** Lines overlapping the dates and matching the filter, each with its team assignments. Archived lines only when asked for. */
export async function getLines(db: Db | Tx, planId: string, filter: LineFilter = {}) {
  let query = db.selectFrom('project_line').select(['id', 'name', 'workstream', 'start_date as startDate', 'end_date as endDate', 'status', 'description', 'archived', 'cost_group_id as costGroupId']).where('plan_id', '=', planId).where('archived', '=', filter.archived === 'yes');
  if (filter.workstream) query = query.where('workstream', 'in', filter.workstream);
  if (filter.status) query = query.where('status', 'in', filter.status);
  if (filter.team) query = query.where('id', 'in', (eb) => eb.selectFrom('line_team').select('line_id').where('team_id', 'in', filter.team!));
  if (filter.from) query = query.where('end_date', '>=', filter.from);
  if (filter.to) query = query.where('start_date', '<=', filter.to);
  if (filter.q) query = query.where(sql<boolean>`instr(fold(name || ' ' || workstream || ' ' || description), fold(${filter.q})) > 0`);
  const [lines, teams] = await Promise.all([
    query.orderBy('workstream', (o) => o.collate('nocase').asc()).orderBy('position').orderBy('start_date').orderBy('name', (o) => o.collate('nocase').asc()).execute(),
    db.selectFrom('line_team as lt').innerJoin('delivery_team as t', 't.id', 'lt.team_id').select(['lt.id', 'line_id', 'team_id as teamId', 't.name as teamName', 'allocation', 'cost_excluded as costExcluded', 'lt.cost_group_id as costGroupId']).where('lt.plan_id', '=', planId).orderBy('t.name', (o) => o.collate('nocase').asc()).execute(),
  ]);
  const byLine = Map.groupBy(teams, (t) => t.line_id);
  return lines.map((l) => ({ ...l, teams: (byLine.get(l.id) ?? []).map(({ line_id: _, ...t }) => t) }));
}
export const getWorkstreams = async (db: Db | Tx, planId: string) =>
  (await db.selectFrom('project_line').select('workstream').distinct().where('plan_id', '=', planId).orderBy('workstream', (o) => o.collate('nocase').asc()).execute()).map((r) => r.workstream);
export const countArchived = async (db: Db | Tx, planId: string) =>
  (await db.selectFrom('project_line').select(sql<number>`count(*)`.as('n')).where('plan_id', '=', planId).where('archived', '=', true).executeTakeFirstOrThrow()).n;
