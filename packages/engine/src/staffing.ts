import { isoWeekday, WorkCalendar, fiscalYearBounds, monthBounds, toDay, toIso, type IsoDate } from './calendar.ts';

/** A value that holds on every day from one day to another, both included. */
export interface Span { from: number; to: number; value: number }
export interface Stretch { from: number; to: number; values: number[] }
export const span = (from: IsoDate, to: IsoDate, value: number): Span => ({ from: toDay(from), to: toDay(to), value });

/** Adds up each group day by day and returns the stretches on which nothing changes. */
export function overlay(...groups: Span[][]): Stretch[] {
  const changes = new Map<number, number[]>();
  const at = (day: number) => { let c = changes.get(day); if (!c) changes.set(day, (c = groups.map(() => 0))); return c; };
  groups.forEach((spans, g) => { for (const s of spans) if (s.from <= s.to) { at(s.from)[g]! += s.value; at(s.to + 1)[g]! -= s.value; } });
  const days = [...changes.keys()].sort((a, b) => a - b);
  const now = groups.map(() => 0);
  return days.slice(0, -1).map((from, i) => {
    changes.get(from)!.forEach((c, g) => { now[g]! += c; });
    // Rounding here keeps 33.33 + 66.67 from drifting above 100.
    return { from, to: days[i + 1]! - 1, values: now.map((v) => Math.round(v * 1e6) / 1e6) };
  });
}
/** The highest daily total between two days. */
export const peak = (spans: Span[], from: number, to: number): number =>
  overlay(spans).reduce((max, s) => (s.to < from || s.from > to ? max : Math.max(max, s.values[0]!)), 0);

export const GROUPINGS = ['day', 'month', 'quarter', 'year'] as const;
export type Grouping = (typeof GROUPINGS)[number];
export interface Period { key: string; from: IsoDate; to: IsoDate; label: string; group: string; partial: boolean }

/** "2027", or "2027/28" when the fiscal year crosses two calendar years. */
export function fiscalYearName(day: number, startMonth: number): string {
  const { first, last } = fiscalYearBounds(day, startMonth);
  const [a, b] = [toIso(first).slice(0, 4), toIso(last).slice(0, 4)];
  return a === b ? a : `${a}/${b.slice(2)}`;
}
/** Splits a range into days, months, fiscal quarters or fiscal years. */
export function periodsIn(from: IsoDate, to: IsoDate, by: Grouping, startMonth: number): Period[] {
  const periods: Period[] = [];
  const end = toDay(to);
  if (by === 'day') return Array.from({ length: Math.max(0, end - toDay(from) + 1) }, (_, i) => { const iso = toIso(toDay(from) + i); return { key: iso, from: iso, to: iso, label: iso, group: iso.slice(0, 7), partial: false }; });
  for (let day = toDay(from); day <= end; ) {
    const year = fiscalYearBounds(day, startMonth);
    let { first, last } = by === 'year' ? year : monthBounds(day);
    let quarter = 0;
    if (by === 'quarter') {
      quarter = Math.floor((((Number(toIso(day).slice(5, 7)) - startMonth + 12) % 12)) / 3);
      first = year.first;
      for (let m = 0; m < quarter * 3; m++) first = monthBounds(first).last + 1;
      last = first - 1;
      for (let m = 0; m < 3; m++) last = monthBounds(last + 1).last;
    }
    const name = fiscalYearName(day, startMonth);
    const month = toIso(day).slice(0, 7);
    periods.push({
      key: by === 'month' ? month : by === 'year' ? name : `${name} Q${quarter + 1}`, from: toIso(day), to: toIso(Math.min(last, end)),
      label: by === 'month' ? month : by === 'year' ? `FY ${name}` : `Q${quarter + 1}`, group: by === 'month' ? month.slice(0, 4) : by === 'year' ? '' : `FY ${name}`,
      partial: day !== first || last > end,
    });
    day = last + 1;
  }
  return periods;
}

/** The first day of the week a day is in: the first working day after the weekend, so Monday where people rest on Saturday and Sunday. */
export function weekStart(day: number, weekend: readonly number[]): number {
  const first = [1, 2, 3, 4, 5, 6, 7].find((d) => !weekend.includes(d) && weekend.includes(d === 1 ? 7 : d - 1)) ?? 1;
  return day - ((isoWeekday(day) - first + 7) % 7);
}
/** Splits a range into weeks, named by their first day. */
export function weeksIn(from: IsoDate, to: IsoDate, weekend: readonly number[]): Period[] {
  const periods: Period[] = [], end = toDay(to);
  for (let day = toDay(from); day <= end; ) {
    const first = weekStart(day, weekend), last = first + 6, iso = toIso(day);
    periods.push({ key: `week ${iso}`, from: iso, to: toIso(Math.min(last, end)), label: `week ${iso}`, group: iso.slice(0, 4), partial: day !== first || last > end });
    day = last + 1;
  }
  return periods;
}

/** People needed, assigned and still missing, as full-time equivalents. */
export interface Staffing { needed: number; filled: number; open: number }
/**
 * Compares need and assignments day by day, so a gap in one week is not hidden by a surplus in another.
 * A month is weighted by its working days; a longer period is the average of its months, including empty ones.
 */
export function staffing(calendar: WorkCalendar, needs: Span[], fills: Span[], periods: Period[]): Staffing[] {
  const stretches = overlay(needs, fills);
  return periods.map((p) => {
    const total: Staffing = { needed: 0, filled: 0, open: 0 };
    let months = 0;
    for (let day = toDay(p.from), end = toDay(p.to); day <= end; months++) {
      const month = monthBounds(day);
      const last = Math.min(month.last, end);
      const whole = calendar.count(month.first, month.last);
      for (const s of stretches) {
        if (!whole || s.to < day || s.from > last) continue;
        const share = calendar.count(Math.max(s.from, day), Math.min(s.to, last)) / whole;
        const [needed, filled] = s.values as [number, number];
        total.needed += needed * share; total.filled += filled * share; total.open += Math.max(0, needed - filled) * share;
      }
      day = last + 1;
    }
    return { needed: total.needed / months, filled: total.filled / months, open: total.open / months };
  });
}
