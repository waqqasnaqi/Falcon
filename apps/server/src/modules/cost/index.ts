import type { z } from 'zod';
import { CostModelError, calculateCosts, type CostModel, type CostTotals, type RateUnit } from '@falcon/engine';
import type { Costs, LineFilter, RateView, newRate, newRole } from '@falcon/shared';
import type { Db, Tx } from '../../db.ts';
import { invalid } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { beforePlanSave, changePlan, getCatalogue, getLines, getPlanCalendar, insertRole } from '../plan/index.ts';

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
export const registerCostChecks = () => beforePlanSave(mustBeCostable);

export async function prepareCosts(tx: Tx, planId: string, currency: string): Promise<void> {
  await tx.insertInto('fx_rate').values({ plan_id: planId, currency, value: 1 }).execute();
}

async function insertRate(tx: Tx, planId: string, roleId: string, input: z.output<typeof newRate>) {
  const known = await tx.selectFrom('fx_rate').select('currency').where('plan_id', '=', planId).where('currency', '=', input.currency).executeTakeFirst();
  if (!known) throw invalid(`Add an exchange rate for ${input.currency} first`, { currency: 'No exchange rate' });
  const { id } = await tx.insertInto('rate').values({ plan_id: planId, role_id: roleId, start_date: input.startDate, amount: input.amount, currency: input.currency, unit: input.unit }).returning('id').executeTakeFirstOrThrow();
  return { record: 'rate', recordId: id, action: 'create', changes: { roleId, ...input } };
}
export const createRate = (db: Db, actor: Actor, planId: string, roleId: string, input: z.output<typeof newRate>) => changePlan(db, actor, planId, async (tx) => {
  const entry = await insertRate(tx, planId, roleId, input);
  return { entries: [entry], result: entry.recordId };
});
/** A role and its first rate are saved together or not at all. */
export const createRole = (db: Db, actor: Actor, planId: string, { rate, ...role }: z.output<typeof newRole>) => changePlan(db, actor, planId, async (tx) => {
  const entry = await insertRole(tx, planId, role);
  return { entries: [entry, ...(rate ? [await insertRate(tx, planId, entry.recordId, rate)] : [])], result: entry.recordId };
});

export async function getRates(db: Db, planId: string): Promise<Map<string, RateView[]>> {
  const rows = await db.selectFrom('rate').select(['id', 'role_id', 'start_date as startDate', 'amount', 'currency', 'unit']).where('plan_id', '=', planId).orderBy('start_date').execute();
  return new Map([...Map.groupBy(rows, (r) => r.role_id)].map(([k, v]) => [k, v.map(({ role_id: _, ...r }) => r)]));
}
