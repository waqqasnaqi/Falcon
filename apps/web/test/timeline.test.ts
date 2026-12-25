import { expect, it } from 'vitest';
import { arrow, dayAt, daysBetween, lengthOf, mondays, pull, usualDates, xOf, type MonthEdge } from '../src/timeline.ts';

const edges: MonthEdge[] = [{ month: '2027-01', left: 100, width: 62 }, { month: '2027-02', left: 162, width: 56 }, { month: '2027-03', left: 218, width: 62 }];
const plan = { startDate: '2027-01-01', endDate: '2027-12-31' }, line = { startDate: '2027-02-01', endDate: '2027-02-28' };

it('finds the day under a point, and the point of a day', () => {
  expect([xOf(edges, '2027-01-01'), xOf(edges, '2027-01-31', 'right'), xOf(edges, '2027-02-01')]).toEqual([100, 162, 162]);
  expect([xOf(edges, '2026-06-01'), xOf(edges, '2028-06-01')]).toEqual([100, 280]);
  for (const day of ['2027-01-01', '2027-01-17', '2027-02-28', '2027-03-31']) expect(dayAt(edges, xOf(edges, day) + 1)).toBe(day);
  expect([dayAt(edges, -50), dayAt(edges, 9000)]).toEqual(['2027-01-01', '2027-03-31']);
});
it('moves a bar without changing its length, and keeps it inside the plan', () => {
  expect(pull(line, 'move', 10, plan)).toEqual({ startDate: '2027-02-11', endDate: '2027-03-10' });
  expect(pull(line, 'move', -900, plan)).toEqual({ startDate: '2027-01-01', endDate: '2027-01-28' });
  expect(lengthOf(pull(line, 'move', 900, plan))).toBe(28);
  expect(pull(line, 'move', 900, plan).endDate).toBe('2027-12-31');
});
it('pulls either end, down to one day', () => {
  expect(pull(line, 'end', 3, plan)).toEqual({ startDate: '2027-02-01', endDate: '2027-03-03' });
  expect(pull(line, 'end', -90, plan)).toEqual({ startDate: '2027-02-01', endDate: '2027-02-01' });
  expect(pull(line, 'start', 90, plan)).toEqual({ startDate: '2027-02-28', endDate: '2027-02-28' });
  expect(pull(line, 'start', -90, plan).startDate).toBe('2027-01-01');
});
it('starts new lines today, unless today is outside the plan', () => {
  expect(usualDates(plan, '2027-05-03')).toEqual({ startDate: '2027-05-03', endDate: '2027-05-30' });
  expect(usualDates(plan, '2026-05-03').startDate).toBe('2027-01-01');
  expect(usualDates(plan, '2027-12-20').endDate).toBe('2027-12-31');
});
it('goes straight to the next bar when there is room, and round when there is not', () => {
  expect(arrow({ x: 10, y: 20 }, { x: 60, y: 60 }, 40)).toBe('M10 20H17V60H59');
  expect(arrow({ x: 50, y: 20 }, { x: 52, y: 60 }, 40)).toBe('M50 20H57V40H43V60H51');
  expect(mondays('2027-02')).toEqual([1, 8, 15, 22]);
  expect(daysBetween('2027-03-27', '2027-03-29')).toBe(2);
});
