import { daysIn } from './format.ts';

/** Where each month is drawn, in pixels from the left of the table. */
export interface MonthEdge { month: string; left: number; width: number }
export interface Dates { startDate: string; endDate: string }
export type Grip = 'move' | 'start' | 'end';

const DAY = 86_400_000, at = (date: string) => Date.parse(`${date}T00:00:00Z`);
export const addDays = (date: string, days: number) => new Date(at(date) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((at(to) - at(from)) / DAY);
export const lengthOf = (d: Dates) => daysBetween(d.startDate, d.endDate) + 1;
const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), high);

/** The left side of a day, or its right side. Days outside the months shown stop at the nearest edge. */
export function xOf(edges: readonly MonthEdge[], date: string, side: 'left' | 'right' = 'left'): number {
  const first = edges[0], last = edges.at(-1);
  if (!first || !last) return 0;
  const month = date.slice(0, 7);
  if (month < first.month) return first.left;
  if (month > last.month) return last.left + last.width;
  const e = edges.find((x) => x.month === month)!;
  return e.left + ((Number(date.slice(8)) - (side === 'left' ? 1 : 0)) / daysIn(month)) * e.width;
}
export function dayAt(edges: readonly MonthEdge[], x: number): string {
  const e = edges.findLast((m) => m.left <= x) ?? edges[0]!, days = daysIn(e.month);
  return `${e.month}-${String(clamp(Math.floor(((x - e.left) / e.width) * days) + 1, 1, days)).padStart(2, '0')}`;
}

/** The dates after pulling a bar, or one of its ends, by some days. It stays inside the plan and at least a day long. */
export function pull(line: Dates, grip: Grip, days: number, plan: Dates): Dates {
  if (grip === 'start') return { startDate: addDays(line.startDate, clamp(days, daysBetween(line.startDate, plan.startDate), daysBetween(line.startDate, line.endDate))), endDate: line.endDate };
  if (grip === 'end') return { startDate: line.startDate, endDate: addDays(line.endDate, clamp(days, daysBetween(line.endDate, line.startDate), daysBetween(line.endDate, plan.endDate))) };
  const by = clamp(days, daysBetween(line.startDate, plan.startDate), daysBetween(line.endDate, plan.endDate));
  return { startDate: addDays(line.startDate, by), endDate: addDays(line.endDate, by) };
}
/** Four weeks from today, or from the start of a plan that has not begun or has ended. */
export function usualDates(plan: Dates, today: string): Dates {
  const startDate = today > plan.startDate && today <= plan.endDate ? today : plan.startDate, end = addDays(startDate, 27);
  return { startDate, endDate: end < plan.endDate ? end : plan.endDate };
}

/** An arrow from the end of one bar to the start of another. `y` are the middles of their rows. */
export function arrow(from: { x: number; y: number }, to: { x: number; y: number }, row: number): string {
  const out = from.x + 7, into = to.x - 9;
  if (into >= out) return `M${from.x} ${from.y}H${out}V${to.y}H${to.x - 1}`;
  // Not enough room between them, so it goes round between the two rows.
  const between = to.y + (to.y > from.y ? -row / 2 : row / 2);
  return `M${from.x} ${from.y}H${out}V${between}H${into}V${to.y}H${to.x - 1}`;
}
/** The Mondays of a month, as days. */
export const mondays = (month: string) => Array.from({ length: daysIn(month) }, (_, i) => i + 1).filter((d) => new Date(at(`${month}-${String(d).padStart(2, '0')}`)).getUTCDay() === 1);
