import { Decimal as BaseDecimal } from 'decimal.js';
import { WorkCalendar, fiscalYearBounds, monthBounds, monthKey, toDay, toIso, type IsoDate } from './calendar.ts';

const Decimal = BaseDecimal.clone({ precision: 40 });
type Decimal = BaseDecimal;

export type RateUnit = 'hour' | 'day' | 'month' | 'year';
export interface Rate { roleId: string; startDate: IsoDate; amount: string; currency: string; unit: RateUnit }
export interface TeamRole { roleId: string; quantity: string }
export interface LineTeam { id: string; teamId: string; allocation: string; costExcluded: boolean }
export interface CostLine { id: string; startDate: IsoDate; endDate: IsoDate; status: string; archived: boolean; teams: LineTeam[] }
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
  lineId: string; lineTeamId: string; teamId: string; roleId: string; month: string;
  from: IsoDate; to: IsoDate; workingDays: number;
  rate: Rate; dailyRate: Decimal; quantity: string; allocation: string; fx: Decimal; amount: Decimal;
}
export interface CostTotals { total: Decimal; months: Map<string, Decimal> }
export interface CostResult extends CostTotals { lines: Map<string, CostTotals> }

export class CostModelError extends Error {
  constructor(readonly code: 'missing-rate' | 'missing-fx', readonly subject: string) {
    super(code === 'missing-rate' ? `No rate for role ${subject}` : `No positive exchange rate for ${subject}`);
  }
}

const hasNoCost = (line: CostLine) => line.archived || line.status === 'Cancelled';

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

  const fxCache = new Map<string, Decimal>();
  const fxFor = (currency: string): Decimal => {
    let fx = fxCache.get(currency);
    if (!fx) {
      const setting = (code: string) => {
        const value = new Decimal(model.fx[code] ?? 0);
        if (value.lte(0)) throw new CostModelError('missing-fx', code);
        return value;
      };
      fx = setting(currency).div(setting(model.currency));
      fxCache.set(currency, fx);
    }
    return fx;
  };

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
            lineId: line.id, lineTeamId: lineTeam.id, teamId: lineTeam.teamId, roleId, month: monthKey(from),
            from: toIso(from), to: toIso(to), workingDays, rate, dailyRate: daily, quantity,
            allocation: lineTeam.allocation, fx, amount: daily.mul(people).mul(fx).mul(workingDays),
          };
          from = to + 1;
        }
      }
    }
  }
}

const emptyTotals = (): CostTotals => ({ total: new Decimal(0), months: new Map() });
function add(target: CostTotals, month: string, amount: Decimal): void {
  target.total = target.total.add(amount);
  target.months.set(month, (target.months.get(month) ?? new Decimal(0)).add(amount));
}

/** Labour cost by line and month, in the plan currency at full precision. */
export function calculateCosts(model: CostModel, range: DateRange = {}): CostResult {
  const result: CostResult = { ...emptyTotals(), lines: new Map(model.lines.map((l) => [l.id, emptyTotals()])) };
  for (const s of segments(model, range)) {
    add(result, s.month, s.amount);
    add(result.lines.get(s.lineId)!, s.month, s.amount);
  }
  return result;
}

/** The individual calculations behind one line's cost. */
export const explainLine = (model: CostModel, lineId: string, range: DateRange = {}): CostSegment[] => [
  ...segments(model, range, lineId),
];
