import { Decimal } from './cost.ts';

/**
 * Where a cost or an actual sits. Costs always belong to a "rest" place: what is directly in a group, or in no group at all.
 * Actuals can be recorded at any place and cover everything below it.
 */
export type Place = string;
export const WHOLE_PLAN: Place = 'plan';
export const placeOf = (groupId: string | null, rest: boolean): Place => (groupId ? (rest ? `${groupId}:rest` : groupId) : rest ? 'rest' : WHOLE_PLAN);
export const fromPlace = (place: Place): { groupId: string | null; rest: boolean } => (place === WHOLE_PLAN ? { groupId: null, rest: false } : place === 'rest' ? { groupId: null, rest: true } : { groupId: place.replace(':rest', ''), rest: place.endsWith(':rest') });

export interface Group { id: string; parentId: string | null }
export interface Actual { place: Place; month: string; amount: Decimal }

/** A group that is, directly or not, inside itself. */
export function findCycle(groups: Group[]): Group | undefined {
  const parents = new Map(groups.map((g) => [g.id, g.parentId]));
  return groups.find((g) => { let at = g.parentId; for (let i = 0; at && i <= groups.length; i++) { if (at === g.id) return true; at = parents.get(at) ?? null; } return false; });
}
/** Every place with the places above it, nearest first. Groups must not contain a cycle. */
function tree(groups: Group[]): Map<Place, Place[]> {
  const parents = new Map(groups.map((g) => [g.id, g.parentId]));
  const above = new Map<Place, Place[]>([[WHOLE_PLAN, []], ['rest', [WHOLE_PLAN]]]);
  for (const { id } of groups) {
    const list: Place[] = [];
    for (let at = parents.get(id); at; at = parents.get(at)) list.push(at);
    list.push(WHOLE_PLAN);
    above.set(id, list);
    above.set(placeOf(id, true), [id, ...list]);
  }
  return above;
}
/** A group and all the groups inside it. */
export function withInside(groups: Group[], id: string): Set<string> {
  const above = tree(groups);
  return new Set(groups.filter((g) => g.id === id || above.get(g.id)!.includes(id)).map((g) => g.id));
}
/** Two actuals for the same month, one inside the other: that money would count twice. */
export function findOverlap(groups: Group[], actuals: { place: Place; month: string }[]): { month: string; inner: Place; outer: Place } | undefined {
  const above = tree(groups);
  const recorded = new Set(actuals.map((a) => `${a.month} ${a.place}`));
  for (const { month, place } of actuals) {
    const outer = above.get(place)?.find((p) => recorded.has(`${month} ${p}`));
    if (outer) return { month, inner: place, outer };
  }
  return undefined;
}

export interface BudgetFigures {
  forecast: Decimal;
  /** Recorded here or below. Null when nothing is. */
  actual: Decimal | null;
  /** Actuals, plus the forecast for everything they do not cover. Null when an actual above makes it unknowable here. */
  estimate: Decimal | null;
  /** Actual less forecast, only when actuals cover every forecast cost. */
  variance: Decimal | null;
  /** `above`: an actual was recorded for a larger group, so there is no separate figure for this one. */
  state: 'none' | 'partly' | 'complete' | 'above';
  /** Forecast that no actual covers yet. */
  open: Decimal;
}
/** Figures for every place, for each period (a list of months) and for all of them together. `forecast` is keyed by place, then month. */
export function budgetFigures(groups: Group[], forecast: Map<Place, Map<string, Decimal>>, actuals: Actual[], periods: string[][]): Map<Place, { periods: BudgetFigures[]; total: BudgetFigures }> {
  const zero = new Decimal(0);
  const above = tree(groups);
  type Month = { forecast: Decimal; open: Decimal; actual: Decimal | null; above: boolean };
  const cells = new Map<Place, Map<string, Month>>([...above.keys()].map((p) => [p, new Map()]));
  const cell = (place: Place, month: string): Month => {
    const row = cells.get(place)!;
    if (!row.has(month)) row.set(month, { forecast: zero, open: zero, actual: null, above: false });
    return row.get(month)!;
  };
  const recorded = new Set(actuals.map((a) => `${a.month} ${a.place}`));
  for (const { place, month, amount } of actuals) for (const p of [place, ...above.get(place)!]) { const c = cell(p, month); c.actual = (c.actual ?? zero).add(amount); }
  for (const place of above.keys()) for (const month of new Set(actuals.map((a) => a.month))) if (above.get(place)!.some((p) => recorded.has(`${month} ${p}`))) cell(place, month).above = true;
  for (const [place, months] of forecast) for (const [month, amount] of months) {
    const chain = [place, ...above.get(place)!];
    const covered = chain.some((p) => recorded.has(`${month} ${p}`));
    for (const p of chain) { const c = cell(p, month); c.forecast = c.forecast.add(amount); if (!covered) c.open = c.open.add(amount); }
  }
  const figures = (place: Place, months: string[]): BudgetFigures => {
    const row = cells.get(place)!;
    let [planned, open, actual, over]: [Decimal, Decimal, Decimal | null, boolean] = [zero, zero, null, false];
    for (const m of months) {
      const c = row.get(m);
      if (!c) continue;
      planned = planned.add(c.forecast); open = open.add(c.open); over ||= c.above;
      if (c.actual) actual = (actual ?? zero).add(c.actual);
    }
    const state = over ? 'above' : !actual ? 'none' : open.isZero() ? 'complete' : 'partly';
    return { forecast: planned, open, actual, state, estimate: over ? null : (actual ?? zero).add(open), variance: state === 'complete' ? actual!.sub(planned) : null };
  };
  const all = [...new Set(periods.flat())];
  return new Map([...above.keys()].map((p) => [p, { periods: periods.map((months) => figures(p, months)), total: figures(p, all) }]));
}
