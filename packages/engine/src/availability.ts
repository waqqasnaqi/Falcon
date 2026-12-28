import { available, type CapacityDay } from './capacity.ts';
import type { WorkCalendar } from './calendar.ts';
import { overlay, type Span, type Stretch } from './staffing.ts';

/** One day of one person, in working days. `available` is always `allocated` and `free` together. */
export interface DayUse { day: number; available: number; allocated: number; free: number; over: number }

/** Looks up a value on days that only move forward, without searching again from the start. */
function onDay(stretches: Stretch[]): (day: number) => number {
  let i = 0;
  return (day) => { while (i < stretches.length && stretches[i]!.to < day) i++; return stretches[i] && stretches[i]!.from <= day ? stretches[i]!.values[0]! : 0; };
}
/**
 * How much of what someone can give is booked. A booking is a percentage of their own time, so leave and part-time
 * lower both sides. What goes beyond 100% is kept apart, so it can never hide time that is free on another day or with someone else.
 */
export function useOfDays(days: CapacityDay[], bookings: Span[]): DayUse[] {
  const booked = onDay(overlay(bookings));
  return days.map((d) => {
    const [time, load] = [available(d), booked(d.day) / 100];
    const allocated = time * Math.min(1, load);
    return { day: d.day, available: time, allocated, free: time - allocated, over: time * Math.max(0, load - 1) };
  });
}

export interface Release<B extends Span> { /** The first day they can work and have time free. */ day: number; /** Percentage of their time that is free from then. */ free: number; ending: B[]; next: B | null }
/** When someone's bookings end and leave them with more free time than before. A booking that is replaced at once frees nobody, and one that ended before `from` already has. */
export function releases<B extends Span>(days: CapacityDay[], bookings: B[], from: number): Release<B>[] {
  const work = days.filter((d) => available(d) > 0), held = bookings.filter((b) => b.from <= b.to);
  const load = (day: number) => Math.min(100, Math.round(held.reduce((n, b) => n + (b.from <= day && b.to >= day ? b.value : 0), 0) * 1e6) / 1e6);
  const found = new Map<number, Release<B>>();
  for (const end of [...new Set(held.map((b) => b.to))].filter((to) => to >= from - 1).sort((a, b) => a - b)) {
    const day = work.find((d) => d.day > end)?.day;
    if (day === undefined || load(day) >= load(end)) continue;
    const ending = held.filter((b) => b.to === end);
    const same = found.get(day);
    if (same) { same.ending.push(...ending); continue; }
    const next = held.filter((b) => b.from > day).sort((a, b) => a.from - b.from)[0] ?? null;
    found.set(day, { day, free: 100 - load(day), ending, next });
  }
  return [...found.values()];
}

/** Where people are still missing: need and assignments are compared day by day, so a surplus in one week does not fill another. */
export const unfilled = (needs: Span[], fills: Span[]): Span[] =>
  overlay(needs, fills).flatMap((s) => (s.values[0]! - s.values[1]! > 1e-6 ? [{ from: s.from, to: s.to, value: s.values[0]! - s.values[1]! }] : []));
/** Working days in those gaps between two dates. */
export const gapDays = (calendar: WorkCalendar, gaps: Span[], from: number, to: number): number =>
  gaps.reduce((n, g) => (g.to < from || g.from > to ? n : n + g.value * calendar.count(Math.max(g.from, from), Math.min(g.to, to))), 0);
