import { describe, expect, it } from 'vitest';
import { CostModelError, WorkCalendar, calculateCosts, explainLine, isoWeekday, toDay, toIso, type CostModel } from '../src/index.ts';

const base = (over: Partial<CostModel> = {}): CostModel => ({
  currency: 'AED', hoursPerDay: '8', fiscalStartMonth: 4, weekend: [6, 7], holidays: [], fx: { AED: '1', USD: '3.6725' },
  rates: [
    { roleId: 'dev', startDate: '2027-01-01', amount: '1000', currency: 'AED', unit: 'day' },
    { roleId: 'test', startDate: '2027-01-01', amount: '500', currency: 'AED', unit: 'day' },
  ],
  teams: [{ id: 't', roles: [{ roleId: 'dev', quantity: '2' }, { roleId: 'test', quantity: '1' }] }],
  lines: [line()],
  ...over,
});
const line = (over = {}) => ({
  id: 'l', startDate: '2027-04-01', endDate: '2027-04-30', status: 'Planned', archived: false,
  teams: [{ id: 'lt', teamId: 't', allocation: '50', costExcluded: false }], ...over,
});
const solo = (rates: CostModel['rates'], l = line(), over: Partial<CostModel> = {}) =>
  base({ rates, teams: [{ id: 't', roles: [{ roleId: 'dev', quantity: '1' }] }], lines: [{ ...l, teams: [{ id: 'lt', teamId: 't', allocation: '100', costExcluded: false }] }], ...over });
const total = (m: CostModel, r = {}) => calculateCosts(m, r).total.toString();

describe('labour cost', () => {
  it('matches the reference example in the brief (AED 27,500)', () => {
    const m = base();
    expect(total(m)).toBe('27500');
    expect(explainLine(m, 'l').map((s) => [s.roleId, s.workingDays, s.amount.toString()])).toEqual([['dev', 22, '22000'], ['test', 22, '5500']]);
  });
  it('splits a month when the rate changes', () => {
    // 1–14 April has 10 working days, 15–30 April has 12.
    expect(total(solo([
      { roleId: 'dev', startDate: '2027-01-01', amount: '100', currency: 'AED', unit: 'day' },
      { roleId: 'dev', startDate: '2027-04-15', amount: '200', currency: 'AED', unit: 'day' },
    ]))).toBe('3400');
  });
  it('uses the earliest rate before any rate starts', () => {
    expect(total(solo([{ roleId: 'dev', startDate: '2028-01-01', amount: '10', currency: 'AED', unit: 'day' }]))).toBe('220');
  });
  it('converts hourly, monthly and yearly rates', () => {
    const rate = (unit: 'hour' | 'month' | 'year', amount: string) => [{ roleId: 'dev', startDate: '2027-01-01', amount, currency: 'AED', unit }];
    expect(total(solo(rate('hour', '10')))).toBe('1760');
    expect(total(solo(rate('month', '6600')))).toBe('6600');
    const fiscalYear = line({ startDate: '2027-04-01', endDate: '2028-03-31' });
    expect(Number(total(solo(rate('year', '120000'), fiscalYear)))).toBeCloseTo(120000, 20);
  });
  it('excludes weekends and holidays, and converts currency', () => {
    const usd = [{ roleId: 'dev', startDate: '2027-01-01', amount: '100', currency: 'USD', unit: 'day' as const }];
    expect(total(solo(usd, line(), { holidays: ['2027-04-01', '2027-04-03'] }))).toBe('7712.25'); // 21 × 100 × 3.6725
  });
  it('costs nothing when cancelled, archived or excluded', () => {
    expect(total(base({ lines: [line({ status: 'Cancelled' })] }))).toBe('0');
    expect(total(base({ lines: [line({ archived: true })] }))).toBe('0');
    expect(total(base({ lines: [line({ teams: [{ id: 'x', teamId: 't', allocation: '50', costExcluded: true }] })] }))).toBe('0');
  });
  it('counts only the part of a line inside a date range', () => {
    expect(total(base(), { from: '2027-04-01', to: '2027-04-02' })).toBe('2500');
    expect(total(base(), { from: '2027-05-01' })).toBe('0');
  });
  it('reports a missing rate and an unusable exchange rate', () => {
    expect(() => calculateCosts(base({ rates: [] }))).toThrow(CostModelError);
    expect(() => calculateCosts(base({ fx: { AED: '0' } }))).toThrow(/exchange rate/);
  });
  it('agrees with costing every day separately, for generated plans', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 150; i++) {
      const start = toDay('2026-01-01') + rnd(700);
      const end = start + rnd(500);
      const rates = Array.from({ length: 1 + rnd(4) }, (_, k) => ({
        roleId: 'dev', startDate: toIso(toDay('2025-10-01') + k * 170 + rnd(160)), amount: String(1 + rnd(5000)),
        currency: rnd(2) ? 'AED' : 'USD', unit: (['hour', 'day', 'month', 'year'] as const)[rnd(4)]!,
      }));
      const m = solo(rates, line({ startDate: toIso(start), endDate: toIso(end) }), { holidays: [toIso(start + rnd(60))], weekend: rnd(2) ? [6, 7] : [5, 6] });
      const whole = calculateCosts(m);
      let daily = 0;
      for (let d = start; d <= end; d++) daily += calculateCosts(m, { from: toIso(d), to: toIso(d) }).total.toNumber();
      expect(Math.abs(whole.total.toNumber() - daily)).toBeLessThan(1e-4);
      let months = 0;
      for (const v of whole.months.values()) months += v.toNumber();
      expect(Math.abs(months - daily)).toBeLessThan(1e-4);
    }
  });
});

it('knows its weekdays and working days', () => {
  expect(isoWeekday(toDay('2027-01-04'))).toBe(1);
  expect(new WorkCalendar(toDay('2027-01-01'), toDay('2027-12-31'), [6, 7], []).count(toDay('2027-01-04'), toDay('2027-03-31'))).toBe(63);
});
