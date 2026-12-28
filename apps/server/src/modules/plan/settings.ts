import { sql } from 'kysely';
import { planSettingFields, type PlanSettingsView } from '@falcon/shared';
import { applyChanges, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { getCalendars, readHolidays } from '../capacity/index.ts';
import { changePlan, getPlan, insertAll } from './core.ts';

/** The calendar a plan follows: 'own', 'standard' or the id of a country. */
const choiceOf = (p: { own_calendar: boolean; country_id: string | null }) => (p.own_calendar ? 'own' : p.country_id ?? 'standard');
const columnsOf = (choice: string) => ({ own_calendar: choice === 'own', country_id: choice === 'own' || choice === 'standard' ? null : choice });

async function read(db: Db | Tx, planId: string) {
  const plan = await db.selectFrom('plan').select(['currency', 'hours_per_day', 'weekend', 'own_calendar', 'country_id']).where('id', '=', planId).executeTakeFirst();
  if (!plan) throw notFound('plan');
  const calendars = await getCalendars(db), choice = choiceOf(plan);
  const own = { weekend: plan.weekend, holidays: await db.selectFrom('plan_holiday').select(['date', 'name']).where('plan_id', '=', planId).orderBy('date').execute() };
  const followed = calendars.find((c) => c.id === choice);
  return { currency: plan.currency, hoursPerDay: plan.hours_per_day, choice, calendars, own, used: choice === 'own' || !followed ? own : followed };
}

/** Working days and hours for one plan. Cost, resourcing and demand all use this one, so they cannot disagree. */
export async function getPlanCalendar(db: Db | Tx, planId: string) {
  const { currency, hoursPerDay, used } = await read(db, planId);
  return { currency, hoursPerDay, weekend: used.weekend, holidays: used.holidays.map((h) => h.date) };
}

export async function planSettings(db: Db | Tx, planId: string): Promise<PlanSettingsView> {
  const { hoursPerDay, choice, calendars, used } = await read(db, planId);
  return { plan: await getPlan(db, planId), hoursPerDay, calendar: choice, weekend: used.weekend, holidays: used.holidays.map(({ date, name }) => ({ date, name })), calendars: calendars.map(({ id, name, weekend, holidays }) => ({ id, name, weekend, holidays: holidays.length })) };
}

export const updateSettings = (db: Db, actor: Actor, planId: string, changes: Changes<string>) => changePlan(db, actor, planId, async (tx, plan) => {
  const { hoursPerDay, choice, calendars, own, used } = await read(tx, planId);
  const { next, changed } = applyChanges(planSettingFields, { hoursPerDay: String(Number(hoursPerDay)), calendar: choice, weekend: used.weekend }, changes);
  if (!changed.length) return { entries: [], result: undefined };
  const nameOf = (id: string) => (id === 'own' ? 'Only for this plan' : calendars.find((c) => c.id === id)?.name);
  if (!nameOf(next.calendar)) throw notFound('calendar');
  const isOwn = next.calendar === 'own', moved = changed.includes('calendar');
  if (changed.includes('weekend') && !isOwn) throw invalid('This plan follows a calendar kept in Capacity. Change the weekend there, or give the plan its own calendar.');
  await tx.updateTable('plan').set({ hours_per_day: next.hoursPerDay, ...columnsOf(next.calendar), ...(isOwn && { weekend: next.weekend }) }).where('id', '=', planId).execute();
  if (moved) {
    // Its own calendar starts as a copy of the one it followed, so nothing changes until someone edits it.
    await tx.deleteFrom('plan_holiday').where('plan_id', '=', planId).execute();
    if (isOwn) await insertAll(tx, 'plan_holiday', used.holidays.map(({ date, name }) => ({ plan_id: planId, date, name })));
  }
  const days = (list: number[]) => list.map((d) => WEEKDAYS[d - 1]).join(', ') || 'none';
  return { result: undefined, entries: [{ record: 'plan settings', recordId: planId, label: plan.name, action: 'change', changes: {
    ...(changed.includes('hoursPerDay') && { hoursPerDay: { from: Number(hoursPerDay), to: Number(next.hoursPerDay) } }),
    ...(moved && { calendar: { from: nameOf(choice), to: nameOf(next.calendar) } }), ...(moved && choice === 'own' && own.holidays.length > 0 && { holidaysRemoved: own.holidays.length }),
    ...(changed.includes('weekend') && { weekend: { from: days(used.weekend), to: days(next.weekend) } }) } }] };
});
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

async function mustBeOwn(tx: Tx, planId: string): Promise<Set<string>> {
  const { choice, own } = await read(tx, planId);
  if (choice !== 'own') throw invalid('This plan follows a calendar kept in Capacity. Change the holidays there, or give the plan its own calendar.');
  return new Set(own.holidays.map((h) => h.date));
}
export const addPlanHolidays = (db: Db, actor: Actor, planId: string, lines: string) => changePlan(db, actor, planId, async (tx) => {
  const { added, skipped } = readHolidays(lines, await mustBeOwn(tx, planId));
  await insertAll(tx, 'plan_holiday', added.map((h) => ({ ...h, plan_id: planId })));
  return { entries: added.map((h) => ({ record: 'plan holiday', recordId: null, label: h.name, action: 'create', changes: { date: h.date } })), result: { added: added.length, skipped } };
});
export const deletePlanHoliday = (db: Db, actor: Actor, planId: string, date: string) => changePlan(db, actor, planId, async (tx) => {
  await mustBeOwn(tx, planId);
  const gone = await tx.deleteFrom('plan_holiday').where('plan_id', '=', planId).where('date', '=', date).returning('name').executeTakeFirst();
  if (!gone) throw notFound('holiday');
  return { entries: [{ record: 'plan holiday', recordId: null, label: gone.name, action: 'delete', changes: { date } }], result: undefined };
});

const following = (tx: Db | Tx, countryId: string | null) => tx.selectFrom('plan').select(['id', 'name']).where('own_calendar', '=', false).where('country_id', 'is', countryId).orderBy('name').execute();
/** A holiday changes what every plan on that calendar costs, so each one gets a new revision and says why in its history. */
export async function calendarChanged(tx: Tx, actor: Actor, countryId: string | null, what: string): Promise<void> {
  const plans = await following(tx, countryId);
  if (!plans.length) return;
  const calendar = (await getCalendars(tx)).find((c) => c.id === (countryId ?? 'standard'))?.name ?? '';
  await tx.updateTable('plan').set({ revision: sql`revision + 1` }).where('id', 'in', plans.map((p) => p.id)).execute();
  await audit(tx, actor, ...plans.map((p) => ({ planId: p.id, record: 'plan calendar', recordId: countryId, label: calendar, action: 'change', changes: { inCapacity: what } })));
}
/** Every plan is worked out again, for example when the financial year moves. */
export const everyPlanChanged = async (tx: Tx): Promise<void> => { await tx.updateTable('plan').set({ revision: sql`revision + 1` }).execute(); };
/** How many plans follow each calendar, by country id or 'standard'. Plans with their own are under 'own'. */
export async function getFollowers(db: Db | Tx): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const p of await db.selectFrom('plan').select(['own_calendar', 'country_id']).execute()) counts[choiceOf(p)] = (counts[choiceOf(p)] ?? 0) + 1;
  return counts;
}

/** The plan that still needs a country, worker type or capability, now or in a saved version, in words. */
export async function planNeeding(tx: Tx, kind: 'country' | 'type' | 'capability', id: string): Promise<string | undefined> {
  const now = kind === 'country' ? (await following(tx, id))[0]?.name
    : (await tx.selectFrom('role').innerJoin('plan', 'plan.id', 'role.plan_id').select('plan.name').where(kind === 'type' ? 'type_id' : 'capability_id', '=', id).executeTakeFirst())?.name;
  if (now) return `the plan ${now}`;
  // Restoring such a version would otherwise fail, or quietly cost something else.
  const version = await tx.selectFrom('plan_version').innerJoin('plan', 'plan.id', 'plan_version.plan_id').select(['plan_version.name', 'plan.name as plan']).where(sql<boolean>`instr(plan_version.snapshot, ${id}) > 0`).executeTakeFirst();
  return version && `the saved version ${version.name} of ${version.plan}`;
}
/** How many plans have a role with each capability. */
export const getCapabilityPlans = async (db: Db | Tx) => new Map((await db.selectFrom('role').select(['capability_id', sql<number>`count(distinct plan_id)`.as('n')]).where('capability_id', 'is not', null).groupBy('capability_id').execute()).map((r) => [r.capability_id!, r.n]));
/** How many plans have a role of each worker type. */
export const getTypePlans = async (db: Db | Tx) => new Map((await db.selectFrom('role').select(['type_id', sql<number>`count(distinct plan_id)`.as('n')]).groupBy('type_id').execute()).map((r) => [r.type_id, r.n]));
