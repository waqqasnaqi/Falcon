import type { z } from 'zod';
import { CostModelError, calculateCosts, type CostModel, type CostTotals, type RateUnit } from '@falcon/engine';
import { newRate, type Costs, type LineFilter, type RateView, type exchangeRate, type newRole } from '@falcon/shared';
import type { Db, Tx } from '../../db.ts';
import { applyChanges, type Changes } from '../../changes.ts';
import { invalid, notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { beforePlanSave, changePlan, getCatalogue, getLines, getPlanCalendar, getRoleName, insertRole, registerPlanPart } from '../plan/index.ts';

export async function loadCostModel(db: Db | Tx, planId: string, filter?: LineFilter): Promise<CostModel> {
  const [calendar, catalogue, lines, rates, fx, setting] = await Promise.all([
    getPlanCalendar(db, planId), getCatalogue(db, planId), getLines(db, planId, filter),
    db.selectFrom('rate').selectAll().where('plan_id', '=', planId).execute(),
    db.selectFrom('fx_rate').select(['currency', 'value']).where('plan_id', '=', planId).execute(),
    db.selectFrom('workspace_setting').select('fiscal_start_month').executeTakeFirstOrThrow(),
  ]);
  return {
    ...calendar, fiscalStartMonth: setting.fiscal_start_month, lines, teams: catalogue.teams,
    fx: Object.fromEntries(fx.map((f) => [f.currency, f.value])),
    rates: rates.map((r) => ({ roleId: r.role_id, startDate: r.start_date, amount: r.amount, currency: r.currency, unit: r.unit as RateUnit })),
  };
}

export const toCosts = (t: CostTotals): Costs => ({ total: t.total.toFixed(2), months: Object.fromEntries([...t.months].map(([m, v]) => [m, v.toFixed(2)])) });

/** Refuses any plan change that would leave the plan impossible to cost. */
async function mustBeCostable(tx: Tx, planId: string): Promise<void> {
  try {
    calculateCosts(await loadCostModel(tx, planId));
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
    }),
    write: async (tx, planId, data: { exchange: Row[]; rates: Row[] }, newId) => {
      await tx.deleteFrom('fx_rate').where('plan_id', '=', planId).execute();
      if (data.exchange.length) await tx.insertInto('fx_rate').values(data.exchange.map((e) => ({ ...e, plan_id: planId })) as never).execute();
      if (data.rates.length) await tx.insertInto('rate').values(data.rates.map((r) => ({ ...r, plan_id: planId, id: newId(r.id as string), role_id: newId(r.role_id as string) })) as never).execute();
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

async function mustBeKnown(tx: Tx, planId: string, currency: string): Promise<void> {
  const known = await tx.selectFrom('fx_rate').select('currency').where('plan_id', '=', planId).where('currency', '=', currency).executeTakeFirst();
  if (!known) throw invalid(`Add an exchange rate for ${currency} first`, { currency: 'No exchange rate' });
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

export const getExchange = (db: Db, planId: string) => db.selectFrom('fx_rate').select(['currency', 'value']).where('plan_id', '=', planId).orderBy('currency').execute();
export const setExchange = (db: Db, actor: Actor, planId: string, input: z.output<typeof exchangeRate>) => changePlan(db, actor, planId, async (tx) => {
  const old = await tx.selectFrom('fx_rate').select('value').where('plan_id', '=', planId).where('currency', '=', input.currency).executeTakeFirst();
  await tx.insertInto('fx_rate').values({ plan_id: planId, ...input }).onConflict((c) => c.columns(['plan_id', 'currency']).doUpdateSet({ value: input.value })).execute();
  return { entries: [{ record: 'exchange rate', recordId: null, label: input.currency, action: old ? 'change' : 'create', changes: { value: { from: old?.value ?? null, to: input.value } } }], result: undefined };
});
export const deleteExchange = (db: Db, actor: Actor, planId: string, currency: string) => changePlan(db, actor, planId, async (tx, plan) => {
  if (plan.currency === currency) throw invalid(`${currency} is the plan's own currency`);
  const used = await tx.selectFrom('rate').select('id').where('plan_id', '=', planId).where('currency', '=', currency).executeTakeFirst();
  if (used) throw invalid(`Some rates are in ${currency}. Change them first.`);
  const row = await tx.deleteFrom('fx_rate').where('plan_id', '=', planId).where('currency', '=', currency).returning('value').executeTakeFirst();
  if (!row) throw notFound('exchange rate');
  return { entries: [{ record: 'exchange rate', recordId: null, label: currency, action: 'delete' }], result: undefined };
});
