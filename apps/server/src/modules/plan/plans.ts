import { sql } from 'kysely';
import type { z } from 'zod';
import { wholePlan, type PlanField, type PlanFilter, type PlanSummary, type newPlan } from '@falcon/shared';
import { applyChanges, columnsFor, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { changePlan, runChecks, summaries } from './core.ts';
import { freshIds, takeSnapshot, writeSnapshot } from './snapshot.ts';

export async function listPlans(db: Db, filter: PlanFilter): Promise<{ plans: PlanSummary[]; total: number; departments: string[]; sponsors: string[]; managers: string[]; currencies: string[] }> {
  const all = await summaries(db).orderBy('created_at', 'desc').execute() as PlanSummary[];
  const q = filter.q?.toLowerCase();
  const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort();
  return {
    total: all.length, departments: unique(all.map((p) => p.department)), sponsors: unique(all.map((p) => p.sponsor)), managers: unique(all.map((p) => p.manager)), currencies: unique(all.map((p) => p.currency)),
    plans: all.filter((p) => (!q || [p.name, p.sponsor, p.manager, p.department].join(' ').toLowerCase().includes(q))
      && (!filter.status || (filter.status as string[]).includes(p.status)) && (!filter.committed || p.committed === (filter.committed === 'yes'))
      && (['department', 'sponsor', 'manager', 'currency'] as const).every((k) => !filter[k] || filter[k].includes(p[k]))
      && (!filter.from || p.endDate >= filter.from) && (!filter.to || p.startDate <= filter.to)),
  };
}

type Prepare = (tx: Tx, planId: string, currency: string) => Promise<void>;
export async function insertPlan(tx: Tx, actor: Actor, { copySetupFrom, ...input }: z.output<typeof newPlan>, prepare: Prepare): Promise<string> {
  const setup = copySetupFrom ? await takeSnapshot(tx, copySetupFrom) : undefined;
  const { id } = await tx.insertInto('plan').values({
    name: input.name, currency: input.currency, start_date: input.startDate, end_date: input.endDate,
    // A new plan follows the standard calendar in Capacity, so its holidays are already there.
    own_calendar: false, ...(setup && { hours_per_day: setup.settings.hours_per_day, weekend: setup.settings.weekend, own_calendar: setup.settings.own_calendar, country_id: setup.settings.country_id } as object),
  }).returning('id').executeTakeFirstOrThrow();
  // Setup is roles, rates, teams, calendar, cost groups and exchange rates: everything except the work itself.
  if (setup) await writeSnapshot(tx, id, { ...setup, lines: [], lineTeams: [], milestones: [], dependencies: [] }, freshIds(), true);
  await prepare(tx, id, input.currency);
  await audit(tx, actor, { record: 'plan', recordId: id, planId: id, label: input.name, action: 'create', changes: input });
  return id;
}
export const createPlan = (db: Db, actor: Actor, input: z.output<typeof newPlan>, prepare: Prepare) => db.transaction().execute((tx) => insertPlan(tx, actor, input, prepare));

/** Copies setup, work, costs and milestones. The copy starts as an uncommitted draft with its own history. */
export const duplicatePlan = (db: Db, actor: Actor, planId: string, name: string) => db.transaction().execute(async (tx) => {
  const snapshot = await takeSnapshot(tx, planId);
  const { id } = await tx.insertInto('plan').values({ ...snapshot.settings, name } as never).returning('id').executeTakeFirstOrThrow() as { id: string };
  await writeSnapshot(tx, id, snapshot, freshIds());
  await runChecks(tx, id);
  await audit(tx, actor, { record: 'plan', recordId: id, planId: id, label: name, action: 'duplicate', changes: { copiedFrom: snapshot.settings.name } });
  return id;
});

const COLUMN: Record<PlanField, string> = { name: 'name', currency: 'currency', startDate: 'start_date', endDate: 'end_date', status: 'status', sponsor: 'sponsor', manager: 'manager', department: 'department', notes: 'notes' };
export const updatePlan = (db: Db, actor: Actor, planId: string, changes: Changes<PlanField>) => changePlan(db, actor, planId, async (tx) => {
  const row = await tx.selectFrom('plan').selectAll().where('id', '=', planId).executeTakeFirstOrThrow();
  const saved = Object.fromEntries(Object.entries(COLUMN).map(([f, c]) => [f, row[c as keyof typeof row]]));
  const { next, changed, log } = applyChanges(wholePlan, saved, changes);
  if (!changed.length) return { entries: [], result: undefined };
  if (changed.includes('startDate') || changed.includes('endDate')) {
    const count = sql<number>`count(*)`.as('n');
    const lines = await tx.selectFrom('project_line').select(count).where('plan_id', '=', planId).where((eb) => eb.or([eb('start_date', '<', next.startDate), eb('end_date', '>', next.endDate)])).executeTakeFirstOrThrow();
    const milestones = await tx.selectFrom('milestone').select(count).where('plan_id', '=', planId).where((eb) => eb.or([eb('target_date', '<', next.startDate), eb('target_date', '>', next.endDate)])).executeTakeFirstOrThrow();
    const outside = [lines.n && `${lines.n} ${lines.n === 1 ? 'line' : 'lines'}`, milestones.n && `${milestones.n} ${milestones.n === 1 ? 'milestone' : 'milestones'}`].filter(Boolean);
    if (outside.length) throw invalid(`These dates would leave ${outside.join(' and ')} outside the plan, including any archived. Move them first.`);
  }
  await tx.updateTable('plan').set(columnsFor(COLUMN, changed, next)).where('id', '=', planId).execute();
  return { entries: [{ record: 'plan', recordId: planId, label: next.name, action: 'change', changes: log }], result: undefined };
});

export const setCommitted = (db: Db, actor: Actor, planId: string, committed: boolean, confirmed: boolean) => changePlan(db, actor, planId, async (tx, plan) => {
  const row = await tx.updateTable('plan').set({ committed }).where('id', '=', planId).where('committed', '!=', committed).returning('id').executeTakeFirst();
  return { entries: row ? [{ record: 'plan', recordId: planId, label: plan.name, action: committed ? 'commit' : 'uncommit' }] : [], result: undefined };
}, confirmed);

export const deletePlan = (db: Db, actor: Actor, planId: string) => db.transaction().execute(async (tx) => {
  const plans = await tx.selectFrom('plan').select(['id', 'name']).execute();
  const plan = plans.find((p) => p.id === planId);
  if (!plan) throw notFound('plan');
  if (plans.length === 1) throw invalid('This is the only plan, so it cannot be deleted. Create another one first.');
  await tx.deleteFrom('line_team').where('plan_id', '=', planId).execute();
  await tx.deleteFrom('delivery_team_role').where('plan_id', '=', planId).execute();
  await tx.deleteFrom('plan').where('id', '=', planId).execute();
  await audit(tx, actor, { record: 'plan', recordId: planId, planId, label: plan.name, action: 'delete' });
});
