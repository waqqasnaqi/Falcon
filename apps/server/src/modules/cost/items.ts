import type { z } from 'zod';
import type { CostItem } from '@falcon/engine';
import { costItemFields, type CostItemField } from '@falcon/shared';
import { applyChanges, columnsFor, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { changePlan, costGroupName, getLineName, groupChange } from '../plan/index.ts';
import { mustBeKnown } from './exchange.ts';

const RECORD = 'other cost';
const COLUMN: Record<CostItemField, string> = { name: 'name', amount: 'amount', currency: 'currency', quantity: 'quantity', unit: 'unit', yearlyIncrease: 'yearly_increase', costGroupId: 'cost_group_id' };

export async function getCostItems(db: Db | Tx, planId: string): Promise<Map<string, (CostItem & { name: string; costGroupId: string | null })[]>> {
  const rows = await db.selectFrom('cost_item').select(['id', 'line_id', 'name', 'amount', 'currency', 'quantity', 'unit', 'yearly_increase as yearlyIncrease', 'cost_group_id as costGroupId']).where('plan_id', '=', planId).orderBy('name', (o) => o.collate('nocase').asc()).execute();
  return new Map([...Map.groupBy(rows, (r) => r.line_id)].map(([line, items]) => [line, items.map(({ line_id: _, ...i }) => ({ ...i, unit: i.unit as CostItem['unit'] }))]));
}

export const createCostItem = (db: Db, actor: Actor, planId: string, lineId: string, input: z.output<typeof costItemFields>) => changePlan(db, actor, planId, async (tx) => {
  const line = await getLineName(tx, planId, lineId);
  await mustBeKnown(tx, planId, input.currency);
  const costGroup = await costGroupName(tx, planId, input.costGroupId);
  const { id } = await tx.insertInto('cost_item').values({ plan_id: planId, line_id: lineId, name: input.name, amount: input.amount, currency: input.currency, quantity: input.quantity, unit: input.unit, yearly_increase: input.yearlyIncrease, cost_group_id: input.costGroupId }).returning('id').executeTakeFirstOrThrow();
  const { costGroupId: _, ...changes } = input;
  return { entries: [{ record: RECORD, recordId: id, label: line, action: 'create', changes: { item: input.name, ...changes, ...(costGroup && { costGroup }) } }], result: id };
});

async function findItem(tx: Tx, planId: string, id: string) {
  const row = await tx.selectFrom('cost_item').selectAll().where('plan_id', '=', planId).where('id', '=', id).executeTakeFirst();
  if (!row) throw notFound('cost');
  return { row, line: await getLineName(tx, planId, row.line_id) };
}
export const updateCostItem = (db: Db, actor: Actor, planId: string, id: string, changes: Changes<CostItemField>) => changePlan(db, actor, planId, async (tx) => {
  const { row, line } = await findItem(tx, planId, id);
  const saved = Object.fromEntries(Object.entries(COLUMN).map(([f, c]) => [f, row[c as keyof typeof row]]));
  const { next, changed, log } = applyChanges(costItemFields, saved, changes);
  if (!changed.length) return { entries: [], result: undefined };
  await mustBeKnown(tx, planId, next.currency);
  const { costGroupId: moved, ...rest } = log;
  const group = moved ? await groupChange(tx, planId, row.cost_group_id, next.costGroupId) : {};
  await tx.updateTable('cost_item').set(columnsFor(COLUMN, changed, next)).where('id', '=', id).execute();
  return { entries: [{ record: RECORD, recordId: id, label: line, action: 'change', changes: { item: next.name, ...rest, ...group } }], result: undefined };
});
export const deleteCostItem = (db: Db, actor: Actor, planId: string, id: string) => changePlan(db, actor, planId, async (tx) => {
  const { row, line } = await findItem(tx, planId, id);
  await tx.deleteFrom('cost_item').where('id', '=', id).execute();
  return { entries: [{ record: RECORD, recordId: id, label: line, action: 'delete', changes: { item: row.name, amount: row.amount, currency: row.currency, quantity: row.quantity, unit: row.unit } }], result: undefined };
});
