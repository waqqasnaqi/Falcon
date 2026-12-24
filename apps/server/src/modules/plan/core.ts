import { sql } from 'kysely';
import type { PlanSummary } from '@falcon/shared';
import type { Db, Schema, Tx } from '../../db.ts';
import { notFound } from '../../errors.ts';
import { audit, type Actor, type Change } from '../audit/index.ts';

export interface PlanRow { id: string; name: string; currency: string; startDate: string; endDate: string; hoursPerDay: string; weekend: number[] }
export type Entry = Omit<Change, 'planId'>;
type Check = (tx: Tx, planId: string) => Promise<void>;

const checks: Check[] = [];
/** Lets another module refuse a plan change before it is saved, for example when it cannot be costed. */
export const beforePlanSave = (check: Check) => { if (!checks.includes(check)) checks.push(check); };

export async function runChecks(tx: Tx, planId: string): Promise<void> { for (const check of checks) await check(tx, planId); }

/** Every plan change goes through here: lock, change, check, audit and new revision, all or nothing. */
export function changePlan<T>(db: Db, actor: Actor, planId: string, work: (tx: Tx, plan: PlanRow) => Promise<{ entries: Entry[]; result: T }>): Promise<T> {
  return db.transaction().execute(async (tx) => {
    const row = await tx.selectFrom('plan').selectAll().where('id', '=', planId).forUpdate().executeTakeFirst();
    if (!row) throw notFound('plan');
    const { entries, result } = await work(tx, { id: row.id, name: row.name, currency: row.currency, startDate: row.start_date, endDate: row.end_date, hoursPerDay: row.hours_per_day, weekend: row.weekend });
    if (entries.length) {
      await runChecks(tx, planId);
      await tx.updateTable('plan').set({ revision: sql`revision + 1` }).where('id', '=', planId).execute();
      await audit(tx, actor, ...entries.map((e) => ({ ...e, planId })));
    }
    return result;
  });
}

export const summaries = (db: Db | Tx) => db.selectFrom('plan').select((eb) => [
  'id', 'name', 'currency', 'start_date as startDate', 'end_date as endDate', 'status', 'committed', 'revision', 'sponsor', 'manager', 'department', 'notes',
  eb.selectFrom('project_line').whereRef('plan_id', '=', 'plan.id').where('archived', '=', false).select(sql<number>`count(*)::int`.as('n')).as('lineCount'),
]);
export async function getPlan(db: Db | Tx, id: string): Promise<PlanSummary> {
  const plan = await summaries(db).where('id', '=', id).executeTakeFirst();
  if (!plan) throw notFound('plan');
  return plan as PlanSummary;
}


export async function insertAll<T extends keyof Schema>(tx: Tx, table: T, rows: Record<string, unknown>[]): Promise<void> {
  for (let i = 0; i < rows.length; i += 1000) await tx.insertInto(table).values(rows.slice(i, i + 1000) as never).execute();
}
