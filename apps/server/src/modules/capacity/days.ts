import { capacityDays, leaveOverlaps, toDay, type CapacityDay, type CapacityPi, type Override, type TeamShare } from '@falcon/engine';
import type { Db, Tx } from '../../db.ts';
import { getPeople, getPlacements, type PersonDetails } from '../people/index.ts';
import { getLeave } from './leave.ts';
import { getOverrides, getPis, getWorkedPis } from './pi.ts';
import { calendarsOf, getSettings } from './settings.ts';

export interface PersonDays { person: PersonDetails; days: CapacityDay[] }
/** How a closed PI is kept: each distinct set of teams once, then [day, holiday, leave, active, allocation, adjustment, set] for every day. */
interface Kept { teams: TeamShare[][]; days: [number, 0 | 1, number, number, number, number, number][] }

const pack = (days: CapacityDay[]): Kept => {
  const sets = new Map<string, number>();
  const teams: TeamShare[][] = [];
  return { teams, days: days.map((d) => {
    const key = JSON.stringify(d.teams);
    if (!sets.has(key)) { sets.set(key, teams.length); teams.push(d.teams); }
    return [d.day, d.holiday ? 1 : 0, d.leave, d.active, d.allocation, d.adjustment, sets.get(key)!];
  }) };
};
const unpack = (k: Kept): CapacityDay[] => k.days.map(([day, holiday, leave, active, allocation, adjustment, set]) => ({ day, holiday: holiday === 1, leave, active, allocation, adjustment, teams: k.teams[set]! }));

/** Everyone's daily capacity between two dates: the one source for every capacity figure. Closed PIs come from their kept record. */
export async function getCapacity(tx: Tx, from: string, to: string): Promise<PersonDays[]> {
  const settings = await getSettings(tx), [pis, everyone] = [await getWorkedPis(tx, settings), await getPeople(tx)];
  const [leave, placements, overrides] = [Map.groupBy(await getLeave(tx), (l) => l.personId), await getPlacements(tx), Map.groupBy(await getOverrides(tx), (o) => o.personId)];
  const closed = pis.filter((p) => p.status === 'Closed' && p.endDate >= from && p.startDate <= to);
  const kept = new Map<string, CapacityDay[]>();
  if (closed.length) for (const r of await tx.selectFrom('pi_record').selectAll().where('pi_id', 'in', closed.map((p) => p.id)).execute()) kept.set(r.person_id, [...(kept.get(r.person_id) ?? []), ...unpack(r.days as Kept)]);
  const calendars = calendarsOf(settings);
  const [first, last] = [toDay(from), toDay(to)];
  const periods: CapacityPi[] = pis.map((p) => ({ from: toDay(p.startDate), to: toDay(p.endDate), active: p.activeCapacity, sprints: p.sprints.map((s) => ({ id: s.id, from: toDay(s.startDate), to: toDay(s.endDate), active: s.activeCapacity })) }));
  const isClosed = (d: number) => closed.some((p) => d >= toDay(p.startDate) && d <= toDay(p.endDate));
  return everyone.flatMap((person) => {
    const live = !person.inCapacity ? [] : capacityDays(calendars(person.countryId), periods, {
      from: person.startDate ? toDay(person.startDate) : -Infinity, to: person.endDate ? toDay(person.endDate) : Infinity, leave: leave.get(person.id) ?? [],
      teams: (placements.get(person.id) ?? []).map((s) => ({ from: toDay(s.from), shares: s.shares })), overrides: new Map<string, Override>((overrides.get(person.id) ?? []).map((o) => [o.sprintId, o])),
    }, first, last);
    const past = kept.get(person.id);
    const days = !closed.length ? live : [...live.filter((d) => !isClosed(d.day)), ...(past ?? []).filter((d) => d.day >= first && d.day <= last)].sort((a, b) => a.day - b.day);
    return days.length ? [{ person, days }] : [];
  });
}
export async function recordDays(tx: Tx, piId: string): Promise<void> {
  const pi = (await getPis(tx)).find((p) => p.id === piId)!;
  for (const { person, days } of await getCapacity(tx, pi.startDate, pi.endDate)) await tx.insertInto('pi_record').values({ pi_id: piId, person_id: person.id, days: JSON.stringify(pack(days)) }).execute();
}
/** Teams named in a closed PI must stay, or its figures could not be read. */
export async function closedPiUsing(tx: Db | Tx, unitId: string): Promise<string | undefined> {
  const record = (await tx.selectFrom('pi_record').innerJoin('pi', 'pi.id', 'pi_record.pi_id').select(['pi.name', 'days']).execute()).find((r) => (r.days as Kept).teams.some((s) => s.some((t) => t.teamId === unitId)));
  return record && `part of ${record.name}, which is closed`;
}
/** Leave must not overlap, even when it arrives in an edited backup. */
export async function checkLeave(tx: Tx): Promise<{ personId: string; startDate: string } | undefined> {
  for (const rows of Map.groupBy(await getLeave(tx), (l) => l.personId).values()) {
    // Sorted by start, so only neighbours need comparing with the latest end so far.
    let latest = rows[0]!;
    for (const l of rows.slice(1)) { if (leaveOverlaps(latest, l)) return l; if (l.endDate >= latest.endDate) latest = l; }
  }
  return undefined;
}
