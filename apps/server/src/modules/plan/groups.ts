import type { z } from 'zod';
import { costGroupFields, type CostGroupField, type CostGroupView } from '@falcon/shared';
import { findCycle } from '@falcon/engine';
import { applyChanges, columnsFor, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { changePlan } from './core.ts';

const RECORD = 'cost group';
export const getCostGroups = (db: Db | Tx, planId: string): Promise<CostGroupView[]> =>
  db.selectFrom('cost_group').select(['id', 'name', 'parent_id as parentId']).where('plan_id', '=', planId).orderBy('name', (o) => o.collate('nocase').asc()).execute();

/** The group's name for the history, or null for none. Refuses a group from another plan. */
export async function costGroupName(tx: Tx, planId: string, id: string | null): Promise<string | null> {
  if (!id) return null;
  const row = await tx.selectFrom('cost_group').select('name').where('plan_id', '=', planId).where('id', '=', id).executeTakeFirst();
  if (!row) throw invalid('That cost group no longer exists', { costGroupId: 'No longer exists' });
  return row.name;
}
/** Shows a change of group by name, because ids mean nothing in the history. */
export async function groupChange(tx: Tx, planId: string, from: string | null, to: string | null) {
  return { costGroup: { from: await costGroupName(tx, planId, from), to: await costGroupName(tx, planId, to) } };
}

export const createCostGroup = (db: Db, actor: Actor, planId: string, input: z.output<typeof costGroupFields>) => changePlan(db, actor, planId, async (tx) => {
  const parent = await costGroupName(tx, planId, input.parentId);
  const { id } = await tx.insertInto('cost_group').values({ plan_id: planId, name: input.name, parent_id: input.parentId }).returning('id').executeTakeFirstOrThrow();
  return { entries: [{ record: RECORD, recordId: id, label: input.name, action: 'create', changes: parent ? { inside: parent } : {} }], result: id };
});

export const updateCostGroup = (db: Db, actor: Actor, planId: string, id: string, changes: Changes<CostGroupField>) => changePlan(db, actor, planId, async (tx) => {
  const row = await tx.selectFrom('cost_group').selectAll().where('plan_id', '=', planId).where('id', '=', id).executeTakeFirst();
  if (!row) throw notFound('cost group');
  const { next, changed, log } = applyChanges(costGroupFields, { name: row.name, parentId: row.parent_id }, changes);
  if (!changed.length) return { entries: [], result: undefined };
  const { parentId: _, ...rest } = log;
  const inside = changed.includes('parentId') ? { inside: { from: await costGroupName(tx, planId, row.parent_id), to: await costGroupName(tx, planId, next.parentId) } } : {};
  await tx.updateTable('cost_group').set(columnsFor({ name: 'name', parentId: 'parent_id' }, changed, next)).where('id', '=', id).execute();
  if (findCycle(await getCostGroups(tx, planId))) throw invalid('A cost group cannot be inside itself', { parentId: 'Inside this group' });
  return { entries: [{ record: RECORD, recordId: id, label: next.name, action: 'change', changes: { ...rest, ...inside } }], result: undefined };
});

/** Costs in the group simply lose it. Cost refuses this when actuals are recorded there. */
export const deleteCostGroup = (db: Db, actor: Actor, planId: string, id: string) => changePlan(db, actor, planId, async (tx) => {
  const groups = await getCostGroups(tx, planId);
  const group = groups.find((g) => g.id === id);
  if (!group) throw notFound('cost group');
  if (groups.some((g) => g.parentId === id)) throw invalid(`${group.name} has other groups inside it. Move or delete those first.`);
  await tx.deleteFrom('cost_group').where('id', '=', id).execute();
  return { entries: [{ record: RECORD, recordId: id, label: group.name, action: 'delete' }], result: undefined };
});
