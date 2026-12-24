import type { ReactNode } from 'react';
import type { PeriodView } from '@falcon/shared';
import type { FilterField } from './FilterBar.tsx';
import { date, localToday, monthName } from '../format.ts';

const time = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const DAY = 86_400_000;
const isDay = (p?: PeriodView) => !!p && p.label.length === 10 && p.label === p.from;
export const periodLabel = (p: PeriodView) => (/^\d{4}-\d\d$/.test(p.label) ? monthName(p.label) : isDay(p) ? new Date(time(p.from)).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', timeZone: 'UTC' }) : p.label);
const groupLabel = (p: PeriodView) => (isDay(p) ? `${monthName(p.group)} ${p.group.slice(0, 4)}` : p.group);
export const VIEW_BY: FilterField = { key: 'by', label: 'View by', all: 'Month', view: true, options: [{ value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Year' }] };

/** Where a date falls across the period columns, counted in columns. */
function place(periods: PeriodView[], iso: string, end = false): number {
  const at = time(iso) + (end ? DAY : 0);
  for (const [i, p] of periods.entries()) {
    const [from, to] = [time(p.from), time(p.to) + DAY];
    if (at <= from) return i;
    if (at < to) return i + (at - from) / (to - from);
  }
  return periods.length;
}

/** Names on the left, one column per period on the right. Rows are up to each page. */
export function PeriodGrid({ label, first, periods, stale, children, foot, total, columns = [] }: { label: string; first: string; /** Extra columns between the name and the periods. */ columns?: string[]; /** Adds a last column for each row's total. */ total?: boolean; periods: PeriodView[]; stale: boolean; children: ReactNode; foot?: ReactNode }) {
  const wide = periods.length && periods[0]!.label.startsWith('FY') ? 150 : periods[0]?.label.startsWith('Q') ? 112 : isDay(periods[0]) ? 68 : 88;
  const head = 'sticky top-0 z-20 border-b border-line bg-surface px-2 py-1.5 align-bottom font-medium text-quiet';
  return (
    <div tabIndex={0} role="region" aria-label={label} className={`relative min-h-0 flex-1 overflow-auto border-t border-line bg-surface max-sm:min-h-[70vh] ${stale ? 'opacity-60' : ''}`}>
      <table className="w-max border-separate border-spacing-0">
        <colgroup><col style={{ width: 'var(--person)' }} />{columns.map((c) => <col key={c} style={{ width: 100 }} />)}{periods.map((p) => <col key={p.key} style={{ width: wide }} />)}</colgroup>
        <thead><tr>
          <th className={`${head} left-0 z-30! w-(--person) pl-6! text-left`}>{first}</th>
          {columns.map((c) => <th key={c} className={`${head} text-right`} style={{ minWidth: 100 }}>{c}</th>)}
          {periods.map((p, i) => <th key={p.key} className={`${head} border-l text-right`} style={{ minWidth: wide }} title={`${date(p.from)} to ${date(p.to)}`}>
            <span className="block text-[12px] font-normal whitespace-nowrap">{p.group && p.group !== periods[i - 1]?.group ? groupLabel(p) : '\u00a0'}</span>{periodLabel(p)}{p.partial && <span className="font-normal"> part</span>}</th>)}
          {total && <th className={`${head} border-l text-right`} style={{ minWidth: 88 }}>Total</th>}
        </tr></thead>
        <tbody>{children}</tbody>
        {foot && <tfoot>{foot}</tfoot>}
      </table>
    </div>
  );
}
export const NameCell = ({ children, className = '' }: { children: ReactNode; className?: string }) =>
  <th scope="row" className={`sticky left-0 z-10 w-(--person) max-w-(--person) border-b border-line bg-surface pr-2 text-left font-normal ${className}`}>{children}</th>;

/** One dated stretch of work, drawn across the periods it covers. `over` marks periods where the person is above 100%. */
export function BarRow({ periods, startDate, endDate, label, over = [], muted }: { periods: PeriodView[]; startDate: string; endDate: string; label: string; over?: number[]; muted?: boolean }) {
  const n = periods.length;
  const [from, to] = [place(periods, startDate), place(periods, endDate, true)];
  const today = localToday();
  const now = n && today >= periods[0]!.from && today <= periods[n - 1]!.to ? place(periods, today) : undefined;
  const share = (v: number) => `${(v / n) * 100}%`;
  return (
    <td colSpan={n} className="relative h-10 border-b border-line p-0" style={{ backgroundImage: 'linear-gradient(to right, var(--line) 1px, transparent 1px)', backgroundSize: `${100 / n}% 100%` }}>
      <span className="sr-only">{date(startDate)} to {date(endDate)}, {label}{over.map((v, i) => (v ? `, ${v}% in total in ${periodLabel(periods[i]!)}` : '')).join('')}</span>
      {now !== undefined && <span aria-hidden className="absolute inset-y-0 w-0.5 bg-eye" style={{ left: share(now) }} />}
      <span aria-hidden className={`absolute top-2 flex h-6 items-center overflow-clip rounded-[4px] ${muted ? 'border border-dashed border-quiet' : 'bg-bar/45'}`} style={{ left: share(from), width: share(Math.max(to - from, 0.04)) }}>
        <span className="sticky left-(--person) px-2 text-[13px] whitespace-nowrap">{label}</span>
      </span>
      {over.map((v, i) => v > 0 && <span key={i} aria-hidden className="absolute top-2 flex h-6 items-center justify-end rounded-[4px] bg-bad-soft px-1.5 text-[13px] font-semibold text-bad" style={{ left: share(Math.max(i, from)), width: share(Math.min(i + 1, to) - Math.max(i, from)) }}>{Math.min(i + 1, to) - Math.max(i, from) > 0.5 && `${v}%`}</span>)}
    </td>
  );
}
