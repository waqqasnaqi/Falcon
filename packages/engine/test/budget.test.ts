import { describe, expect, it } from 'vitest';
import { Decimal, WHOLE_PLAN, budgetFigures, calculateCosts, explainItems, findCycle, findOverlap, fromPlace, placeOf, withInside, type CostItem, type CostModel, type Group } from '../src/index.ts';

const d = (v: number) => new Decimal(v);
const forecast = (rows: Record<string, Record<string, number>>) => new Map(Object.entries(rows).map(([p, m]) => [p, new Map(Object.entries(m).map(([k, v]) => [k, d(v)]))]));
const actual = (place: string, month: string, amount: number) => ({ place, month, amount: d(amount) });
/** P contains A and B, as in the brief. */
const groups: Group[] = [{ id: 'P', parentId: null }, { id: 'A', parentId: 'P' }, { id: 'B', parentId: 'P' }];
const M = '2027-01', N = '2027-02';
const plan = forecast({ 'A:rest': { [M]: 100 }, 'B:rest': { [M]: 50 } });
const show = (f: { forecast: Decimal; actual: Decimal | null; estimate: Decimal | null; variance: Decimal | null; state: string }) => [Number(f.forecast), f.actual && Number(f.actual), f.estimate && Number(f.estimate), f.variance && Number(f.variance), f.state];

describe('budget and actuals', () => {
  it('matches the reference examples in the brief', () => {
    const onA = budgetFigures(groups, plan, [actual('A', M, 120)], [[M]]);
    expect(show(onA.get(WHOLE_PLAN)!.total)).toEqual([150, 120, 170, null, 'partly']);
    expect(show(onA.get('A')!.total)).toEqual([100, 120, 120, 20, 'complete']);
    const onP = budgetFigures(groups, plan, [actual('P', M, 140)], [[M]]);
    expect(show(onP.get(WHOLE_PLAN)!.total)).toEqual([150, 140, 140, -10, 'complete']);
    expect(show(onP.get('A')!.total)).toEqual([100, null, null, null, 'above']);
    expect(findOverlap(groups, [{ place: 'A', month: M }, { place: 'P', month: M }])).toEqual({ month: M, inner: 'A', outer: 'P' });
    expect(findOverlap(groups, [{ place: 'A', month: M }, { place: 'P', month: N }, { place: 'B', month: M }, { place: 'rest', month: M }])).toBeUndefined();
  });
  it('lets a group with subgroups have actuals for its own costs', () => {
    const own = forecast({ 'A:rest': { [M]: 100 }, 'P:rest': { [M]: 30 } });
    expect(show(budgetFigures(groups, own, [actual('A', M, 90)], [[M]]).get('P')!.total)).toEqual([130, 90, 120, null, 'partly']);
    expect(show(budgetFigures(groups, own, [actual('A', M, 90), actual('P:rest', M, 35)], [[M]]).get('P')!.total)).toEqual([130, 125, 125, -5, 'complete']);
    expect(findOverlap(groups, [{ place: 'P', month: M }, { place: 'P:rest', month: M }])).toBeTruthy();
  });
  it('counts zero as an actual, and unplanned spending as a variance', () => {
    expect(show(budgetFigures(groups, plan, [actual('A', M, 0)], [[M]]).get('A')!.total)).toEqual([100, 0, 0, -100, 'complete']);
    expect(show(budgetFigures(groups, plan, [actual('rest', N, 7)], [[M, N]]).get(WHOLE_PLAN)!.total)).toEqual([150, 7, 157, null, 'partly']);
  });
  it('gives a variance for a longer period only when every month with cost is covered', () => {
    const two = forecast({ 'A:rest': { [M]: 100, [N]: 100 } });
    const at = (actuals: ReturnType<typeof actual>[]) => budgetFigures(groups, two, actuals, [[M], [N], [M, N]]).get('A')!.periods.map((p) => p.variance && Number(p.variance));
    expect(at([actual('A', M, 110)])).toEqual([10, null, null]);
    expect(at([actual('A', M, 110), actual('A', N, 95)])).toEqual([10, -5, 5]);
  });
  it('agrees with counting every month and group separately, for generated trees', () => {
    let seed = 11;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let i = 0; i < 200; i++) {
      const tree: Group[] = Array.from({ length: 1 + rnd(8) }, (_, k) => ({ id: `g${k}`, parentId: k && rnd(3) ? `g${rnd(k)}` : null }));
      const months = ['2027-01', '2027-02', '2027-03'];
      const cost = new Map(['rest', ...tree.map((g) => `${g.id}:rest`)].map((p) => [p, new Map(months.map((m) => [m, d(rnd(4) * 10)]))]));
      const actuals: ReturnType<typeof actual>[] = [];
      for (let k = 0; k < 8; k++) {
        const a = actual(['plan', 'rest', ...tree.flatMap((g) => [g.id, `${g.id}:rest`])][rnd(tree.length * 2 + 2)]!, months[rnd(3)]!, rnd(50));
        if (!actuals.some((x) => x.place === a.place && x.month === a.month) && !findOverlap(tree, [...actuals, a])) actuals.push(a);
      }
      const parent = (p: string): string | null => (p === 'plan' ? null : p === 'rest' ? 'plan' : p.endsWith(':rest') ? p.slice(0, -5) : tree.find((g) => g.id === p)!.parentId ?? 'plan');
      const covered = (p: string | null, m: string): boolean => !!p && (actuals.some((a) => a.place === p && a.month === m) || covered(parent(p), m));
      const uncovered = [...cost].flatMap(([p, ms]) => [...ms].filter(([m]) => !covered(p, m)).map(([, v]) => Number(v))).reduce((a, b) => a + b, 0);
      const total = budgetFigures(tree, cost, actuals, [months]).get(WHOLE_PLAN)!.total;
      expect(Number(total.estimate)).toBe(actuals.reduce((n, a) => n + Number(a.amount), 0) + uncovered);
    }
  });
  it('finds loops, contents and places', () => {
    expect(findCycle(groups)).toBeUndefined();
    expect(findCycle([{ id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }])).toBeTruthy();
    expect(findCycle([{ id: 'x', parentId: 'x' }])).toBeTruthy();
    expect(findCycle([{ id: 'z', parentId: 'x' }, { id: 'x', parentId: 'y' }, { id: 'y', parentId: 'x' }])).toBeTruthy();
    expect([...withInside(groups, 'P')]).toEqual(['P', 'A', 'B']);
    for (const p of ['plan', 'rest', 'A', 'A:rest']) { const { groupId, rest } = fromPlace(p); expect(placeOf(groupId, rest)).toBe(p); }
  });
});

describe('costs other than people', () => {
  const item = (over: Partial<CostItem>): CostItem => ({ id: 'i', amount: '100', currency: 'AED', quantity: '1', unit: 'month', yearlyIncrease: '0', ...over });
  const model = (items: CostItem[], over = {}): CostModel => ({
    currency: 'AED', hoursPerDay: '8', fiscalStartMonth: 4, weekend: [6, 7], holidays: [], fx: { AED: '1', USD: '3.5' }, rates: [], teams: [],
    lines: [{ id: 'l', startDate: '2027-01-15', endDate: '2028-01-31', status: 'Planned', archived: false, teams: [], items, ...over }],
  });
  const months = (m: CostModel, range = {}) => Object.fromEntries([...calculateCosts(m, range).months].map(([k, v]) => [k, Number(v.toFixed(4))]));
  it('charges part of a monthly cost for part of a month', () => {
    const m = months(model([item({ amount: '310', quantity: '2' })], { endDate: '2027-02-28' }));
    expect(m).toEqual({ '2027-01': 340, '2027-02': 620 }); // 17 of 31 days
    expect(months(model([item({ amount: '310' })]), { from: '2027-01-20', to: '2027-01-22' })).toEqual({ '2027-01': 30 });
  });
  it('charges yearly costs on each anniversary, with increases, and one-off costs once', () => {
    expect(months(model([item({ unit: 'year', yearlyIncrease: '10' })]))).toEqual({ '2027-01': 100, '2028-01': 110 });
    expect(months(model([item({ unit: 'year' })], { endDate: '2028-01-14' }))).toEqual({ '2027-01': 100 });
    expect(months(model([item({ unit: 'once', currency: 'USD' })]))).toEqual({ '2027-01': 350 });
    expect(months(model([item({ unit: 'once' })]), { from: '2027-02-01' })).toEqual({});
    expect(months(model([item({ unit: 'year' })], { startDate: '2027-01-31', endDate: '2027-12-31' }))).toEqual({ '2027-01': 100 });
  });
  it('raises monthly costs after each full year', () => {
    const m = months(model([item({ yearlyIncrease: '5' })], { startDate: '2027-01-01' }));
    expect([m['2027-12'], m['2028-01']]).toEqual([100, 105]);
  });
  it('counts each cost once, in its own group or its line’s group, and can be limited to some groups', () => {
    const m = model([item({ id: 'a' }), item({ id: 'b', costGroupId: 'G2' })], { startDate: '2027-01-01', endDate: '2027-01-31', costGroupId: 'G1' });
    const all = calculateCosts(m);
    expect([...all.groups].map(([g, t]) => [g, Number(t.total)])).toEqual([['G1', 100], ['G2', 100]]);
    expect(Number(calculateCosts(m, {}, new Set(['G2'])).total)).toBe(100);
    expect(explainItems(m, 'l', {}, new Set(['G2'])).map((c) => c.itemId)).toEqual(['b']);
    expect(Number(calculateCosts(model([item({})], { status: 'Cancelled' })).total)).toBe(0);
  });
});
