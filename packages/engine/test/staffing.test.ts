import { describe, expect, it } from 'vitest';
import { WorkCalendar, peak, periodsIn, span, staffing, toDay, weeksIn, type Span } from '../src/index.ts';

const calendar = new WorkCalendar(toDay('2027-01-01'), toDay('2028-12-31'), [6, 7], ['2027-04-05']);
const months = (from: string, to: string) => periodsIn(from, to, 'month', 4);

describe('periods', () => {
  it('follows the fiscal year and marks partial periods', () => {
    const q = periodsIn('2027-02-15', '2027-07-31', 'quarter', 4);
    expect(q.map((p) => [p.key, p.from, p.to, p.partial])).toEqual([
      ['2026/27 Q4', '2027-02-15', '2027-03-31', true], ['2027/28 Q1', '2027-04-01', '2027-06-30', false], ['2027/28 Q2', '2027-07-01', '2027-07-31', true]]);
    expect(periodsIn('2027-01-01', '2028-12-31', 'year', 1).map((p) => p.key)).toEqual(['2027', '2028']);
    expect(periodsIn('2027-05-01', '2027-04-01', 'month', 4)).toEqual([]);
  });
});
describe('adding up days', () => {
  it('finds a one-day clash and does not drift', () => {
    expect(peak([span('2027-01-01', '2027-01-15', 100), span('2027-01-15', '2027-01-31', 60)], -Infinity, Infinity)).toBe(160);
    expect(peak([span('2027-01-01', '2027-01-14', 100), span('2027-01-15', '2027-01-31', 60)], -Infinity, Infinity)).toBe(100);
    expect(peak([33.33, 33.33, 33.34].map((v) => span('2027-01-01', '2027-01-31', v)), -Infinity, Infinity)).toBe(100);
  });
});
describe('staffing', () => {
  it('does not let a surplus in one week hide a gap in another', () => {
    const [f] = staffing(calendar, [span('2027-03-01', '2027-03-31', 1)], [span('2027-03-01', '2027-03-15', 2)], months('2027-03-01', '2027-03-31'));
    expect(f!.needed).toBeCloseTo(1); expect(f!.filled).toBeCloseTo((2 * 11) / 23); expect(f!.open).toBeCloseTo(12 / 23);
  });
  it('averages longer periods over their months, including empty ones, and skips holidays', () => {
    const need = [span('2027-04-01', '2027-04-30', 3)];
    expect(staffing(calendar, need, [], periodsIn('2027-04-01', '2027-06-30', 'quarter', 4))[0]!.needed).toBeCloseTo(1);
    expect(staffing(calendar, [span('2027-04-05', '2027-04-05', 1)], [], months('2027-04-01', '2027-04-30'))[0]!.needed).toBe(0);
  });
  it('agrees with counting every day separately, for generated cases', () => {
    let seed = 7; const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const start = toDay('2027-01-01');
    for (let c = 0; c < 60; c++) {
      const some = (): Span[] => Array.from({ length: 1 + rnd(5) }, () => { const from = start + rnd(300); return { from, to: from + rnd(200), value: (1 + rnd(8)) / 4 }; });
      const [needs, fills] = [some(), some()];
      const range = months('2027-02-10', '2027-11-20');
      staffing(calendar, needs, fills, range).forEach((f, i) => {
        const p = range[i]!; const y = Number(p.key.slice(0, 4)), m = Number(p.key.slice(5));
        const whole = calendar.count(Date.UTC(y, m - 1, 1) / 864e5, Date.UTC(y, m, 0) / 864e5);
        let open = 0;
        for (let d = toDay(p.from); d <= toDay(p.to); d++) { if (!calendar.count(d, d)) continue; const at = (s: Span[]) => s.reduce((n, x) => n + (x.from <= d && x.to >= d ? x.value : 0), 0); open += Math.max(0, at(needs) - at(fills)) / whole; }
        expect(f.open).toBeCloseTo(open, 8);
      });
      const by = (g: 'month' | 'quarter') => staffing(calendar, needs, fills, periodsIn('2027-04-01', '2027-06-30', g, 4)).reduce((n, f) => n + f.open, 0);
      expect(by('quarter') * 3).toBeCloseTo(by('month'), 8);
    }
  });
});

it('starts a week on the first working day after the weekend', () => {
  const weeks = (weekend: number[]) => weeksIn('2027-01-01', '2027-01-20', weekend).map((p) => [p.from, p.to, p.partial]);
  expect(weeks([6, 7])).toEqual([['2027-01-01', '2027-01-03', true], ['2027-01-04', '2027-01-10', false], ['2027-01-11', '2027-01-17', false], ['2027-01-18', '2027-01-20', true]]);
  expect(weeks([5, 6])[1]).toEqual(['2027-01-03', '2027-01-09', false]);
  expect(weeks([])[1]![0]).toBe('2027-01-04');
});
