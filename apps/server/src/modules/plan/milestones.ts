import { sql } from 'kysely';
import type { z } from 'zod';
import { milestoneFields, type MilestoneField, type MilestoneFilter, type MilestonesView, type newMilestone } from '@falcon/shared';
import { applyChanges, columnsFor, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { getPersonNames } from '../people/index.ts';
import { changePlan, getPlan, type PlanRow } from './core.ts';

function insidePlan(plan: PlanRow, targetDate: string): void {
  if (targetDate < plan.startDate || targetDate > plan.endDate) throw invalid(`Choose a date within the plan, ${plan.startDate} to ${plan.endDate}`, { targetDate: 'Outside the plan' });
}
export const createMilestone = (db: Db, actor: Actor, planId: string, input: z.output<typeof newMilestone>) => changePlan(db, actor, planId, async (tx, plan) => {
  insidePlan(plan, input.targetDate);
  const { id } = await tx.insertInto('milestone').values({ plan_id: planId, name: input.name, target_date: input.targetDate, status: input.status, owner_id: input.ownerId, line_id: input.lineId, notes: input.notes }).returning('id').executeTakeFirstOrThrow();
  return { entries: [{ record: 'milestone', recordId: id, label: input.name, action: 'create', changes: { targetDate: input.targetDate } }], result: id };
});

const COLUMN: Record<MilestoneField, string> = { name: 'name', targetDate: 'target_date', status: 'status', ownerId: 'owner_id', lineId: 'line_id', notes: 'notes' };
export const updateMilestone = (db: Db, actor: Actor, planId: string, id: string, changes: Changes<MilestoneField>) => changePlan(db, actor, planId, async (tx, plan) => {
  const row = await tx.selectFrom('milestone').selectAll().where('plan_id', '=', planId).where('id', '=', id).executeTakeFirst();
  if (!row) throw notFound('milestone');
  const saved = Object.fromEntries(Object.entries(COLUMN).map(([f, c]) => [f, row[c as keyof typeof row]]));
  const { next, changed, log } = applyChanges(milestoneFields, saved, changes);
  insidePlan(plan, next.targetDate);
  if (!changed.length) return { entries: [], result: undefined };
  await tx.updateTable('milestone').set(columnsFor(COLUMN, changed, next)).where('id', '=', id).execute();
  // History is read by people, so it names the owner and line instead of storing their ids.
  if (log.ownerId) {
    const names = new Map((await getPersonNames(tx)).map((p) => [p.id, p.name]));
    log.owner = { from: names.get(row.owner_id ?? '') ?? null, to: names.get(next.ownerId ?? '') ?? null };
    delete log.ownerId;
  }
  if (log.lineId) {
    const names = new Map((await tx.selectFrom('project_line').select(['id', 'name']).where('plan_id', '=', planId).execute()).map((l) => [l.id, l.name]));
    log.line = { from: names.get(row.line_id ?? '') ?? null, to: names.get(next.lineId ?? '') ?? null };
    delete log.lineId;
  }
  return { entries: [{ record: 'milestone', recordId: id, label: next.name, action: 'change', changes: log }], result: undefined };
});
export const deleteMilestone = (db: Db, actor: Actor, planId: string, id: string) => changePlan(db, actor, planId, async (tx) => {
  const row = await tx.deleteFrom('milestone').where('plan_id', '=', planId).where('id', '=', id).returning('name').executeTakeFirst();
  if (!row) throw notFound('milestone');
  return { entries: [{ record: 'milestone', recordId: id, label: row.name, action: 'delete' }], result: undefined };
});

export const getLineMilestones = (db: Db | Tx, planId: string) =>
  db.selectFrom('milestone').select(['id', 'name', 'target_date as targetDate', 'status', 'line_id as lineId']).where('plan_id', '=', planId).where('line_id', 'is not', null).orderBy('target_date').execute();

export async function listMilestones(db: Db | Tx, planId: string, filter: MilestoneFilter, today: string): Promise<MilestonesView> {
  let query = db.selectFrom('milestone as m').leftJoin('project_line as l', 'l.id', 'm.line_id')
    .select(['m.id', 'm.name', 'target_date as targetDate', 'm.status', 'owner_id as ownerId', 'line_id as lineId', 'l.name as lineName', 'l.workstream', 'notes']).where('m.plan_id', '=', planId);
  const unfinished = sql<boolean>`(m.status in ('Planned', 'At Risk') and target_date < ${today})`;
  if (filter.q) query = query.where(sql<boolean>`instr(fold(m.name || ' ' || notes || ' ' || coalesce(l.name, '')), fold(${filter.q})) > 0`);
  if (filter.status) query = query.where('m.status', 'in', filter.status);
  if (filter.owner) query = query.where('owner_id', 'in', filter.owner);
  if (filter.workstream) query = query.where('l.workstream', 'in', filter.workstream);
  if (filter.line) query = query.where('line_id', 'in', filter.line);
  if (filter.overdue) query = query.where(unfinished);
  if (filter.from) query = query.where('target_date', '>=', filter.from);
  if (filter.to) query = query.where('target_date', '<=', filter.to);
  const [plan, rows, everyone, lines, owned] = await Promise.all([
    getPlan(db, planId), query.select(unfinished.as('overdue')).orderBy('target_date').orderBy('m.name', (o) => o.collate('nocase').asc()).execute(), getPersonNames(db),
    db.selectFrom('project_line').select(['id', 'name', 'workstream']).where('plan_id', '=', planId).where('archived', '=', false).orderBy('workstream', (o) => o.collate('nocase').asc()).orderBy('name', (o) => o.collate('nocase').asc()).execute(),
    db.selectFrom('milestone').select('owner_id').where('plan_id', '=', planId).execute(),
  ]);
  const names = new Map(everyone.map((p) => [p.id, p.name]));
  const owners = new Set(owned.map((o) => o.owner_id));
  return { plan, total: owned.length, lines, owners: everyone.filter((p) => owners.has(p.id)).map(({ id, name }) => ({ id, name })), milestones: rows.map((m) => ({ ...m, overdue: Boolean(m.overdue), ownerName: names.get(m.ownerId ?? '') ?? null })) };
}

/** What in a plan or a saved version names this person, in words, or nothing. Restoring that version would otherwise fail. */
export async function planNaming(tx: Tx, personId: string): Promise<string | undefined> {
  const owned = await tx.selectFrom('milestone').select('name').where('owner_id', '=', personId).executeTakeFirst();
  if (owned) return `the milestone ${owned.name}`;
  const version = await tx.selectFrom('plan_version').innerJoin('plan', 'plan.id', 'plan_version.plan_id').select(['plan_version.name', 'plan.name as plan']).where(sql<boolean>`instr(plan_version.snapshot, ${personId}) > 0`).executeTakeFirst();
  return version && `a place in the saved version ${version.name} of ${version.plan}`;
}
