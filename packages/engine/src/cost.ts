import { Decimal as BaseDecimal } from 'decimal.js';
import { WorkCalendar, fiscalYearBounds, monthBounds, monthKey, toDay, toIso, type IsoDate } from './calendar.ts';

export const Decimal = BaseDecimal.clone({ precision: 40 });
export type Decimal = BaseDecimal;

export type RateUnit = 'hour' | 'day' | 'month' | 'year';
export interface Rate { roleId: string; startDate: IsoDate; amount: string; currency: string; unit: RateUnit }
export interface TeamRole { roleId: string; quantity: string }
export interface LineTeam { id: string; teamId: string; allocation: string; costExcluded: boolean; /** Counts here instead of in the line's group. */ costGroupId?: string | null }
export type ItemUnit = 'month' | 'year' | 'once';
/** A cost other than people. It follows the dates of its line. */
export interface CostItem { id: string; amount: string; currency: string; quantity: string; unit: ItemUnit; /** Percent, compounded each year from the line's start. */ yearlyIncrease: string; costGroupId?: string | null }
export interface CostLine { id: string; startDate: IsoDate; endDate: IsoDate; status: string; archived: boolean; teams: LineTeam[]; costGroupId?: string | null; items?: CostItem[] }
export interface CostModel {
  currency: string;
  hoursPerDay: string;
  fiscalStartMonth: number;
  weekend: number[];
  holidays: IsoDate[];
  fx: Record<string, string>;
  rates: Rate[];
  teams: { id: string; roles: TeamRole[] }[];
  lines: CostLine[];
}
export interface DateRange { from?: IsoDate; to?: IsoDate }

/** One stretch of a single month at a single rate: everything needed to explain a figure. */
export interface CostSegment {
  lineId: string; lineTeamId: string; teamId: string; roleId: string; month: string; costGroupId: string | null;
  from: IsoDate; to: IsoDate; workingDays: number;
  rate: Rate; dailyRate: Decimal; quantity: string; allocation: string; fx: Decimal; amount: Decimal;
}
/** What one item costs in one month. */
export interface ItemCharge { lineId: string; itemId: string; costGroupId: string | null; month: string; /** Days covered, for a monthly item. */ days: number; daysInMonth: number; amount: Decimal }
export interface CostTotals { total: Decimal; months: Map<string, Decimal> }
export interface CostResult extends CostTotals { lines: Map<string, CostTotals>; items: Map<string, CostTotals>; /** By cost group. Costs in no group are under null. */ groups: Map<string | null, CostTotals> }
/** Cost groups to include, where null stands for costs in no group. Everything when left out. */
export type OnlyGroups = ReadonlySet<string | null>;

export class CostModelError extends Error {
  constructor(readonly code: 'missing-rate' | 'missing-fx', readonly subject: string) {
    super(code === 'missing-rate' ? `No rate for role ${subject}` : `No positive exchange rate for ${subject}`);
  }
}

const hasNoCost = (line: CostLine) => line.archived || line.status === 'Cancelled';

/** Finds what one unit of a currency is worth in the plan currency. */
export function exchanger(model: Pick<CostModel, 'fx' | 'currency'>): (currency: string) => Decimal {
  const known = new Map<string, Decimal>();
  const setting = (code: string) => {
    const value = new Decimal(model.fx[code] ?? 0);
    if (value.lte(0)) throw new CostModelError('missing-fx', code);
    return value;
  };
  return (currency) => {
    if (!known.has(currency)) known.set(currency, setting(currency).div(setting(model.currency)));
    return known.get(currency)!;
  };
}

function* itemCharges(model: CostModel, range: DateRange, onlyLineId?: string): Generator<ItemCharge> {
  const worth = exchanger(model);
  const [first, last] = [range.from ? toDay(range.from) : -Infinity, range.to ? toDay(range.to) : Infinity];
  for (const line of model.lines) {
    if (hasNoCost(line) || !line.items?.length || (onlyLineId && line.id !== onlyLineId)) continue;
    const [start, end] = [toDay(line.startDate), toDay(line.endDate)];
    const startDate = Number(line.startDate.slice(8));
    for (let day = monthBounds(start).first, index = 0; day <= end; day = monthBounds(day).last + 1, index++) {
      const month = monthBounds(day);
      const daysInMonth = month.last - month.first + 1;
      const days = Math.max(0, Math.min(end, month.last, last) - Math.max(start, month.first, first) + 1);
      // Yearly costs fall on the line's start date and each anniversary of it, or the last day of a shorter month.
      const due = month.first + Math.min(startDate, daysInMonth) - 1;
      const isDue = due >= first && due <= last && due <= end;
      for (const item of line.items) {
        const share = item.unit === 'month' ? new Decimal(days).div(daysInMonth) : new Decimal(isDue && (item.unit === 'once' ? index === 0 : index % 12 === 0) ? 1 : 0);
        if (share.isZero()) continue;
        const increase = new Decimal(item.yearlyIncrease).div(100).add(1).pow(Math.floor(index / 12));
        yield { lineId: line.id, itemId: item.id, costGroupId: item.costGroupId ?? line.costGroupId ?? null, month: monthKey(day), days: item.unit === 'month' ? days : 0, daysInMonth, amount: new Decimal(item.amount).mul(item.quantity).mul(worth(item.currency)).mul(increase).mul(share) };
      }
    }
  }
}

function* segments(model: CostModel, range: DateRange, onlyLineId?: string): Generator<CostSegment> {
  const lines = model.lines.filter((l) => !hasNoCost(l) && (!onlyLineId || l.id === onlyLineId));
  if (!lines.length) return;

  let min = Infinity;
  let max = -Infinity;
  for (const line of lines) {
    min = Math.min(min, toDay(line.startDate));
    max = Math.max(max, toDay(line.endDate));
  }
  // Monthly and yearly rates divide by the whole month or fiscal year, so cover those too.
  const calendar = new WorkCalendar(
    Math.min(fiscalYearBounds(min, model.fiscalStartMonth).first, monthBounds(min).first),
    Math.max(fiscalYearBounds(max, model.fiscalStartMonth).last, monthBounds(max).last),
    model.weekend, model.holidays,
  );

  const teams = new Map(model.teams.map((t) => [t.id, t]));
  const ratesByRole = new Map<string, { start: number; rate: Rate }[]>();
  for (const rate of model.rates) {
    const list = ratesByRole.get(rate.roleId) ?? [];
    list.push({ start: toDay(rate.startDate), rate });
    ratesByRole.set(rate.roleId, list);
  }
  for (const list of ratesByRole.values()) list.sort((a, b) => a.start - b.start);

  const fxFor = exchanger(model);

  const dailyCache = new Map<Rate, Map<number, Decimal>>();
  const dailyRate = (rate: Rate, day: number): Decimal => {
    const { first, last } = rate.unit === 'year' ? fiscalYearBounds(day, model.fiscalStartMonth) : monthBounds(day);
    let byPeriod = dailyCache.get(rate);
    if (!byPeriod) dailyCache.set(rate, (byPeriod = new Map()));
    let value = byPeriod.get(first);
    if (!value) {
      const amount = new Decimal(rate.amount);
      if (rate.unit === 'day') value = amount;
      else if (rate.unit === 'hour') value = amount.mul(model.hoursPerDay);
      else {
        const days = calendar.count(first, last);
        value = days ? amount.div(days) : new Decimal(0);
      }
      byPeriod.set(first, value);
    }
    return value;
  };

  for (const line of lines) {
    const start = Math.max(toDay(line.startDate), range.from ? toDay(range.from) : -Infinity);
    const end = Math.min(toDay(line.endDate), range.to ? toDay(range.to) : Infinity);
    for (const lineTeam of line.teams) {
      if (lineTeam.costExcluded) continue;
      for (const { roleId, quantity } of teams.get(lineTeam.teamId)?.roles ?? []) {
        const rates = ratesByRole.get(roleId);
        if (!rates) throw new CostModelError('missing-rate', roleId);
        for (const { rate } of rates) fxFor(rate.currency);
        const people = new Decimal(quantity).mul(lineTeam.allocation).div(100);

        let from = start;
        while (from <= end) {
          // Latest rate that has started; before the first one, the earliest rate applies.
          let index = 0;
          while (index + 1 < rates.length && rates[index + 1]!.start <= from) index++;
          const { rate } = rates[index]!;
          const nextRate = rates[index + 1]?.start ?? Infinity;
          const to = Math.min(end, monthBounds(from).last, nextRate - 1);
          const workingDays = calendar.count(from, to);
          const daily = dailyRate(rate, from);
          const fx = fxFor(rate.currency);
          yield {
            lineId: line.id, lineTeamId: lineTeam.id, teamId: lineTeam.teamId, roleId, month: monthKey(from), costGroupId: lineTeam.costGroupId ?? line.costGroupId ?? null,
            from: toIso(from), to: toIso(to), workingDays, rate, dailyRate: daily, quantity,
            allocation: lineTeam.allocation, fx, amount: daily.mul(people).mul(fx).mul(workingDays),
          };
          from = to + 1;
        }
      }
    }
  }
}

/** Every single charge in a plan, for splitting costs in other ways than by line and group. */
export function* charges(model: CostModel, range: DateRange = {}, onlyLineId?: string): Generator<CostSegment | ItemCharge> {
  yield* segments(model, range, onlyLineId);
  yield* itemCharges(model, range, onlyLineId);
}
export const isItem = (c: CostSegment | ItemCharge): c is ItemCharge => 'itemId' in c;

const emptyTotals = (): CostTotals => ({ total: new Decimal(0), months: new Map() });
function add(target: CostTotals, month: string, amount: Decimal): void {
  target.total = target.total.add(amount);
  target.months.set(month, (target.months.get(month) ?? new Decimal(0)).add(amount));
}

/** The cost of people and everything else, by line, item, group and month, in the plan currency at full precision. */
export function calculateCosts(model: CostModel, range: DateRange = {}, only?: OnlyGroups): CostResult {
  const result: CostResult = { ...emptyTotals(), lines: new Map(model.lines.map((l) => [l.id, emptyTotals()])), items: new Map(model.lines.flatMap((l) => (l.items ?? []).map((i) => [i.id, emptyTotals()]))), groups: new Map() };
  const count = (s: CostSegment | ItemCharge) => {
    if (only && !only.has(s.costGroupId)) return false;
    if (!result.groups.has(s.costGroupId)) result.groups.set(s.costGroupId, emptyTotals());
    for (const totals of [result, result.lines.get(s.lineId)!, result.groups.get(s.costGroupId)!]) add(totals, s.month, s.amount);
    return true;
  };
  for (const s of segments(model, range)) count(s);
  for (const s of itemCharges(model, range)) if (count(s)) add(result.items.get(s.itemId)!, s.month, s.amount);
  return result;
}

/** The individual calculations behind one line's cost. */
export const explainLine = (model: CostModel, lineId: string, range: DateRange = {}, only?: OnlyGroups): CostSegment[] =>
  [...segments(model, range, lineId)].filter((s) => !only || only.has(s.costGroupId));
export const explainItems = (model: CostModel, lineId: string, range: DateRange = {}, only?: OnlyGroups): ItemCharge[] =>
  [...itemCharges(model, range, lineId)].filter((s) => !only || only.has(s.costGroupId));
