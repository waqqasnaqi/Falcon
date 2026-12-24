import { sql } from 'kysely';
import type { z } from 'zod';
import { CostModelError, calculateCosts, fromPlace, withInside, type CostModel, type CostTotals, type OnlyGroups, type RateUnit } from '@falcon/engine';
import { newRate, type Costs, type LineFilter, type RateView, type newRole } from '@falcon/shared';
import type { Db, Tx } from '../../db.ts';
import { applyChanges, type Changes } from '../../changes.ts';
import { invalid, notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { beforePlanSave, changePlan, getCatalogue, getCostGroups, getLines, getPlanCalendar, getRoleName, insertRole, registerPlanPart } from '../plan/index.ts';
import { checkBudget, getActuals, getBudget } from './budget.ts';
import { mustBeKnown } from './exchange.ts';
import { getCostItems } from './items.ts';

export * from './exchange.ts';
export * from './items.ts';
export { getActuals, getBudget, getBudgets, recordActuals, setBudget } from './budget.ts';

export async function loadCostModel(db: Db | Tx, planId: string, filter?: LineFilter): Promise<CostModel> {
  const [calendar, catalogue, lines, items, rates, fx, setting] = await Promise.all([
    getPlanCalendar(db, planId), getCatalogue(db, planId), getLines(db, planId, filter), getCostItems(db, planId),
    db.selectFrom('rate').selectAll().where('plan_id', '=', planId).execute(),
    db.selectFrom('fx_rate').select(['currency', 'value']).where('plan_id', '=', planId).execute(),
    db.selectFrom('workspace_setting').select('fiscal_start_month').executeTakeFirstOrThrow(),
  ]);
  return {
    ...calendar, fiscalStartMonth: setting.fiscal_start_month, lines: lines.map((l) => ({ ...l, items: items.get(l.id) ?? [] })), teams: catalogue.teams,
    fx: Object.fromEntries(fx.map((f) => [f.currency, f.value])),
    rates: rates.map((r) => ({ roleId: r.role_id, startDate: r.start_date, amount: r.amount, currency: r.currency, unit: r.unit as RateUnit })),
  };
}

/** The groups a filter stands for: each one with everything inside it, and `none` for costs in no group. */
export async function groupsFor(db: Db | Tx, planId: string, chosen: string[] | undefined): Promise<OnlyGroups | undefined> {
  if (!chosen) return undefined;
  const groups = await getCostGroups(db, planId);
  return new Set(chosen.flatMap((id) => (id === 'none' ? [null] : [...withInside(groups, id)])));
}

export const toCosts = (t: CostTotals): Costs => ({ total: t.total.toFixed(2), months: Object.fromEntries([...t.months].map(([m, v]) => [m, v.toFixed(2)])) });

/** Refuses any plan change that would leave the plan impossible to cost. */
async function mustBeCostable(tx: Tx, planId: string): Promise<void> {
  try {
    const [model, groups] = [await loadCostModel(tx, planId), new Set((await getCostGroups(tx, planId)).map((g) => g.id))];
    const used = model.lines.flatMap((l) => [l.costGroupId, ...l.teams.map((t) => t.costGroupId), ...(l.items ?? []).map((i) => i.costGroupId)]);
    if (used.some((id) => id && !groups.has(id))) throw invalid('A line uses a cost group from another plan');
    calculateCosts(model);
    await checkBudget(tx, planId);
  } catch (error) {
    if (!(error instanceof CostModelError)) throw error;
    if (error.code === 'missing-fx') throw invalid(`Add an exchange rate for ${error.subject} first`);
    const role = (await getCatalogue(tx, planId)).roles.find((r) => r.id === error.subject);
    throw invalid(`${role?.name ?? 'A role'} in this team has no rate yet. Add one before assigning the team.`);
  }
}
type Row = Record<string, unknown>;
export function registerCosts(): void {
  beforePlanSave(mustBeCostable);
  registerPlanPart({
    key: 'cost',
    read: async (tx, planId) => ({
      exchange: await tx.selectFrom('fx_rate').select(['currency', 'value']).where('plan_id', '=', planId).execute(),
      rates: await tx.selectFrom('rate').selectAll().where('plan_id', '=', planId).execute(),
      items: await tx.selectFrom('cost_item').selectAll().where('plan_id', '=', planId).execute(),
      budget: await tx.selectFrom('budget').selectAll().where('plan_id', '=', planId).execute(),
    }),
    // Actuals are what really happened, so they are never part of a version or a copy, and a restore keeps their groups.
    keepsGroups: async (tx, planId) => (await getActuals(tx, planId)).map((a) => fromPlace(a.place).groupId).filter((id) => id !== null),
    copyLine: async (tx, planId, from, to) => {
      const items = await tx.selectFrom('cost_item').selectAll().where('plan_id', '=', planId).where('line_id', '=', from).execute();
      if (items.length) await tx.insertInto('cost_item').values(items.map(({ id: _, ...i }) => ({ ...i, line_id: to }))).execute();
    },
    write: async (tx, planId, data: { exchange: Row[]; rates: Row[]; items?: Row[]; budget?: Row[] }, newId, setupOnly) => {
      // What stays behind (actuals, and a budget the version knows nothing about) still needs its exchange rate.
      const staying = new Set([...(await getActuals(tx, planId)), ...(data.budget ? [] : [await getBudget(tx, planId)])].map((v) => v?.currency));
      const kept = (await tx.selectFrom('fx_rate').select(['currency', 'value']).where('plan_id', '=', planId).execute()).filter((r) => staying.has(r.currency) && !data.exchange.some((e) => e.currency === r.currency));
      await tx.deleteFrom('fx_rate').where('plan_id', '=', planId).execute();
      if (kept.length) await tx.insertInto('fx_rate').values(kept.map((r) => ({ ...r, plan_id: planId }))).execute();
      if (data.exchange.length) await tx.insertInto('fx_rate').values(data.exchange.map((e) => ({ ...e, plan_id: planId })) as never).execute();
      if (data.rates.length) await tx.insertInto('rate').values(data.rates.map((r) => ({ ...r, plan_id: planId, id: newId(r.id as string), role_id: newId(r.role_id as string) })) as never).execute();
      if (setupOnly) return;
      if (data.items?.length) await tx.insertInto('cost_item').values(data.items.map((i) => ({ ...i, plan_id: planId, id: newId(i.id as string), line_id: newId(i.line_id as string), cost_group_id: i.cost_group_id ? newId(i.cost_group_id as string) : null })) as never).execute();
      // A version saved before Falcon kept budgets says nothing about one, so the present budget stays.
      if (data.budget) await tx.deleteFrom('budget').where('plan_id', '=', planId).execute();
      if (data.budget?.length) await tx.insertInto('budget').values(data.budget.map((b) => ({ ...b, plan_id: planId })) as never).execute();
    },
  });
}

export async function prepareCosts(tx: Tx, planId: string, currency: string): Promise<void> {
  const known = await tx.selectFrom('fx_rate').select('currency').where('plan_id', '=', planId).execute();
  if (known.some((k) => k.currency === currency)) return;
  // Copied setup brings its own exchange rates; guessing a new one at 1 would silently misprice everything.
  if (known.length) throw invalid(`The plan you are copying has no exchange rate for ${currency}. Add one there first, or start without copying.`, { currency: 'No exchange rate' });
  await tx.insertInto('fx_rate').values({ plan_id: planId, currency, value: 1 }).execute();
}

async function insertRate(tx: Tx, planId: string, roleId: string, input: z.output<typeof newRate>) {
  await mustBeKnown(tx, planId, input.currency);
  const { id } = await tx.insertInto('rate').values({ plan_id: planId, role_id: roleId, start_date: input.startDate, amount: input.amount, currency: input.currency, unit: input.unit }).returning('id').executeTakeFirstOrThrow();
  return { record: 'rate', recordId: id, label: await getRoleName(tx, planId, roleId), action: 'create', changes: input };
}
export const createRate = (db: Db, actor: Actor, planId: string, roleId: string, input: z.output<typeof newRate>) => changePlan(db, actor, planId, async (tx) => {
  const entry = await insertRate(tx, planId, roleId, input);
  return { entries: [entry], result: entry.recordId! };
});
/** A role and its first rate are saved together or not at all. */
export const createRole = (db: Db, actor: Actor, planId: string, { rate, ...role }: z.output<typeof newRole>) => changePlan(db, actor, planId, async (tx) => {
  const entry = await insertRole(tx, planId, role);
  return { entries: [entry, ...(rate ? [await insertRate(tx, planId, entry.recordId!, rate)] : [])], result: entry.recordId! };
});

/** Plans with a yearly rate, which cost something else when the financial year moves. */
export const countYearlyPlans = async (db: Db | Tx) => (await db.selectFrom('rate').select(sql<number>`count(distinct plan_id)`.as('n')).where('unit', '=', 'year').executeTakeFirstOrThrow()).n;
export async function getRates(db: Db, planId: string): Promise<Map<string, RateView[]>> {
  const rows = await db.selectFrom('rate').select(['id', 'role_id', 'start_date as startDate', 'amount', 'currency', 'unit']).where('plan_id', '=', planId).orderBy('start_date').execute();
  return new Map([...Map.groupBy(rows, (r) => r.role_id)].map(([k, v]) => [k, v.map(({ role_id: _, ...r }) => r)]));
}

async function findRate(tx: Tx, planId: string, id: string) {
  const row = await tx.selectFrom('rate').selectAll().where('plan_id', '=', planId).where('id', '=', id).executeTakeFirst();
  if (!row) throw notFound('rate');
  return { row, label: await getRoleName(tx, planId, row.role_id) };
}
export const updateRate = (db: Db, actor: Actor, planId: string, id: string, changes: Changes<string>) => changePlan(db, actor, planId, async (tx) => {
  const { row, label } = await findRate(tx, planId, id);
  const { next, changed, log } = applyChanges(newRate, { startDate: row.start_date, amount: row.amount, currency: row.currency, unit: row.unit }, changes);
  if (!changed.length) return { entries: [], result: undefined };
  await mustBeKnown(tx, planId, next.currency);
  await tx.updateTable('rate').set({ start_date: next.startDate, amount: next.amount, currency: next.currency, unit: next.unit }).where('id', '=', id).execute();
  return { entries: [{ record: 'rate', recordId: id, label, action: 'change', changes: log }], result: undefined };
});
export const deleteRate = (db: Db, actor: Actor, planId: string, id: string) => changePlan(db, actor, planId, async (tx) => {
  const { row, label } = await findRate(tx, planId, id);
  await tx.deleteFrom('rate').where('id', '=', id).execute();
  return { entries: [{ record: 'rate', recordId: id, label, action: 'delete', changes: { amount: row.amount, currency: row.currency, unit: row.unit, startDate: row.start_date } }], result: undefined };
});
