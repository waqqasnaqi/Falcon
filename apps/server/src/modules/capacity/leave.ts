import type { z } from 'zod';
import { leaveDays, leaveOverlaps, toDay } from '@falcon/engine';
import { wholeLeave, type LeaveField, type newLeave } from '@falcon/shared';
import { applyChanges, columnsFor, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { AppError, invalid, notFound, parse } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { getPeople } from '../people/index.ts';
import { calendarsOf, getSettings } from './settings.ts';

export interface Leave { id: string; personId: string; typeId: string; startDate: string; endDate: string; startHalf: boolean; endHalf: boolean; note: string }
/** Who is asking, and what they may do. `today` is the workspace's date. */
export interface Booker { actor: Actor; personId: string | null; manager: boolean; today: string }

export const getLeave = (db: Db | Tx): Promise<Leave[]> => db.selectFrom('leave').select(['id', 'person_id as personId', 'type_id as typeId', 'start_date as startDate', 'end_date as endDate', 'start_half as startHalf', 'end_half as endHalf', 'note']).orderBy('start_date').orderBy('id').execute();
/** Leave that has started is closed to the person who took it, unless a setting opens it. */
export const mayEdit = (who: Omit<Booker, 'actor'>, pastOpen: boolean, l: { personId: string; startDate: string }) => who.manager || (l.personId === who.personId && (pastOpen || l.startDate > who.today));

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const COLUMN: Record<LeaveField, string> = { personId: 'person_id', typeId: 'type_id', startDate: 'start_date', endDate: 'end_date', startHalf: 'start_half', endHalf: 'end_half', note: 'note' };
/** The type can reveal someone's health and history cannot be erased, so it records only that these changed. */
const discreet = (changes: Record<string, unknown>) => Object.fromEntries(Object.entries(changes).filter(([f]) => f !== 'personId').map(([f, v]) => (f === 'typeId' ? ['type', 'changed'] : f === 'note' ? ['note', 'changed'] : [f, v])));

async function mustBeValid(tx: Tx, l: Omit<Leave, 'id'>, id?: string): Promise<string> {
  const [settings, everyone] = [await getSettings(tx), await getPeople(tx)];
  const person = everyone.find((p) => p.id === l.personId);
  if (!person) throw notFound('person');
  const type = settings.types.find((t) => t.id === l.typeId);
  if (!type) throw notFound('leave type');
  if (person.startDate && l.startDate < person.startDate) throw invalid(`${person.name} starts on ${day(person.startDate)}`, { startDate: 'Before they start' });
  if (person.endDate && l.endDate > person.endDate) throw invalid(`${person.name} leaves on ${day(person.endDate)}`, { endDate: 'After they leave' });
  if (toDay(l.endDate) - toDay(l.startDate) + 1 > type.maxDays) throw invalid(`${type.name} can last at most ${type.maxDays} calendar days`, { endDate: 'Too long' });
  if (!leaveDays(calendarsOf(settings)(person.countryId), l)) throw invalid('There are no working days in these dates', { startDate: 'No working days' });
  const clash = (await getLeave(tx)).find((x) => x.personId === l.personId && x.id !== id && leaveOverlaps(x, l));
  if (clash) throw invalid(`This overlaps leave already booked from ${day(clash.startDate)} to ${day(clash.endDate)}`, { startDate: 'Overlaps other leave' });
  return person.name;
}
const tooLate = (startDate: string) => new AppError(403, { code: 'forbidden', message: `Leave that started before today can only be changed by someone who manages leave. This starts on ${day(startDate)}.` });

export const createLeave = (db: Db, who: Booker, { personId = who.personId ?? undefined, ...input }: z.output<typeof newLeave>) => db.transaction().execute(async (tx) => {
  if (!personId) throw invalid('Your login is not linked to you in the people directory yet. Ask an administrator to link it.');
  if (personId !== who.personId && !who.manager) throw new AppError(403, { code: 'forbidden', message: 'You can only book your own leave' });
  const leave = parse(wholeLeave, { ...input, personId });
  if (!who.manager && leave.startDate < who.today && !(await getSettings(tx)).pastLeaveOpen) throw tooLate(leave.startDate);
  const label = await mustBeValid(tx, leave);
  const { id } = await tx.insertInto('leave').values({ person_id: personId, type_id: leave.typeId, start_date: leave.startDate, end_date: leave.endDate, start_half: leave.startHalf, end_half: leave.endHalf, note: leave.note }).returning('id').executeTakeFirstOrThrow();
  await audit(tx, who.actor, { record: 'leave', recordId: id, label, action: 'create', changes: { startDate: leave.startDate, endDate: leave.endDate } });
  return id;
});
async function find(tx: Tx, who: Booker, id: string): Promise<Leave> {
  const row = (await getLeave(tx)).find((l) => l.id === id);
  // Someone else's leave is "not found" rather than "forbidden", so ids reveal nothing.
  if (!row || (row.personId !== who.personId && !who.manager)) throw notFound('leave');
  if (!mayEdit(who, (await getSettings(tx)).pastLeaveOpen, row)) throw tooLate(row.startDate);
  return row;
}
export const updateLeave = (db: Db, who: Booker, id: string, changes: Changes<LeaveField>) => db.transaction().execute(async (tx) => {
  const row = await find(tx, who, id);
  const { next, changed, log } = applyChanges(wholeLeave, { ...row }, changes);
  if (!changed.length) return;
  if (next.personId !== row.personId) throw invalid('Book this for the other person instead', { personId: 'Cannot be changed' });
  if (!who.manager && next.startDate < who.today && !(await getSettings(tx)).pastLeaveOpen) throw tooLate(next.startDate);
  const label = await mustBeValid(tx, next, id);
  await tx.updateTable('leave').set(columnsFor(COLUMN, changed, next)).where('id', '=', id).execute();
  await audit(tx, who.actor, { record: 'leave', recordId: id, label, action: 'change', changes: discreet(log) });
});
export const deleteLeave = (db: Db, who: Booker, id: string) => db.transaction().execute(async (tx) => {
  const row = await find(tx, who, id);
  await tx.deleteFrom('leave').where('id', '=', id).execute();
  const label = (await getPeople(tx)).find((p) => p.id === row.personId)!.name;
  await audit(tx, who.actor, { record: 'leave', recordId: id, label, action: 'delete', changes: { startDate: row.startDate, endDate: row.endDate } });
});

/** What Capacity holds about someone, in words, or nothing. */
export async function usedInCapacity(tx: Tx, personId: string): Promise<string | undefined> {
  const has = async (table: 'leave' | 'sprint_override' | 'pi_record') => !!(await tx.selectFrom(table).select('person_id').where('person_id', '=', personId).executeTakeFirst());
  return (await has('leave')) ? 'leave' : (await has('sprint_override')) ? 'a change to their days in a sprint' : (await has('pi_record')) ? 'figures in a closed PI' : undefined;
}
/** Notes and reasons are free text that may say who someone is or why they were away. */
export async function forgetInCapacity(tx: Tx, personId: string): Promise<void> {
  await tx.updateTable('leave').set({ note: '' }).where('person_id', '=', personId).execute();
  await tx.updateTable('sprint_override').set({ reason: 'Erased' }).where('person_id', '=', personId).execute();
}
