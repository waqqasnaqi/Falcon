/** Business dates are ISO strings outside the engine and whole day numbers inside it. */
export type IsoDate = string;

const MS_PER_DAY = 86_400_000;
export const toDay = (iso: IsoDate): number => Date.parse(`${iso}T00:00:00Z`) / MS_PER_DAY;
export const toIso = (day: number): IsoDate => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
/** 1 = Monday … 7 = Sunday. Day 0 (1970-01-01) was a Thursday. */
export const isoWeekday = (day: number): number => ((((day + 3) % 7) + 7) % 7) + 1;
export const monthKey = (day: number): string => toIso(day).slice(0, 7);

export function monthBounds(day: number): { first: number; last: number } {
  const d = new Date(day * MS_PER_DAY);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  return { first: Date.UTC(y, m, 1) / MS_PER_DAY, last: Date.UTC(y, m + 1, 0) / MS_PER_DAY };
}

export function fiscalYearBounds(day: number, startMonth: number): { first: number; last: number } {
  const d = new Date(day * MS_PER_DAY);
  const startYear = d.getUTCMonth() + 1 >= startMonth ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
  return {
    first: Date.UTC(startYear, startMonth - 1, 1) / MS_PER_DAY,
    last: Date.UTC(startYear + 1, startMonth - 1, 0) / MS_PER_DAY,
  };
}

/** Every month from one date to another, both included, as '2027-01'. */
export function monthsBetween(from: IsoDate, to: IsoDate): string[] {
  const months: string[] = [];
  for (let day = monthBounds(toDay(from)).first; day <= toDay(to); day = monthBounds(day).last + 1) months.push(monthKey(day));
  return months;
}

/** Counts working days in constant time using running totals over [from, to]. */
export class WorkCalendar {
  private readonly totals: Int32Array;
  constructor(
    private readonly from: number,
    private readonly to: number,
    weekend: readonly number[],
    holidays: readonly IsoDate[],
  ) {
    const off = new Set(holidays.map(toDay));
    const rest = new Set(weekend);
    this.totals = new Int32Array(to - from + 2);
    for (let i = 0; i <= to - from; i++) {
      const day = from + i;
      const works = !rest.has(isoWeekday(day)) && !off.has(day);
      this.totals[i + 1] = this.totals[i]! + (works ? 1 : 0);
    }
  }
  /** Working days between two dates, both included. */
  count(first: number, last: number): number {
    if (last < first) return 0;
    if (first < this.from || last > this.to) throw new RangeError('Date outside the calendar range');
    return this.totals[last - this.from + 1]! - this.totals[first - this.from]!;
  }
}
