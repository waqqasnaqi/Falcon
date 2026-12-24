import { sql } from 'kysely';
import { toDay, type CapacityCalendar } from '@falcon/engine';
import { isoDate, leaveTypeFields, type holidayLines, settingFields, type CalendarSettings, type HolidayReport } from '@falcon/shared';
import type { z } from 'zod';
import { applyChanges, columnsFor, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { getCountries, getPersonNames } from '../people/index.ts';

export async function getSettings(db: Db | Tx): Promise<CalendarSettings> {
  const s = await db.selectFrom('workspace_setting').select(['weekend', 'sprint_days', 'past_leave_open']).executeTakeFirstOrThrow();
  const countries = await getCountries(db);
  return {
    countries, withoutCountry: (await getPersonNames(db)).length - countries.reduce((n, c) => n + c.people, 0),
    weekend: s.weekend, sprintDays: s.sprint_days, pastLeaveOpen: s.past_leave_open,
    holidays: await db.selectFrom('holiday').select(['id', 'country_id as countryId', 'date', 'name']).orderBy('date').execute(),
    types: await db.selectFrom('leave_type').select(['id', 'name', 'max_days as maxDays']).orderBy(sql`fold(name)`).execute(),
  };
}
/** The calendar a person follows: their country's, or the standard one when they have none. */
export type Calendars = (countryId: string | null) => CapacityCalendar;
export function calendarsOf(s: Pick<CalendarSettings, 'weekend' | 'countries' | 'holidays'>): Calendars {
  const holidays = Map.groupBy(s.holidays, (h) => h.countryId);
  const make = (id: string | null, weekend: number[]): CapacityCalendar => ({ weekend, holidays: new Set((holidays.get(id) ?? []).map((h) => toDay(h.date))) });
  const standard = make(null, s.weekend), own = new Map<string | null, CapacityCalendar>(s.countries.map((c) => [c.id, make(c.id, c.weekend)]));
  return (countryId) => own.get(countryId) ?? standard;
}

/** Every calendar with its name, for anything outside this module that follows one. The first is the standard one. */
export async function getCalendars(db: Db | Tx) {
  const { weekend, countries, holidays } = await getSettings(db);
  const make = (id: string, name: string, days: number[], countryId: string | null) => ({ id, name, weekend: days, holidays: holidays.filter((h) => h.countryId === countryId) });
  return [make('standard', 'Standard calendar', weekend, null), ...countries.map((c) => make(c.id, c.name, c.weekend, c.id))];
}
/** Told when a calendar changes, because plans that follow it then cost something else. */
export type CalendarChanged = (tx: Tx, countryId: string | null, what: string) => Promise<void>;

export const saveSettings = (db: Db, actor: Actor, changes: Changes<string>, calendarChanged: CalendarChanged) => db.transaction().execute(async (tx) => {
  const { weekend, sprintDays, pastLeaveOpen } = await getSettings(tx);
  const { next, changed, log } = applyChanges(settingFields, { weekend, sprintDays, pastLeaveOpen }, changes);
  if (!changed.length) return;
  await tx.updateTable('workspace_setting').set({ weekend: next.weekend, sprint_days: next.sprintDays, past_leave_open: next.pastLeaveOpen }).execute();
  await audit(tx, actor, { record: 'capacity settings', recordId: null, action: 'change', changes: log });
  if (changed.includes('weekend')) await calendarChanged(tx, null, 'Weekend changed');
});

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** Accepts 2027-12-02 and 2 Dec 2027. A date such as 02/12/2027 is refused, because it means different days to different people. */
function readHoliday(line: string): { date: string; name: string } | string {
  const parts = /^(\d{4}-\d{1,2}-\d{1,2}|\d{1,2} [a-z]+ \d{4})[\s,;]+(.+)$/i.exec(line);
  if (!parts) return /^\d/.test(line) ? 'Write it as 2027-12-02, National Day or 2 Dec 2027, National Day' : 'Start with the date';
  const words = parts[1]!.split(/[ -]/);
  const [y, m, d] = parts[1]!.includes('-') ? words : [words[2], String(MONTHS.indexOf(words[1]!.slice(0, 3).toLowerCase()) + 1), words[0]];
  const date = isoDate.safeParse(`${y}-${m!.padStart(2, '0')}-${d!.padStart(2, '0')}`);
  if (!date.success) return 'That date does not exist';
  const name = parts[2]!.trim();
  return name.length > 120 ? 'Keep the name to 120 characters' : { date: date.data, name };
}
/** Reads one holiday a line, and says why it left out the others. `known` are dates that already are holidays. */
export function readHolidays(lines: string, known: Set<string>): { added: { date: string; name: string }[]; skipped: HolidayReport['skipped'] } {
  const added: { date: string; name: string }[] = [], skipped: HolidayReport['skipped'] = [];
  for (const line of lines.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const h = readHoliday(line);
    if (typeof h === 'string') skipped.push({ line, reason: h });
    else if (known.has(h.date)) skipped.push({ line, reason: 'Already a holiday' });
    else { known.add(h.date); added.push(h); }
  }
  return { added, skipped };
}
const inWords = (list: { name: string }[]) => (list.length === 1 ? list[0]!.name : `${list.length} holidays`);
async function countryName(tx: Tx, id: string | null): Promise<string | null> {
  if (!id) return null;
  const country = (await getCountries(tx)).find((c) => c.id === id);
  if (!country) throw notFound('country');
  return country.name;
}
/** Starts a new country with the holidays of another, or of the standard calendar. */
export async function copyHolidays(tx: Tx, from: string | null, to: string): Promise<void> {
  await countryName(tx, from);
  await tx.insertInto('holiday').columns(['country_id', 'date', 'name']).expression((eb) => eb.selectFrom('holiday').select([sql<string>`${to}`.as('country_id'), 'date', 'name']).where('country_id', 'is', from)).execute();
}
export const addHolidays = (db: Db, actor: Actor, { lines, countryId }: z.output<typeof holidayLines>, calendarChanged: CalendarChanged): Promise<HolidayReport> => db.transaction().execute(async (tx) => {
  const known = new Set((await tx.selectFrom('holiday').select('date').where('country_id', 'is', countryId).execute()).map((h) => h.date));
  const country = await countryName(tx, countryId);
  const { added, skipped } = readHolidays(lines, known);
  if (added.length) {
    const saved = await tx.insertInto('holiday').values(added.map((h) => ({ ...h, country_id: countryId }))).returning(['id', 'name', 'date']).execute();
    await audit(tx, actor, ...saved.map((h) => ({ record: 'holiday', recordId: h.id, label: h.name, action: 'create', changes: { date: h.date, country } })));
    await calendarChanged(tx, countryId, `${inWords(added)} added`);
  }
  return { added: added.length, skipped };
});
export const deleteHoliday = (db: Db, actor: Actor, id: string, calendarChanged: CalendarChanged) => db.transaction().execute(async (tx) => {
  const gone = await tx.deleteFrom('holiday').where('id', '=', id).returning(['name', 'date', 'country_id']).executeTakeFirst();
  if (!gone) throw notFound('holiday');
  await audit(tx, actor, { record: 'holiday', recordId: id, label: gone.name, action: 'delete', changes: { date: gone.date, country: await countryName(tx, gone.country_id) } });
  await calendarChanged(tx, gone.country_id, `${gone.name} removed`);
});

export const createLeaveType = (db: Db, actor: Actor, input: z.output<typeof leaveTypeFields>) => db.transaction().execute(async (tx) => {
  const { id } = await tx.insertInto('leave_type').values({ name: input.name, max_days: input.maxDays }).returning('id').executeTakeFirstOrThrow();
  await audit(tx, actor, { record: 'leave type', recordId: id, label: input.name, action: 'create', changes: { maxDays: input.maxDays } });
  return id;
});
const findType = async (tx: Tx, id: string) => { const row = await tx.selectFrom('leave_type').selectAll().where('id', '=', id).executeTakeFirst(); if (!row) throw notFound('leave type'); return row; };
export const updateLeaveType = (db: Db, actor: Actor, id: string, changes: Changes<string>) => db.transaction().execute(async (tx) => {
  const row = await findType(tx, id);
  const { next, changed, log } = applyChanges(leaveTypeFields, { name: row.name, maxDays: row.max_days }, changes);
  if (!changed.length) return;
  await tx.updateTable('leave_type').set(columnsFor({ name: 'name', maxDays: 'max_days' }, changed, next)).where('id', '=', id).execute();
  await audit(tx, actor, { record: 'leave type', recordId: id, label: next.name, action: 'change', changes: log });
});
export const deleteLeaveType = (db: Db, actor: Actor, id: string) => db.transaction().execute(async (tx) => {
  const row = await findType(tx, id);
  if (await tx.selectFrom('leave').select('id').where('type_id', '=', id).executeTakeFirst()) throw invalid(`${row.name} is used by recorded leave, so it cannot be deleted`);
  if ((await tx.selectFrom('leave_type').select('id').execute()).length === 1) throw invalid('Keep at least one leave type, or nobody can book leave');
  await tx.deleteFrom('leave_type').where('id', '=', id).execute();
  await audit(tx, actor, { record: 'leave type', recordId: id, label: row.name, action: 'delete' });
});
