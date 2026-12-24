import { isoWeekday, toDay, toIso, type IsoDate } from './calendar.ts';

export interface CapacityCalendar { weekend: readonly number[]; holidays: ReadonlySet<number> }
/** `startHalf` begins at midday on the first day; `endHalf` stops at midday on the last. */
export interface LeaveSpan { startDate: IsoDate; endDate: IsoDate; startHalf: boolean; endHalf: boolean }
export interface TeamShare { teamId: string | null; share: number }
export interface Override { allocation: number | null; adjustment: number | null }
/** Percentages are 0 to 100. A sprint without its own active capacity uses the PI's. */
export interface CapacityPi { from: number; to: number; active: number; sprints: { id: string; from: number; to: number; active: number | null }[] }
export interface PersonCapacity {
  from: number; to: number; leave: LeaveSpan[];
  /** Which teams they are in from each day on, oldest first. The first entry also covers the days before it. */
  teams: { from: number; shares: TeamShare[] }[];
  overrides: ReadonlyMap<string, Override>;
}
/** One weekday that is not a weekend. Everything needed to explain the figure is kept with it. */
export interface CapacityDay { day: number; holiday: boolean; leave: number; active: number; allocation: number; adjustment: number; teams: TeamShare[] }

export const isWeekend = (c: CapacityCalendar, day: number) => c.weekend.includes(isoWeekday(day));
const works = (c: CapacityCalendar, day: number) => !isWeekend(c, day) && !c.holidays.has(day);
const midday = (l: LeaveSpan, day: number) => (day === toDay(l.startDate) && l.startHalf ? 0.5 : 0) + (day === toDay(l.endDate) && l.endHalf ? 0.5 : 0);
/** Working days a leave takes, with half days as 0.5. */
export function leaveDays(c: CapacityCalendar, l: LeaveSpan, from = -Infinity, to = Infinity): number {
  let days = 0;
  for (let d = Math.max(toDay(l.startDate), from); d <= Math.min(toDay(l.endDate), to); d++) if (works(c, d)) days += 1 - midday(l, d);
  return days;
}
/** Morning and afternoon of one day do not overlap. */
export const leaveOverlaps = (a: LeaveSpan, b: LeaveSpan): boolean => {
  const [start, end] = [(l: LeaveSpan) => toDay(l.startDate) * 2 + Number(l.startHalf), (l: LeaveSpan) => toDay(l.endDate) * 2 + 1 - Number(l.endHalf)];
  return start(a) <= end(b) && start(b) <= end(a);
};

/** Days before allocation and team share: (1 − leave) × active capacity, plus this day's part of any adjustment. */
const base = (d: CapacityDay) => (d.holiday ? 0 : (1 - d.leave) * (d.active / 100));
/** Working days this person can give on this day, across all their teams. */
export const available = (d: CapacityDay): number => Math.max(0, base(d) + d.adjustment) * (d.allocation / 100);
/** What the leave on this day costs in available days. */
export const lostToLeave = (d: CapacityDay): number => (d.holiday ? 0 : d.leave * (d.active / 100) * (d.allocation / 100));

/** A person's days between two dates. Sprints are always worked out whole, so a partial range agrees with the full one. */
export function capacityDays(c: CapacityCalendar, pis: CapacityPi[], p: PersonCapacity, from: number, to: number): CapacityDay[] {
  const result: CapacityDay[] = [];
  const off = new Map<number, number>();
  for (const l of p.leave) for (let d = Math.max(toDay(l.startDate), from - 400); d <= Math.min(toDay(l.endDate), to + 400); d++) off.set(d, Math.min(1, (off.get(d) ?? 0) + 1 - midday(l, d)));
  const make = (first: number, last: number, active: number, o?: Override): CapacityDay[] => {
    const days: CapacityDay[] = [];
    let index = 0;
    for (let day = Math.max(first, p.from); day <= Math.min(last, p.to); day++) {
      if (isWeekend(c, day)) continue;
      while (index + 1 < p.teams.length && p.teams[index + 1]!.from <= day) index++;
      days.push({ day, holiday: c.holidays.has(day), leave: off.get(day) ?? 0, active, allocation: o?.allocation ?? 100, adjustment: 0, teams: p.teams[index]?.shares ?? [{ teamId: null, share: 100 }] });
    }
    return days;
  };
  const keep = (days: CapacityDay[]) => { for (const d of days) if (d.day >= from && d.day <= to) result.push(d); };
  let next = from;
  const plain = (last: number, active: number) => { if (next <= last) keep(make(next, Math.min(last, to), active)); next = Math.max(next, last + 1); };
  for (const pi of pis.toSorted((a, b) => a.from - b.from)) {
    if (pi.to < from || pi.from > to) continue;
    plain(pi.from - 1, 100);
    for (const s of pi.sprints.toSorted((a, b) => a.from - b.from)) {
      if (s.to < from || s.from > to) continue;
      plain(s.from - 1, pi.active);
      const o = p.overrides.get(s.id);
      const days = make(s.from, s.to, s.active ?? pi.active, o);
      if (o?.adjustment) {
        const total = days.reduce((n, d) => n + base(d), 0);
        const open = days.filter((d) => !d.holiday);
        // In proportion to each day's availability, or evenly when there is none. Never below zero for the sprint.
        for (const d of open) d.adjustment = Math.max(o.adjustment, -total) * (total ? base(d) / total : 1 / open.length);
      }
      keep(days);
      next = Math.max(next, s.to + 1);
    }
    plain(pi.to, pi.active);
  }
  plain(to, 100);
  return result;
}

/**
 * Sprints end on the last weekday of the standard week. Where a country works on part of the weekend that follows,
 * the sprint reaches over those days, so its people's work is not left between two sprints.
 */
export function reachOverWeekends<S extends { from: number; to: number }>(sprints: readonly S[], end: number, standard: CapacityCalendar, works: (day: number) => boolean): S[] {
  return sprints.toSorted((a, b) => a.from - b.from).map((s, i, all) => {
    const last = (all[i + 1]?.from ?? end + 1) - 1;
    let to = s.to;
    for (let d = s.to + 1; d <= last; d++) { if (!isWeekend(standard, d)) return s; if (works(d)) to = d; }
    return to === s.to ? s : { ...s, to };
  });
}

export interface SprintDates { name: string; startDate: IsoDate; endDate: IsoDate }
/** Sprints of a fixed number of weekdays. Holidays do not lengthen them, and what is left over is a Firebreak. */
export function generateSprints(startDate: IsoDate, endDate: IsoDate, length: number, weekend: readonly number[]): SprintDates[] {
  const days: number[] = [];
  for (let d = toDay(startDate); d <= toDay(endDate); d++) if (!weekend.includes(isoWeekday(d))) days.push(d);
  const sprints: SprintDates[] = [];
  for (let i = 0; i < days.length; i += length) {
    const part = days.slice(i, i + length);
    sprints.push({ name: part.length === length ? `Sprint ${sprints.length + 1}` : 'Firebreak', startDate: toIso(part[0]!), endDate: toIso(part.at(-1)!) });
  }
  return sprints;
}
