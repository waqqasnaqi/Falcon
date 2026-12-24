import { sql } from 'kysely';
import { toDay, type CapacityCalendar } from '@falcon/engine';
import { isoDate, leaveTypeFields, settingFields, type CapacitySettings, type HolidayReport } from '@falcon/shared';
import type { z } from 'zod';
import { applyChanges, columnsFor, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';

export async function getSettings(db: Db | Tx): Promise<CapacitySettings> {
  const s = await db.selectFrom('workspace_setting').select(['weekend', 'sprint_days', 'past_leave_open']).executeTakeFirstOrThrow();
  return {
    weekend: s.weekend, sprintDays: s.sprint_days, pastLeaveOpen: s.past_leave_open,
    holidays: await db.selectFrom('holiday').selectAll().orderBy('date').execute(),
    types: await db.selectFrom('leave_type').select(['id', 'name', 'max_days as maxDays']).orderBy(sql`fold(name)`).execute(),
  };
}
export const calendarOf = (s: Pick<CapacitySettings, 'weekend' | 'holidays'>): CapacityCalendar => ({ weekend: s.weekend, holidays: new Set(s.holidays.map((h) => toDay(h.date))) });

export const saveSettings = (db: Db, actor: Actor, changes: Changes<string>) => db.transaction().execute(async (tx) => {
  const { weekend, sprintDays, pastLeaveOpen } = await getSettings(tx);
  const { next, changed, log } = applyChanges(settingFields, { weekend, sprintDays, pastLeaveOpen }, changes);
  if (!changed.length) return;
  await tx.updateTable('workspace_setting').set({ weekend: next.weekend, sprint_days: next.sprintDays, past_leave_open: next.pastLeaveOpen }).execute();
  await audit(tx, actor, { record: 'capacity settings', recordId: null, action: 'change', changes: log });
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
/** Adds the lines it can read and says why it left out the others. */
export const addHolidays = (db: Db, actor: Actor, text: string): Promise<HolidayReport> => db.transaction().execute(async (tx) => {
  const known = new Set((await tx.selectFrom('holiday').select('date').execute()).map((h) => h.date));
  const added: { date: string; name: string }[] = [], skipped: HolidayReport['skipped'] = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const h = readHoliday(line);
    if (typeof h === 'string') skipped.push({ line, reason: h });
    else if (known.has(h.date)) skipped.push({ line, reason: 'Already a holiday' });
    else { known.add(h.date); added.push(h); }
  }
  if (added.length) {
    await tx.insertInto('holiday').values(added).execute();
    await audit(tx, actor, ...added.map((h) => ({ record: 'holiday', recordId: h.date, label: h.name, action: 'create', changes: { date: h.date } })));
  }
  return { added: added.length, skipped };
});
export const deleteHoliday = (db: Db, actor: Actor, date: string) => db.transaction().execute(async (tx) => {
  const gone = await tx.deleteFrom('holiday').where('date', '=', date).returning('name').executeTakeFirst();
  if (!gone) throw notFound('holiday');
  await audit(tx, actor, { record: 'holiday', recordId: date, label: gone.name, action: 'delete', changes: { date } });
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
