import type { z } from 'zod';
import { Decimal, exchanger, findCycle, findOverlap, fromPlace, monthsBetween, placeOf, type Place } from '@falcon/engine';
import type { MoneyValue, actualChanges, budgetChange } from '@falcon/shared';
import type { Db, Tx } from '../../db.ts';
import { AppError, invalid } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { changePlan, costGroupName, getCostGroups, getPlan, type Entry } from '../plan/index.ts';
import { mustBeKnown } from './exchange.ts';

const words = (v: MoneyValue | null | undefined) => (v ? `${v.currency} ${v.amount}` : null);
const same = (a: MoneyValue | null | undefined, b: MoneyValue | null | undefined) => (!a && !b) || (!!a && !!b && a.currency === b.currency && new Decimal(a.amount).eq(b.amount));
const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const conflict = (field: string, yours: unknown, saved: unknown) => new AppError(409, { code: 'conflict', message: 'Someone else changed this while you were editing, so nothing was saved', conflicts: [{ field, yours, saved }] });

export const getBudget = async (db: Db | Tx, planId: string): Promise<MoneyValue | null> =>
  (await db.selectFrom('budget').select(['amount', 'currency']).where('plan_id', '=', planId).executeTakeFirst()) ?? null;

/** Every plan's budget in that plan's own currency, for the list of plans. */
export async function getBudgets(db: Db | Tx, plans: { id: string; currency: string }[]): Promise<Map<string, Decimal>> {
  const budgets = new Map((await db.selectFrom('budget').selectAll().execute()).map((b) => [b.plan_id, b]));
  const rates = Map.groupBy(await db.selectFrom('fx_rate').select(['plan_id', 'currency', 'value']).execute(), (f) => f.plan_id);
  return new Map(plans.flatMap((p) => {
    const budget = budgets.get(p.id);
    return budget ? [[p.id, exchanger({ currency: p.currency, fx: Object.fromEntries((rates.get(p.id) ?? []).map((f) => [f.currency, f.value])) })(budget.currency).mul(budget.amount)] as const] : [];
  }));
}

export const setBudget = (db: Db, actor: Actor, planId: string, { from, to }: z.output<typeof budgetChange>) => changePlan(db, actor, planId, async (tx, plan) => {
  const saved = await getBudget(tx, planId);
  if (!same(saved, from) && !same(saved, to)) throw conflict('budget', words(to), words(saved));
  if (same(saved, to)) return { entries: [], result: undefined };
  if (to) await mustBeKnown(tx, planId, to.currency);
  await tx.deleteFrom('budget').where('plan_id', '=', planId).execute();
  if (to) await tx.insertInto('budget').values({ plan_id: planId, ...to }).execute();
  return { entries: [{ record: 'budget', recordId: null, label: plan.name, action: !saved ? 'create' : to ? 'change' : 'delete', changes: { amount: { from: words(saved), to: words(to) } } }], result: undefined };
});

export interface RecordedActual extends MoneyValue { place: Place; month: string }
export const getActuals = async (db: Db | Tx, planId: string): Promise<RecordedActual[]> =>
  (await db.selectFrom('actual').select(['month', 'cost_group_id', 'rest', 'amount', 'currency']).where('plan_id', '=', planId).orderBy('month').execute())
    .map(({ cost_group_id, rest, ...a }) => ({ ...a, place: placeOf(cost_group_id, rest) }));

async function placeName(tx: Tx, planId: string, place: Place): Promise<string> {
  const { groupId, rest } = fromPlace(place);
  if (!groupId) return rest ? 'Not in a cost group' : 'Whole plan';
  return `${await costGroupName(tx, planId, groupId)}${rest ? ', not in a subgroup' : ''}`;
}

/** Saves a whole pasted block or none of it. Each value carries what the person was looking at, so nobody's entry is lost. */
export const recordActuals = (db: Db, actor: Actor, planId: string, { changes }: z.output<typeof actualChanges>) => changePlan(db, actor, planId, async (tx) => {
  const saved = new Map((await getActuals(tx, planId)).map((a) => [`${a.place} ${a.month}`, { amount: a.amount, currency: a.currency }]));
  for (const currency of new Set(changes.map((c) => c.to?.currency))) if (currency) await mustBeKnown(tx, planId, currency);
  const names = new Map<Place, string>();
  const entries: Entry[] = [];
  for (const { place, month, from, to } of changes) {
    if (!names.has(place)) names.set(place, await placeName(tx, planId, place));
    const label = `${names.get(place)}, ${monthName(month)}`;
    const now = saved.get(`${place} ${month}`);
    if (!same(now, from) && !same(now, to)) throw conflict(label, words(to), words(now));
    if (same(now, to)) continue;
    const { groupId, rest } = fromPlace(place);
    await tx.deleteFrom('actual').where('plan_id', '=', planId).where('month', '=', month).where('rest', '=', rest).where('cost_group_id', groupId ? '=' : 'is', groupId).execute();
    if (to) await tx.insertInto('actual').values({ plan_id: planId, month, cost_group_id: groupId, rest, ...to }).execute();
    entries.push({ record: 'actual', recordId: null, label, action: !now ? 'create' : to ? 'change' : 'delete', changes: { amount: { from: words(now), to: words(to) } } });
  }
  return { entries, result: entries.length };
});

/** Whatever was changed, nothing may be counted twice, fall outside the plan or lose its group or exchange rate. */
export async function checkBudget(tx: Tx, planId: string): Promise<void> {
  const [groups, actuals, budget, plan] = [await getCostGroups(tx, planId), await getActuals(tx, planId), await getBudget(tx, planId), await getPlan(tx, planId)];
  if (findCycle(groups)) throw invalid('A cost group cannot be inside itself');
  if (!actuals.length && !budget) return;
  const known = new Set(groups.map((g) => g.id));
  if (actuals.some((a) => { const { groupId } = fromPlace(a.place); return groupId && !known.has(groupId); })) throw invalid('This cost group has actuals recorded, so it cannot be deleted. Clear those first, or keep the group.');
  const overlap = findOverlap(groups, actuals);
  if (overlap) throw invalid(`${await placeName(tx, planId, overlap.inner)} and ${await placeName(tx, planId, overlap.outer)} would both have an actual for ${monthName(overlap.month)}, and one includes the other. Clear one of them first.`);
  const months = new Set(monthsBetween(plan.startDate, plan.endDate));
  const outside = actuals.filter((a) => !months.has(a.month));
  if (outside.length) throw invalid(`${outside.length === 1 ? 'An actual is' : `${outside.length} actuals are`} recorded outside these plan dates, for example in ${monthName(outside[0]!.month)}. Keep the dates wide enough, or clear ${outside.length === 1 ? 'it' : 'them'} first.`);
  const worth = exchanger({ currency: plan.currency, fx: Object.fromEntries((await tx.selectFrom('fx_rate').select(['currency', 'value']).where('plan_id', '=', planId).execute()).map((f) => [f.currency, f.value])) });
  for (const { currency } of [...actuals, ...(budget ? [budget] : [])]) worth(currency);
}
