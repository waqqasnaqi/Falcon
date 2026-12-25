import { useCallback, useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { DropdownMenu as M } from 'radix-ui';
import { fiscalYearBounds, periodsIn, toDay, toIso, type Grouping, type Period } from '@falcon/engine';
import type { DatePreset, DatesView } from '@falcon/shared';
import { get } from '../api.ts';
import { date, dateRange, daysIn, monthName } from '../format.ts';
import { Button } from './ui.tsx';

interface Whole { startDate: string; endDate: string }
type Option = string | { value: string; label: string };
export type Filter = Record<string, string | string[] | undefined>;
export interface FilterField { key: string; label: string; /** `dates` offers named ranges, or a first and last date. */ type?: 'search' | 'number' | 'date' | 'dates'; options?: readonly Option[]; /** Takes several values, and shows what matches any of them. */ many?: boolean; all?: string; /** Kept behind "More filters" until used. */ more?: boolean; /** Changes the view rather than what is included, so clearing filters leaves it. */ view?: boolean; /** Dates are chosen by financial year, quarter or month of this plan. */ plan?: Whole }
const DATE_KEYS = ['dates', 'from', 'to'];
const NAMES: Record<DatePreset, string> = { today: 'Today', 'this-month': 'This month', 'last-month': 'Last month', 'next-month': 'Next month', 'this-quarter': 'This quarter', 'last-quarter': 'Last quarter', 'next-quarter': 'Next quarter', 'this-year': 'This financial year', sprint: 'Current sprint', pi: 'Current PI' };
/** What the named date ranges mean today, and when the financial year starts. */
export const useDates = () => useQuery({ queryKey: ['dates'], queryFn: () => get<DatesView>('/dates'), staleTime: 300_000 }).data;
const known = (options: readonly Option[]) => options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
const isSet = (v: Filter[string]) => (Array.isArray(v) ? v.length > 0 : !!v);

/** The one filter bar used on every page. Filters live in the page address, so a view can be shared or bookmarked. */
export function FilterBar({ filter, fields, keep = [] }: { filter: Filter; fields: FilterField[]; /** Choices made elsewhere on the page, which are not filters. */ keep?: string[] }) {
  const navigate = useNavigate();
  /** On a phone the filters fold away, so the page starts with its content. */
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const views = [...keep, ...fields.filter((f) => f.view).map((f) => f.key)];
  const used = Object.entries(filter).filter(([k, v]) => isSet(v) && !views.includes(k)).map(([k]) => k);
  const dated = used.some((k) => DATE_KEYS.includes(k)), active = used.filter((k) => !DATE_KEYS.includes(k)).length + (dated ? 1 : 0);
  const extra = fields.some((f) => f.more);
  const expanded = more || fields.some((f) => f.more && (f.type === 'dates' ? dated : isSet(filter[f.key])));
  const set = useCallback((change: Filter) => navigate({
    to: '.', replace: true,
    search: ((old: Filter) => Object.fromEntries(Object.entries({ ...old, ...change }).filter(([, v]) => isSet(v)))) as never,
  }), [navigate]);
  const one = (key: string) => { const v = filter[key]; return Array.isArray(v) ? v[0] : v; };
  return (
    <search className={`flex flex-wrap items-end gap-2 ${open ? 'max-sm:w-full' : ''}`}>
      <Button className="sm:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>{active ? `Filters (${active})` : 'Filters'}</Button>
      <div className={`flex-wrap items-end gap-2 max-sm:w-full max-sm:grid-cols-2 sm:flex ${open ? 'max-sm:grid' : 'max-sm:hidden'}`}>
      {fields.filter((f) => !f.more || expanded).map((f) => (
        f.plan ? <PlanDates key={f.key} label={f.label} plan={f.plan} preset={one('dates') as DatePreset | undefined} from={one('from')} to={one('to')} onChange={set} />
          : f.type === 'dates' ? <Dates key={f.key} field={f} preset={one('dates')} from={one('from')} to={one('to')} onChange={set} />
          : f.options && f.many ? <Several key={f.key} field={f} value={[filter[f.key] ?? []].flat()} onChange={(v) => set({ [f.key]: v })} />
          : <label key={f.key} className="grid gap-1 text-[13px] text-quiet">{f.label}
            {f.options ? (
              <select className="control w-36! max-sm:w-full!" value={one(f.key) ?? ''} onChange={(e) => set({ [f.key]: e.target.value })}>
                <option value="">{f.all ?? 'All'}</option>
                {known(f.options).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            ) : f.type === 'date' ? <DateInput label={f.label} value={one(f.key)} onChange={(v) => set({ [f.key]: v })} /> : <SearchInput number={f.type === 'number'} value={one(f.key)} onChange={(v) => set({ [f.key]: v })} />}
          </label>
      ))}
      {extra && !expanded && <Button variant="quiet" onClick={() => setMore(true)}>More filters</Button>}
      </div>
      {active > 0 && <Button variant="quiet" onClick={() => set(Object.fromEntries(used.map((k) => [k, ''])))}>Clear filters</Button>}
    </search>
  );
}

/** Looks like the drop-downs beside it, but stays open while several values are ticked. */
function Several({ field: { label, options = [], all = 'All' }, value, onChange }: { field: FilterField; value: string[]; onChange: (v: string[]) => void }) {
  const list = known(options), id = useId();
  // A value that is no longer offered still narrows the page, so it has to be possible to see and untick it.
  const shown = [...list, ...value.filter((v) => !list.some((o) => o.value === v)).map((v) => ({ value: v, label: 'Not available any more' }))];
  const text = !value.length ? all : value.length === 1 ? shown.find((o) => o.value === value[0])!.label.trim() : `${value.length} chosen`;
  return (
    <div className="grid min-w-0 gap-1 text-[13px] text-quiet"><span id={id}>{label}</span>
      <M.Root>
        <M.Trigger aria-label={`${label}: ${text}`} className="control choice w-36! truncate text-left max-sm:w-full!">{text}</M.Trigger>
        <M.Portal><M.Content aria-label={label} align="start" sideOffset={4} className="z-50 max-h-[min(420px,var(--radix-dropdown-menu-content-available-height))] max-w-[340px] min-w-52 overflow-y-auto rounded-[6px] border border-line bg-surface p-1 shadow-panel">
          <M.Item disabled={!value.length} onSelect={() => onChange([])} className="rounded px-3 py-1.5 text-slate data-disabled:text-quiet data-highlighted:bg-raised">{all}</M.Item>
          <M.Separator className="my-1 h-px bg-line" />
          {shown.map((o) => { const on = value.includes(o.value); return (
            <M.CheckboxItem key={o.value} checked={on} textValue={o.label.trim()} onSelect={(e) => e.preventDefault()} onCheckedChange={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])} className="flex items-center gap-2.5 rounded px-3 py-1.5 data-highlighted:bg-raised">
              <span aria-hidden className={`grid size-4 shrink-0 place-items-center rounded-[3px] border ${on ? 'border-slate bg-slate text-on-slate' : 'border-quiet'}`}>{on && <svg width="10" height="8" viewBox="0 0 10 8"><path d="m1 4 2.5 2.5L9 1" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>}</span>
              <span className="truncate">{o.label}</span></M.CheckboxItem>); })}
        </M.Content></M.Portal>
      </M.Root>
    </div>
  );
}

/** Named ranges first, because most questions are about this quarter or next month. Exact dates are one choice away. */
function Dates({ field: { label, all = 'Any' }, preset, from, to, onChange }: { field: FilterField; preset: string | undefined; from: string | undefined; to: string | undefined; onChange: (change: Filter) => void }) {
  const ranges = useDates()?.ranges ?? [];
  const [custom, setCustom] = useState(false);
  const exact = custom || !!from || !!to, value = exact ? 'custom' : preset ?? '';
  // Clearing the filters elsewhere also puts this back, but emptying one date does not take the boxes away.
  useEffect(() => { if (preset) setCustom(false); }, [preset]);
  const choose = (next: string) => {
    if (next === 'custom') { const now = ranges.find((r) => r.key === preset); setCustom(true); onChange({ dates: '', ...(now && { from: now.from, to: now.to }) }); }
    else { setCustom(false); onChange({ dates: next, from: '', to: '' }); }
  };
  const end = (key: 'from' | 'to', name: string, v: string | undefined) => <label className="grid gap-1 text-[13px] text-quiet">{name}
    <DateInput label={name} value={v} onChange={(x) => { setCustom(true); onChange({ [key]: x }); }} /></label>;
  return <>
    <label className="grid gap-1 text-[13px] text-quiet">{label}
      <select className="control w-44! max-sm:w-full!" value={value} onChange={(e) => choose(e.target.value)}>
        <option value="">{all}</option>
        {ranges.map((r) => <option key={r.key} value={r.key}>{NAMES[r.key]}, {dateRange(r.from, r.to)}</option>)}
        {preset && !ranges.some((r) => r.key === preset) && <option value={preset}>{NAMES[preset as DatePreset]}, none today</option>}
        <option value="custom">Choose dates</option>
      </select></label>
    {exact && <>{end('from', 'From', from)}{end('to', 'To', to)}</>}
  </>;
}

/** A plan is read by financial year. Choosing one offers its quarters and months beside it. */
function PlanDates({ label, plan, preset, from, to, onChange }: { label: string; plan: Whole; preset: DatePreset | undefined; from: string | undefined; to: string | undefined; onChange: (change: Filter) => void }) {
  const dates = useDates();
  if (!dates) return <label className="grid gap-1 text-[13px] text-quiet">{label}<select disabled className="control w-36! max-sm:w-full!"><option>{preset || from || to ? 'Loading' : 'Whole plan'}</option></select></label>;
  const { startMonth } = dates, bounds = (day: string) => fiscalYearBounds(toDay(day), startMonth);
  const [first, last] = [toIso(bounds(plan.startDate).first), toIso(bounds(plan.endDate).last)];
  const meets = (p: { from: string; to: string }) => p.to >= plan.startDate && p.from <= plan.endDate;
  const split = (by: Grouping) => periodsIn(first, last, by, startMonth).filter(meets);
  const years = split('year'), quarters = split('quarter'), months = split('month');
  // Pages that work in whole months keep only the month in the address.
  const start = from?.length === 7 ? `${from}-01` : from, end = to?.length === 7 ? `${to}-${daysIn(to)}` : to;
  const same = (p: Period) => p.from === start && p.to === end;
  const part = [...quarters, ...months].find(same), year = years.find((y) => same(y) || (part && part.from >= y.from && part.to <= y.to));
  const now = dates.ranges.filter((r) => r.key === preset || (['this-month', 'this-quarter', 'this-year'].includes(r.key) && meets(r)));
  const other = start || end ? (start && end ? dateRange(start, end) : start ? `From ${date(start)}` : `Until ${date(end!)}`) : undefined;
  const choose = (p?: Period) => onChange({ dates: '', from: p?.from, to: p?.to });
  const inYear = (p: Period) => !!year && p.from >= year.from && p.to <= year.to;
  return <>
    <label className="grid gap-1 text-[13px] text-quiet">{label}
      <select className="control w-36! max-sm:w-full!" value={other ? year?.key ?? 'other' : preset ?? ''} onChange={(e) => { const y = years.find((x) => x.key === e.target.value); if (y) choose(y); else onChange({ dates: e.target.value, from: '', to: '' }); }}>
        <option value="">Whole plan</option>
        {other && !year && <option value="other">{other}</option>}
        <optgroup label="Financial years">{years.map((y) => <option key={y.key} value={y.key}>{y.label}</option>)}</optgroup>
        {now.length > 0 && <optgroup label="Now">{now.map((r) => <option key={r.key} value={r.key}>{NAMES[r.key]}, {dateRange(r.from, r.to)}</option>)}</optgroup>}
        {preset && !now.some((r) => r.key === preset) && <option value={preset}>{NAMES[preset]}, none today</option>}
      </select></label>
    {year && <label className="grid gap-1 text-[13px] text-quiet">Quarter or month
      <select className="control w-40! max-sm:w-full!" value={part?.key ?? ''} onChange={(e) => choose([...quarters, ...months].find((p) => p.key === e.target.value) ?? year)}>
        <option value="">Whole year</option>
        <optgroup label="Quarters">{quarters.filter(inYear).map((q) => <option key={q.key} value={q.key}>{q.label}, {monthName(q.from.slice(0, 7))} to {monthName(q.to.slice(0, 7))}</option>)}</optgroup>
        <optgroup label="Months">{months.filter(inYear).map((m) => <option key={m.key} value={m.key}>{monthName(m.key, 'long')} {m.key.slice(0, 4)}</option>)}</optgroup>
      </select></label>}
  </>;
}

function SearchInput({ value = '', number = false, onChange }: { value?: string; number?: boolean; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (draft.trim() === value) return;
    const timer = setTimeout(() => onChange(draft.trim()), 250);
    return () => clearTimeout(timer);
  }, [draft]); // Only typing starts the timer; a refresh behind it must not.
  return <input type={number ? 'text' : 'search'} inputMode={number ? 'decimal' : undefined} className={`control ${number ? 'w-28!' : 'w-40!'} max-sm:w-full!`} value={draft} onChange={(e) => setDraft(e.target.value)} />;
}
/** Waits for a full year: browsers report a half-typed year as a valid date. */
function DateInput({ label, value = '', onChange }: { label: string; value?: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return <input type="date" aria-label={label} className="control w-36! max-sm:w-full!" value={draft} onChange={(e) => { setDraft(e.target.value); if (!e.target.value || e.target.value >= '1990') onChange(e.target.value); }} />;
}
