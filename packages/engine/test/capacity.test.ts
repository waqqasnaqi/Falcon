import { describe, expect, it } from 'vitest';
import { available, capacityDays, generateSprints, leaveDays, leaveOverlaps, toDay, type CapacityCalendar, type CapacityPi, type Override, type PersonCapacity } from '../src/index.ts';

const calendar = (...holidays: string[]): CapacityCalendar => ({ weekend: [6, 7], holidays: new Set(holidays.map(toDay)) });
const leave = (startDate: string, endDate = startDate, startHalf = false, endHalf = false) => ({ startDate, endDate, startHalf, endHalf });
const person = (p: Partial<PersonCapacity> = {}): PersonCapacity => ({ from: -Infinity, to: Infinity, leave: [], teams: [], overrides: new Map(), ...p });
const pi = (from: string, to: string, active = 100): CapacityPi => ({ from: toDay(from), to: toDay(to), active: 100, sprints: [{ id: 's', from: toDay(from), to: toDay(to), active }] });
const adjust = (adjustment: number | null, allocation: number | null = null) => new Map<string, Override>([['s', { adjustment, allocation }]]);
const total = (c: CapacityCalendar, pis: CapacityPi[], p: PersonCapacity, from: string, to: string) => capacityDays(c, pis, p, toDay(from), toDay(to)).reduce((n, d) => n + available(d), 0);
const [from, to] = ['2027-03-29', '2027-04-09'];

describe('the reference figures in the brief', () => {
  it('splits 10 days with a holiday at 80% between two teams as 3.6 each', () => {
    const teams = [{ from: 0, shares: [{ teamId: 'a', share: 50 }, { teamId: 'b', share: 50 }] }];
    const days = capacityDays(calendar('2027-03-31'), [pi(from, to, 80)], person({ teams }), toDay(from), toDay(to));
    expect(days.reduce((n, d) => n + available(d) * (d.teams[0]!.share / 100), 0)).toBeCloseTo(3.6, 10);
  });
  it('leaves 0.8 days after nine days of leave', () => {
    expect(total(calendar(), [pi(from, to, 80)], person({ leave: [leave('2027-03-29', '2027-04-08')] }), from, to)).toBeCloseTo(0.8, 10);
  });
  it('gives 2.4 days in March and 4.8 in April, 7.2 in all', () => {
    const p = person({ leave: [leave('2027-04-01')] });
    const sum = (a: string, b: string) => total(calendar(), [pi(from, to, 80)], p, a, b);
    expect([sum(from, '2027-03-31'), sum('2027-04-01', to), sum(from, to)].map((n) => Number(n.toFixed(9)))).toEqual([2.4, 4.8, 7.2]);
  });
  it('spreads an adjustment so the days still add up to 8.2', () => {
    const p = person({ overrides: adjust(1) });
    const c = calendar('2027-03-31');
    expect(total(c, [pi(from, to, 80)], p, from, to)).toBeCloseTo(8.2, 10);
    expect(total(c, [pi(from, to, 80)], p, from, '2027-04-01') + total(c, [pi(from, to, 80)], p, '2027-04-02', to)).toBeCloseTo(8.2, 10);
  });
  it('makes six ten-day sprints and a three-day Firebreak', () => {
    const s = generateSprints('2027-01-04', '2027-03-31', 10, [6, 7]);
    expect(s.map((x) => x.name)).toEqual(['Sprint 1', 'Sprint 2', 'Sprint 3', 'Sprint 4', 'Sprint 5', 'Sprint 6', 'Firebreak']);
    expect([s[0], s[6]]).toEqual([{ name: 'Sprint 1', startDate: '2027-01-04', endDate: '2027-01-15' }, { name: 'Firebreak', startDate: '2027-03-29', endDate: '2027-03-31' }]);
  });
});

it('never goes below zero, and spreads evenly when nobody is available', () => {
  const away = [leave(from, to)];
  expect(total(calendar(), [pi(from, to)], person({ overrides: adjust(-60) }), from, to)).toBeCloseTo(0, 10);
  const days = capacityDays(calendar('2027-03-31'), [pi(from, to)], person({ leave: away, overrides: adjust(4.5) }), toDay(from), toDay(to));
  expect(days.filter((d) => !d.holiday).map(available)).toEqual(Array(9).fill(0.5));
  expect(total(calendar(), [pi(from, to)], person({ overrides: adjust(2, 50) }), from, to)).toBeCloseTo(6, 10);
});
it('counts half days, and keeps weekends and holidays out of leave', () => {
  expect(leaveDays(calendar('2027-04-05'), leave('2027-04-02', '2027-04-06', true, true))).toBe(1);
  expect(leaveDays(calendar(), leave('2027-04-03', '2027-04-04'))).toBe(0);
  expect(leaveOverlaps(leave('2027-04-01', '2027-04-01', false, true), leave('2027-04-01', '2027-04-01', true))).toBe(false);
  expect(leaveOverlaps(leave('2027-04-01', '2027-04-02'), leave('2027-04-02', '2027-04-02', true))).toBe(true);
});
it('uses the PI between sprints, 100% outside it, and only the days someone works here', () => {
  const p: CapacityPi = { from: toDay('2027-03-29'), to: toDay('2027-04-09'), active: 50, sprints: [{ id: 's', from: toDay('2027-04-05'), to: toDay('2027-04-09'), active: null }, { id: 't', from: toDay('2027-03-29'), to: toDay('2027-03-30'), active: 0 }] };
  expect(capacityDays(calendar(), [p], person({ from: toDay('2027-03-30'), to: toDay('2027-04-13') }), toDay('2027-03-22'), toDay('2027-04-30')).map((d) => d.active)).toEqual([0, 50, 50, 50, 50, 50, 50, 50, 50, 100, 100]);
});
it('moves between teams on the date given, and the first team also covers earlier days', () => {
  const teams = [{ from: toDay('2027-04-01'), shares: [{ teamId: 'a', share: 100 }] }, { from: toDay('2027-04-06'), shares: [{ teamId: 'b', share: 60 }] }];
  expect(capacityDays(calendar(), [], person({ teams }), toDay('2027-03-31'), toDay('2027-04-06')).map((d) => d.teams[0]!.teamId)).toEqual(['a', 'a', 'a', 'a', 'b']);
});
it('agrees with adding single days, whatever the range', () => {
  const c = calendar('2027-04-02', '2027-04-14');
  const p = person({ leave: [leave('2027-04-01', '2027-04-07', true)], overrides: adjust(-1.5, 80) });
  const pis = [pi(from, to, 70)];
  let sum = 0;
  for (let d = toDay('2027-03-01'); d <= toDay('2027-04-30'); d++) sum += capacityDays(c, pis, p, d, d).reduce((n, x) => n + available(x), 0);
  expect(sum).toBeCloseTo(total(c, pis, p, '2027-03-01', '2027-04-30'), 9);
});
