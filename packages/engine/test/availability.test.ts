import { expect, it } from 'vitest';
import { WorkCalendar, capacityDays, gapDays, releases, span, toDay, toIso, unfilled, useOfDays, type LeaveSpan } from '../src/index.ts';

const calendar = { weekend: [6, 7], holidays: new Set<number>() };
const days = (from: string, to: string, leave: LeaveSpan[] = [], active = 100) =>
  capacityDays(calendar, active === 100 ? [] : [{ from: toDay(from), to: toDay(to), active, sprints: [] }], { from: -Infinity, to: Infinity, leave, teams: [], overrides: new Map() }, toDay(from), toDay(to));
const total = (list: { [k in 'available' | 'allocated' | 'free' | 'over']: number }[], key: 'available' | 'allocated' | 'free' | 'over') => Number(list.reduce((n, d) => n + d[key], 0).toFixed(6));
const off = (startDate: string, endDate: string): LeaveSpan => ({ startDate, endDate, startHalf: false, endHalf: false });

it('splits what someone can give into booked and free, and leave lowers both', () => {
  // 1 to 12 March 2027 is ten weekdays, starting on a Monday.
  const use = useOfDays(days('2027-03-01', '2027-03-12', [off('2027-03-04', '2027-03-05')]), [span('2027-03-01', '2027-03-05', 50)]);
  expect(['available', 'allocated', 'free', 'over'].map((k) => total(use, k as 'free'))).toEqual([8, 1.5, 6.5, 0]);
  const slower = useOfDays(days('2027-03-01', '2027-03-12', [], 80), [span('2027-03-01', '2027-03-12', 100)]);
  expect([total(slower, 'available'), total(slower, 'allocated')]).toEqual([8, 8]);
});
it('keeps overbooking apart, so it does not use up days that are free', () => {
  const use = useOfDays(days('2027-03-01', '2027-03-12'), [span('2027-03-01', '2027-03-05', 80), span('2027-03-01', '2027-03-05', 50)]);
  expect([total(use, 'allocated'), total(use, 'free'), total(use, 'over')]).toEqual([5, 5, 1.5]);
});
it('says when someone comes free, by how much, and what they do next', () => {
  const [a, b, c] = [span('2027-02-01', '2027-03-05', 60), span('2027-02-01', '2027-03-05', 40), span('2027-03-22', '2027-03-26', 100)];
  const found = releases(days('2027-03-01', '2027-03-31'), [a, b, c], toDay('2027-03-01'));
  expect(found.map((r) => [toIso(r.day), r.free, r.ending, r.next])).toEqual([['2027-03-08', 100, [a, b], c], ['2027-03-29', 100, [c], null]]);
});
it('waits for leave to end, and ignores work that is replaced, still overbooked or long over', () => {
  const from = toDay('2027-03-01');
  expect(releases(days('2027-03-01', '2027-03-31', [off('2027-03-08', '2027-03-12')]), [span('2027-02-01', '2027-03-05', 100)], from).map((r) => toIso(r.day))).toEqual(['2027-03-15']);
  expect(releases(days('2027-03-01', '2027-03-31'), [span('2027-02-01', '2027-03-05', 100), span('2027-03-06', '2027-04-30', 100)], from)).toEqual([]);
  expect(releases(days('2027-03-01', '2027-03-31'), [span('2027-02-01', '2027-03-05', 50), span('2027-02-01', '2027-04-30', 100)], from)).toEqual([]);
  expect(releases(days('2027-03-01', '2027-03-31'), [span('2026-02-01', '2026-03-05', 100)], from)).toEqual([]);
  expect(releases(days('2027-03-01', '2027-03-31'), [span('2027-02-01', '2027-03-31', 100)], from)).toEqual([]); // Free only after the last day shown.
});
it('counts places nobody fills day by day', () => {
  const work = new WorkCalendar(toDay('2027-03-01'), toDay('2027-03-31'), [6, 7], []);
  const gaps = unfilled([span('2027-03-01', '2027-03-12', 2)], [span('2027-03-01', '2027-03-05', 3), span('2027-03-08', '2027-03-12', 0.5)]);
  expect(gaps.filter((g) => gapDays(work, [g], g.from, g.to) > 0).map((g) => [toIso(g.from), toIso(g.to), g.value])).toEqual([['2027-03-08', '2027-03-12', 1.5]]);
  expect(gapDays(work, gaps, toDay('2027-03-01'), toDay('2027-03-31'))).toBe(7.5);
  expect(gapDays(work, gaps, toDay('2027-03-10'), toDay('2027-03-31'))).toBe(4.5);
});
