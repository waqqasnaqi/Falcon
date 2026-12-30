import type { z } from 'zod';
import { overlay, peak, span, toDay, toIso, type Span } from '@falcon/engine';
import { wholePersonAssignment, type Overload, type PersonAssignmentField, type newPersonAssignment, type transfer } from '@falcon/shared';
import { applyChanges, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { AppError, invalid, notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { getPeople, type PersonDetails } from '../people/index.ts';
import { beforePlanSave, changePlan, getCatalogue, getPlan, getPlanNames, registerPlanPart, type PlanRow, type Saving } from '../plan/index.ts';

export interface Assignment { id: string; planId: string; personId: string; teamId: string; roleId: string; startDate: string; endDate: string; allocation: number }
const RECORD = 'person assignment';

export async function getAssignments(db: Db | Tx, where: { planIds?: string[]; personIds?: string[] }): Promise<Assignment[]> {
  if (where.planIds?.length === 0 || where.personIds?.length === 0) return [];
  let query = db.selectFrom('resource_assignment').select(['id', 'plan_id as planId', 'person_id as personId', 'team_id as teamId', 'role_id as roleId', 'start_date as startDate', 'end_date as endDate', 'allocation']);
  if (where.planIds) query = query.where('plan_id', 'in', where.planIds);
  if (where.personIds) query = query.where('person_id', 'in', where.personIds);
  return (await query.orderBy('start_date').orderBy('id').execute()).map((a) => ({ ...a, allocation: Number(a.allocation) }));
}
/** The days this assignment really covers: only while the person works here. May be empty, with `from` after `to`. */
export const presence = (a: Assignment, p: PersonDetails, value = a.allocation): Span => {
  const s = span(a.startDate, a.endDate, value);
  return { ...s, from: Math.max(s.from, p.startDate ? toDay(p.startDate) : -Infinity), to: Math.min(s.to, p.endDate ? toDay(p.endDate) : Infinity) };
};
/** The plan being worked on, plus every Committed plan. Drafts and copies elsewhere never count. */
export async function countedPlans(db: Db | Tx, planId?: string): Promise<Map<string, string>> {
  const plans = new Map((await getPlanNames(db, { committed: true })).map((p) => [p.id, p.name]));
  if (planId && !plans.has(planId)) plans.set(planId, (await getPlan(db, planId)).name);
  return plans;
}

/** Finds the days on which `focus` takes someone above 100%, or further above it than `previous` did. */
export function findOverloads(all: Assignment[], people: Map<string, PersonDetails>, plans: Map<string, string>, planId: string, focus: (a: Assignment) => boolean, previous?: Assignment): Overload[] {
  return [...Map.groupBy(all, (a) => a.personId)].flatMap(([personId, rows]) => {
    const person = people.get(personId)!;
    const over = overlay(rows.map((a) => presence(a, person)), rows.filter(focus).map((a) => presence(a, person)), previous ? [presence(previous, person)] : [])
      .filter(({ values: [total, mine, before] }) => total! > 100 && mine! > before!);
    if (!over.length) return [];
    const [from, to] = [over[0]!.from, over.at(-1)!.to];
    const others = rows.filter((a) => a.planId !== planId && over.some((o) => { const s = presence(a, person); return s.from <= o.to && s.to >= o.from; }));
    return [{ personId, name: person.name, from: toIso(from), to: toIso(to), total: Math.max(...over.map((o) => o.values[0]!)), plans: [...new Set(others.map((a) => plans.get(a.planId)!))] }];
  });
}
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const inWords = (o: Overload) => `${o.name} to ${o.total}% between ${day(o.from)} and ${day(o.to)}${o.plans.length ? `, together with ${o.plans.join(', ')}` : ''}`;

async function askIfOverloaded(tx: Tx, planId: string, personIds: string[], confirmed: boolean, focus: (a: Assignment) => boolean, previous?: Assignment): Promise<void> {
  if (confirmed) return;
  const [plans, everyone] = [await countedPlans(tx, planId), await getPeople(tx)];
  const all = await getAssignments(tx, { planIds: [...plans.keys()], personIds });
  const found = findOverloads(all, new Map(everyone.map((p) => [p.id, p])), plans, planId, focus, previous);
  if (found.length) throw new AppError(409, { code: 'over-allocated', message: found.length === 1 ? `This takes ${inWords(found[0]!)}.` : `This takes ${found.length} people above 100%:\n${found.map(inWords).join('\n')}` });
}

/** Everyone must have a place, inside the plan's dates, and no role may hold more people than the team has places.
 * Only the places a change touches are counted. One can be too full already, because someone came back, and that must not stop others from being put right. */
async function mustFit(tx: Tx, planId: string, { entries, confirmed }: Saving): Promise<void> {
  const touched = (record: string) => entries.some((e) => e.record === record);
  if (!['plan', 'version', 'delivery team', RECORD].some(touched)) return;
  const rows = await getAssignments(tx, { planIds: [planId] });
  if (!rows.length) return;
  const plan = await getPlan(tx, planId);
  const outside = rows.filter((a) => a.startDate < plan.startDate || a.endDate > plan.endDate).length;
  if (outside) throw invalid(`These dates would leave ${outside} ${outside === 1 ? 'person assignment' : 'person assignments'} outside the plan. Change ${outside === 1 ? 'it' : 'them'} in Resourcing first.`);

  if (touched('delivery team') || touched(RECORD)) {
    const { teams } = await getCatalogue(tx, planId);
    const people = new Map((await getPeople(tx)).map((p) => [p.id, p]));
    // A restored backup names no records, so everything in it is checked. Someone who was removed is no longer among the rows.
    const changed = new Set(entries.filter((e) => e.record === RECORD || (e.record === 'delivery team' && (e.action !== 'change' || e.changes?.roles))).map((e) => e.recordId));
    for (const [place, held] of Map.groupBy(rows, (a) => `${a.teamId} ${a.roleId}`)) {
      if (!changed.has(null) && !changed.has(held[0]!.teamId) && !held.some((a) => changed.has(a.id))) continue;
      const team = teams.find((t) => place.startsWith(t.id));
      const role = team?.roles.find((r) => place.endsWith(r.roleId));
      if (!team) throw invalid('This team has people assigned to it. Remove them in Resourcing first.');
      if (!role) throw invalid(`People are assigned to a role you are taking out of ${team.name}. Remove them in Resourcing first.`);
      const most = peak(held.map((a) => presence(a, people.get(a.personId)!, a.allocation / 100)), -Infinity, Infinity);
      if (most > Number(role.quantity)) throw invalid(`${team.name} has ${Number(role.quantity)} ${Number(role.quantity) === 1 ? 'place' : 'places'} for ${role.roleName}, and this would fill ${Number(most.toFixed(2))}. Assign less time or make the team bigger.`, { allocation: 'More than the places left' });
    }
  }
  const committing = entries.some((e) => e.record === 'plan' && e.action === 'commit');
  if (committing || (touched('version') && plan.committed && entries.some((e) => e.action === 'restore')))
    await askIfOverloaded(tx, planId, [...new Set(rows.map((a) => a.personId))], confirmed, (a) => a.planId === planId);
}

/** Moves dates by whole months when both plans start on the same day of the month, so 1 April stays 1 April in a leap year. */
function mover(from: string, to: string): (iso: string) => string {
  if (from.slice(8) !== to.slice(8)) { const days = toDay(to) - toDay(from); return (iso) => toIso(toDay(iso) + days); }
  const index = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
  const months = index(to) - index(from);
  return (iso) => {
    const m = index(iso) + months;
    const last = new Date(Date.UTC(Math.floor(m / 12), (m % 12) + 1, 0)).getUTCDate();
    return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}-${String(Math.min(last, Number(iso.slice(8)))).padStart(2, '0')}`;
  };
}

interface Saved { start: string; end: string; rows: { id: string; person_id: string; team_id: string; role_id: string; start_date: string; end_date: string; allocation: string }[] }
export function registerResourcing(): void {
  beforePlanSave(mustFit);
  registerPlanPart({
    key: 'resourcing',
    clear: (tx, planId) => tx.deleteFrom('resource_assignment').where('plan_id', '=', planId).execute(),
    read: async (tx, planId): Promise<Saved> => {
      const plan = await getPlan(tx, planId);
      return { start: plan.startDate, end: plan.endDate, rows: await tx.selectFrom('resource_assignment').select(['id', 'person_id', 'team_id', 'role_id', 'start_date', 'end_date', 'allocation']).where('plan_id', '=', planId).execute() };
    },
    write: async (tx, planId, data: Saved, newId) => {
      const plan = await getPlan(tx, planId);
      let rows = data.rows;
      if (plan.startDate !== data.start || plan.endDate !== data.end) {
        // Setup copied into a plan with other dates: assignments move with the start, and lasting ones still last to the end.
        const move = mover(data.start, plan.startDate);
        const people = new Map((await getPeople(tx)).map((p) => [p.id, p]));
        const latest = (...d: (string | null)[]) => d.filter((x) => x !== null).sort().at(-1)!;
        const earliest = (...d: (string | null)[]) => d.filter((x) => x !== null).sort()[0]!;
        rows = rows.flatMap((r) => {
          const person = people.get(r.person_id)!;
          const start_date = latest(move(r.start_date), plan.startDate, person.startDate);
          const end_date = earliest(r.end_date === data.end ? plan.endDate : toIso(toDay(move(toIso(toDay(r.end_date) + 1))) - 1), plan.endDate, person.endDate);
          return person.active && start_date <= end_date ? [{ ...r, start_date, end_date }] : [];
        });
      }
      for (let i = 0; i < rows.length; i += 1000) await tx.insertInto('resource_assignment').values(rows.slice(i, i + 1000).map((r) => ({ ...r, plan_id: planId, id: newId(r.id), team_id: newId(r.team_id), role_id: newId(r.role_id) }))).execute();
    },
  });
}

function mustBeHere(plan: PlanRow, person: PersonDetails, a: { startDate: string; endDate: string }): void {
  if (a.startDate < plan.startDate) throw invalid(`The plan starts on ${day(plan.startDate)}`, { startDate: 'Before the plan starts' });
  if (a.endDate > plan.endDate) throw invalid(`The plan ends on ${day(plan.endDate)}`, { endDate: 'After the plan ends' });
  if (person.startDate && a.startDate < person.startDate) throw invalid(`${person.name} starts on ${day(person.startDate)}`, { startDate: 'Before they start' });
  if (person.endDate && a.endDate > person.endDate) throw invalid(`${person.name} leaves on ${day(person.endDate)}`, { endDate: 'After they leave' });
}
async function findPerson(tx: Tx, id: string): Promise<PersonDetails> {
  const person = (await getPeople(tx)).find((p) => p.id === id);
  if (!person) throw notFound('person');
  return person;
}
async function find(tx: Tx, planId: string, id: string): Promise<Assignment> {
  const row = (await getAssignments(tx, { planIds: [planId] })).find((a) => a.id === id);
  if (!row) throw notFound('assignment');
  return row;
}
async function describe(tx: Tx, planId: string, person: PersonDetails, a: { teamId: string; roleId: string }): Promise<string> {
  const team = (await getCatalogue(tx, planId)).teams.find((t) => t.id === a.teamId);
  const role = team?.roles.find((r) => r.roleId === a.roleId);
  if (!team || !role) throw notFound('place in the team');
  return `${person.name} as ${role.roleName} in ${team.name}`;
}
async function insert(tx: Tx, planId: string, plan: PlanRow, a: Omit<Assignment, 'id' | 'planId'>, confirmed: boolean) {
  const person = await findPerson(tx, a.personId);
  if (!person.active) throw invalid(`${person.name} is no longer active`, { personId: 'No longer active' });
  mustBeHere(plan, person, a);
  const label = await describe(tx, planId, person, a);
  const { id } = await tx.insertInto('resource_assignment').values({ plan_id: planId, person_id: a.personId, team_id: a.teamId, role_id: a.roleId, start_date: a.startDate, end_date: a.endDate, allocation: a.allocation }).returning('id').executeTakeFirstOrThrow();
  await askIfOverloaded(tx, planId, [a.personId], confirmed, (x) => x.id === id);
  return { record: RECORD, recordId: id, label, action: 'create', changes: { startDate: a.startDate, endDate: a.endDate, allocation: a.allocation } };
}

export const assignPerson = (db: Db, actor: Actor, planId: string, { confirmed, ...input }: z.output<typeof newPersonAssignment>) => changePlan(db, actor, planId, async (tx, plan) => {
  const entry = await insert(tx, planId, plan, input, confirmed);
  return { entries: [entry], result: entry.recordId };
});

export const updatePersonAssignment = (db: Db, actor: Actor, planId: string, id: string, changes: Changes<PersonAssignmentField>, confirmed: boolean) => changePlan(db, actor, planId, async (tx, plan) => {
  const before = await find(tx, planId, id);
  const { next, changed, log } = applyChanges(wholePersonAssignment, { startDate: before.startDate, endDate: before.endDate, allocation: before.allocation }, changes);
  if (!changed.length) return { entries: [], result: undefined };
  const person = await findPerson(tx, before.personId);
  if (changed.some((f) => f !== 'allocation')) mustBeHere(plan, person, next);
  await tx.updateTable('resource_assignment').set({ start_date: next.startDate, end_date: next.endDate, allocation: next.allocation }).where('id', '=', id).execute();
  await askIfOverloaded(tx, planId, [person.id], confirmed, (a) => a.id === id, before);
  return { entries: [{ record: RECORD, recordId: id, label: await describe(tx, planId, person, before), action: 'change', changes: log }], result: undefined };
});

/** Ends the old assignment the day before and starts the new one, or does neither. */
export const transferPerson = (db: Db, actor: Actor, planId: string, id: string, { place, startDate, allocation, confirmed }: z.output<typeof transfer>) => changePlan(db, actor, planId, async (tx, plan) => {
  const before = await find(tx, planId, id);
  if (place.teamId === before.teamId && place.roleId === before.roleId) throw invalid('Choose a different team or role', { place: 'The same place as now' });
  if (startDate <= before.startDate || startDate > before.endDate) throw invalid(`Choose a date after ${day(before.startDate)} and no later than ${day(before.endDate)}`, { startDate: 'Outside the current assignment' });
  const endDate = toIso(toDay(startDate) - 1);
  await tx.updateTable('resource_assignment').set({ end_date: endDate }).where('id', '=', id).execute();
  const entry = await insert(tx, planId, plan, { personId: before.personId, ...place, startDate, endDate: before.endDate, allocation }, confirmed);
  const label = await describe(tx, planId, await findPerson(tx, before.personId), before);
  return { entries: [{ record: RECORD, recordId: id, label, action: 'change', changes: { endDate: { from: before.endDate, to: endDate } } }, entry], result: entry.recordId };
});

export const unassignPerson = (db: Db, actor: Actor, planId: string, id: string) => changePlan(db, actor, planId, async (tx) => {
  const before = await find(tx, planId, id);
  const label = await describe(tx, planId, await findPerson(tx, before.personId), before);
  await tx.deleteFrom('resource_assignment').where('id', '=', id).execute();
  return { entries: [{ record: RECORD, recordId: id, label, action: 'delete' }], result: undefined };
});
