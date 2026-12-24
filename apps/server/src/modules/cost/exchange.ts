import type { z } from 'zod';
import type { exchangeRate } from '@falcon/shared';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { changePlan } from '../plan/index.ts';

export async function mustBeKnown(tx: Tx, planId: string, currency: string): Promise<void> {
  const known = await tx.selectFrom('fx_rate').select('currency').where('plan_id', '=', planId).where('currency', '=', currency).executeTakeFirst();
  if (!known) throw invalid(`Add an exchange rate for ${currency} first`, { currency: 'No exchange rate' });
}

export const getExchange = (db: Db, planId: string) => db.selectFrom('fx_rate').select(['currency', 'value']).where('plan_id', '=', planId).orderBy('currency').execute();
export const setExchange = (db: Db, actor: Actor, planId: string, input: z.output<typeof exchangeRate>) => changePlan(db, actor, planId, async (tx) => {
  const old = await tx.selectFrom('fx_rate').select('value').where('plan_id', '=', planId).where('currency', '=', input.currency).executeTakeFirst();
  await tx.insertInto('fx_rate').values({ plan_id: planId, ...input }).onConflict((c) => c.columns(['plan_id', 'currency']).doUpdateSet({ value: input.value })).execute();
  return { entries: [{ record: 'exchange rate', recordId: null, label: input.currency, action: old ? 'change' : 'create', changes: { value: { from: old?.value ?? null, to: input.value } } }], result: undefined };
});
export const deleteExchange = (db: Db, actor: Actor, planId: string, currency: string) => changePlan(db, actor, planId, async (tx, plan) => {
  if (plan.currency === currency) throw invalid(`${currency} is the plan's own currency`);
  for (const [table, what] of [['rate', 'rates'], ['cost_item', 'other costs'], ['actual', 'actuals']] as const) {
    if (await tx.selectFrom(table).select('id').where('plan_id', '=', planId).where('currency', '=', currency).executeTakeFirst()) throw invalid(`Some ${what} are in ${currency}. Change them first.`);
  }
  if (await tx.selectFrom('budget').select('plan_id').where('plan_id', '=', planId).where('currency', '=', currency).executeTakeFirst()) throw invalid(`The budget is in ${currency}. Change it first.`);
  const row = await tx.deleteFrom('fx_rate').where('plan_id', '=', planId).where('currency', '=', currency).returning('value').executeTakeFirst();
  if (!row) throw notFound('exchange rate');
  return { entries: [{ record: 'exchange rate', recordId: null, label: currency, action: 'delete' }], result: undefined };
});
