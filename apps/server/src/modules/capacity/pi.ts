import type { z } from 'zod';
import { WorkCalendar, generateSprints, isWeekend, reachOverWeekends, toDay, toIso } from '@falcon/engine';
import { overrideFields, piFields, sprintFields, wholePi, type CapacitySettings, type PiField, type PiView, type PisView, type newPi } from '@falcon/shared';
import { applyChanges, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { AppError, invalid, notFound, parse } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { getPersonNames } from '../people/index.ts';
import { recordDays } from './days.ts';
import { calendarsOf, getSettings } from './settings.ts';

type SprintInput = z.output<typeof sprintFields>;
type SavedSprint = Omit<SprintInput, 'id'> & { id: string };
type Pi = Omit<PiView, 'customised' | 'sprints'> & { sprints: SavedSprint[] };
const numberOr = (v: string | null) => (v === null ? null : Number(v));

export async function getPis(db: Db | Tx): Promise<Pi[]> {
  const pis = await db.selectFrom('pi').selectAll().orderBy('start_date', 'desc').execute();
  const sprints = Map.groupBy(await db.selectFrom('sprint').selectAll().orderBy('start_date').execute(), (s) => s.pi_id);
  return pis.map((p) => ({ id: p.id, name: p.name, description: p.description, startDate: p.start_date, endDate: p.end_date, status: p.status, activeCapacity: Number(p.active_capacity),
    sprints: (sprints.get(p.id) ?? []).map((s) => ({ id: s.id, name: s.name, startDate: s.start_date, endDate: s.end_date, activeCapacity: numberOr(s.active_capacity) })) }));
}
/** PIs with sprints as capacity counts them: reaching over a weekend that some country works. */
export async function getWorkedPis(tx: Tx, settings: CapacitySettings): Promise<Pi[]> {
  const of = calendarsOf(settings), standard = of(null), countries = settings.countries.map((c) => of(c.id));
  const works = (day: number) => countries.some((c) => !isWeekend(c, day));
  return (await getPis(tx)).map((p) => ({ ...p, sprints: reachOverWeekends(p.sprints.map((s) => ({ s, from: toDay(s.startDate), to: toDay(s.endDate) })), toDay(p.endDate), standard, works).map(({ s, to }) => ({ ...s, endDate: toIso(to) })) }));
}
export async function getOverrides(db: Db | Tx) {
  return (await db.selectFrom('sprint_override').selectAll().execute()).map((o) => ({ sprintId: o.sprint_id, personId: o.person_id, allocation: numberOr(o.allocation), adjustment: numberOr(o.adjustment), reason: o.reason }));
}
const standard = (p: { startDate: string; endDate: string }, s: CapacitySettings) => {
  const sprints = generateSprints(p.startDate, p.endDate, s.sprintDays, s.weekend);
  if (sprints.length > 60) throw invalid(`Sprints of ${s.sprintDays} working days would make ${sprints.length} sprints, and a PI can have 60. Shorten the PI, or make sprints longer in Settings.`, { endDate: 'Too many sprints' });
  return sprints;
};
const isStandard = (p: Pi, s: CapacitySettings) => { const all = generateSprints(p.startDate, p.endDate, s.sprintDays, s.weekend); return all.length === p.sprints.length && all.every((x, i) => x.startDate === p.sprints[i]!.startDate && x.endDate === p.sprints[i]!.endDate && x.name === p.sprints[i]!.name); };

export async function pisView(db: Db | Tx): Promise<PisView> {
  const [settings, pis, overrides] = [await getSettings(db), await getPis(db), await getOverrides(db)];
  const count = Map.groupBy(overrides, (o) => o.sprintId);
  return { sprintDays: settings.sprintDays, pis: pis.map((p) => {
    const calendar = new WorkCalendar(toDay(p.startDate), toDay(p.endDate), settings.weekend, settings.holidays.filter((h) => !h.countryId).map((h) => h.date));
    return { ...p, customised: !isStandard(p, settings), sprints: p.sprints.map((s) => ({ ...s, workingDays: calendar.count(toDay(s.startDate), toDay(s.endDate)), overrides: count.get(s.id)?.length ?? 0 })) };
  }) };
}

/** The rules that cover several rows. Also run after a backup is restored. */
export async function checkPis(tx: Tx): Promise<void> {
  const pis = (await getPis(tx)).toSorted((a, b) => a.startDate.localeCompare(b.startDate));
  pis.forEach((p, i) => {
    const before = pis[i - 1];
    if (before && p.startDate <= before.endDate) throw invalid(`${p.name} overlaps ${before.name}`, { startDate: 'Overlaps another PI' });
    p.sprints.forEach((s, n) => {
      if (s.startDate < p.startDate || s.endDate > p.endDate) throw invalid(`${s.name} is outside the dates of ${p.name}. Change its dates, or reset the sprints.`, { sprints: 'Outside the PI' });
      const previous = p.sprints[n - 1];
      if (previous && s.startDate <= previous.endDate) throw invalid(`${s.name} overlaps ${previous.name}`, { sprints: 'Sprints overlap' });
    });
  });
}
async function find(tx: Tx, id: string, open = true) {
  const pi = (await getPis(tx)).find((p) => p.id === id);
  if (!pi) throw notFound('PI');
  if (open && pi.status === 'Closed') throw invalid(`${pi.name} is closed. Reopen it to make changes.`);
  return pi;
}
/** Sprints keep their id, and with it their overrides, for as long as they are in the list. */
async function writeSprints(tx: Tx, pi: Awaited<ReturnType<typeof find>>, wanted: SprintInput[], confirmed: boolean): Promise<void> {
  const keep = new Set(wanted.map((s) => s.id));
  if (wanted.some((s) => s.id && !pi.sprints.some((x) => x.id === s.id))) throw notFound('sprint');
  const gone = pi.sprints.filter((s) => !keep.has(s.id));
  const lost = (await getOverrides(tx)).filter((o) => gone.some((s) => s.id === o.sprintId));
  if (lost.length && !confirmed) {
    const people = new Map((await getPersonNames(tx)).map((p) => [p.id, p.name]));
    throw new AppError(409, { code: 'overrides-lost', message: `This removes ${gone.map((s) => s.name).join(', ')}, and with ${gone.length === 1 ? 'it' : 'them'} the changes made for ${[...new Set(lost.map((o) => people.get(o.personId)))].join(', ')}.` });
  }
  if (gone.length) await tx.deleteFrom('sprint').where('id', 'in', gone.map((s) => s.id)).execute();
  for (const s of wanted) {
    const values = { name: s.name, start_date: s.startDate, end_date: s.endDate, active_capacity: s.activeCapacity };
    if (s.id) await tx.updateTable('sprint').set(values).where('id', '=', s.id).execute(); else await tx.insertInto('sprint').values({ ...values, pi_id: pi.id }).execute();
  }
}
const matched = (pi: Awaited<ReturnType<typeof find>>, fresh: ReturnType<typeof standard>): SprintInput[] => fresh.map((s, i) => ({ ...s, id: pi.sprints[i]?.id ?? null, activeCapacity: pi.sprints[i]?.activeCapacity ?? null }));

export const createPi = (db: Db, actor: Actor, input: z.output<typeof newPi>) => db.transaction().execute(async (tx) => {
  const next = parse(wholePi, { ...input, sprints: [] });
  const sprints = standard(next, await getSettings(tx));
  const { id } = await tx.insertInto('pi').values({ name: next.name, description: next.description, start_date: next.startDate, end_date: next.endDate, active_capacity: next.activeCapacity }).returning('id').executeTakeFirstOrThrow();
  await writeSprints(tx, await find(tx, id), sprints.map((s) => ({ ...s, id: null, activeCapacity: null })), true);
  await checkPis(tx);
  await audit(tx, actor, { record: 'PI', recordId: id, label: next.name, action: 'create', changes: { startDate: next.startDate, endDate: next.endDate, sprints: sprints.length } });
  return id;
});
const tidy = (sprints: unknown) => { const r = piFields.shape.sprints.safeParse(sprints); return r.success ? r.data.map(({ id, name, startDate, endDate, activeCapacity }) => ({ id, name, startDate, endDate, activeCapacity })).sort((a, b) => a.startDate.localeCompare(b.startDate)) : sprints; };
const inWords = (s: SprintInput[]) => s.map((x) => `${x.name} ${x.startDate} to ${x.endDate}${x.activeCapacity === null ? '' : ` at ${x.activeCapacity}%`}`).join('; ');

export const updatePi = (db: Db, actor: Actor, id: string, changes: Changes<PiField>, confirmed: boolean) => db.transaction().execute(async (tx) => {
  const [pi, settings] = [await find(tx, id), await getSettings(tx)];
  if (changes.sprints) changes = { ...changes, sprints: { from: tidy(changes.sprints.from), to: tidy(changes.sprints.to) } };
  const { name, description, startDate, endDate, activeCapacity } = pi;
  const { next, changed, log } = applyChanges(wholePi, { name, description, startDate, endDate, activeCapacity, sprints: tidy(pi.sprints) }, changes);
  if (!changed.length) return;
  await tx.updateTable('pi').set({ name: next.name, description: next.description, start_date: next.startDate, end_date: next.endDate, active_capacity: next.activeCapacity }).where('id', '=', id).execute();
  const datesChanged = changed.includes('startDate') || changed.includes('endDate');
  if (changed.includes('sprints')) { await writeSprints(tx, pi, next.sprints, confirmed); log.sprints = { from: inWords(pi.sprints), to: inWords(next.sprints) }; }
  // Standard sprints follow the PI's dates. Sprints someone has arranged by hand are never moved for them.
  else if (datesChanged && isStandard(pi, settings)) await writeSprints(tx, pi, matched(pi, standard(next, settings)), confirmed);
  await checkPis(tx);
  await audit(tx, actor, { record: 'PI', recordId: id, label: next.name, action: 'change', changes: log });
});
export const resetSprints = (db: Db, actor: Actor, id: string, confirmed: boolean) => db.transaction().execute(async (tx) => {
  const pi = await find(tx, id);
  const sprints = matched(pi, standard(pi, await getSettings(tx)));
  await writeSprints(tx, pi, sprints, confirmed);
  await audit(tx, actor, { record: 'PI', recordId: id, label: pi.name, action: 'reset sprints', changes: { sprints: { from: inWords(pi.sprints), to: inWords(sprints) } } });
});
/** Closing keeps the daily figures as they are now. Reopening goes back to working them out. */
export const setPiStatus = (db: Db, actor: Actor, id: string, status: 'Active' | 'Closed') => db.transaction().execute(async (tx) => {
  const pi = await find(tx, id, false);
  if (pi.status === status) return;
  if (status === 'Closed') {
    if (pi.status !== 'Active') throw invalid(`Activate ${pi.name} before closing it`);
    await recordDays(tx, id);
  } else {
    const other = (await getPis(tx)).find((p) => p.status === 'Active');
    if (other) throw invalid(`${other.name} is active. Close it first, because only one PI can be active.`);
    await tx.deleteFrom('pi_record').where('pi_id', '=', id).execute();
  }
  await tx.updateTable('pi').set({ status }).where('id', '=', id).execute();
  await audit(tx, actor, { record: 'PI', recordId: id, label: pi.name, action: status === 'Closed' ? 'close' : pi.status === 'Closed' ? 'reopen' : 'activate' });
});
export const deletePi = (db: Db, actor: Actor, id: string) => db.transaction().execute(async (tx) => {
  const pi = await find(tx, id);
  const used = (await getOverrides(tx)).filter((o) => pi.sprints.some((s) => s.id === o.sprintId)).length;
  if (used) throw invalid(`${pi.name} has ${used} ${used === 1 ? 'change' : 'changes'} to people's capacity. Undo ${used === 1 ? 'it' : 'them'} before deleting the PI.`);
  await tx.deleteFrom('pi').where('id', '=', id).execute();
  await audit(tx, actor, { record: 'PI', recordId: id, label: pi.name, action: 'delete', changes: { startDate: pi.startDate, endDate: pi.endDate } });
});

/** Clearing both values removes the override. */
export const setOverride = (db: Db, actor: Actor, piId: string, sprintId: string, personId: string, changes: Changes<string>, reason: string) => db.transaction().execute(async (tx) => {
  const sprint = (await find(tx, piId)).sprints.find((s) => s.id === sprintId);
  if (!sprint) throw notFound('sprint');
  const person = (await getPersonNames(tx)).find((p) => p.id === personId);
  if (!person) throw notFound('person');
  const now = (await getOverrides(tx)).find((o) => o.sprintId === sprintId && o.personId === personId);
  const { next, changed, log } = applyChanges(overrideFields, { allocation: now?.allocation ?? null, adjustment: now?.adjustment ?? null }, changes);
  if (!changed.length && now?.reason === reason) return;
  await tx.deleteFrom('sprint_override').where('sprint_id', '=', sprintId).where('person_id', '=', personId).execute();
  if (next.allocation !== null || next.adjustment !== null) await tx.insertInto('sprint_override').values({ sprint_id: sprintId, person_id: personId, ...next, reason }).execute();
  await audit(tx, actor, { record: 'capacity override', recordId: sprintId, label: `${person.name}, ${sprint.name}`, action: 'change', changes: { ...log, reason } });
});
