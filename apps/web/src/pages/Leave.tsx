import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { isWeekend, leaveDays, toDay, toIso, type CapacityCalendar } from '@falcon/engine';
import type { LeaveFilter, LeavePage, LeaveView } from '@falcon/shared';
import { api, get, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { NameCell } from '../components/PeriodGrid.tsx';
import { Button, Dialog, Empty, ExportButton, Failed, Field, Form, Loading, Segments, saveChanges, useAttempt, useNotify } from '../components/ui.tsx';
import { date, dateRange, dayCount, monthName, plural } from '../format.ts';
import { countryField, unitFields } from './Capacity.tsx';

type Person = LeavePage['people'][number];
interface Entry { person: Person; leave: LeaveView }
type Open = { kind: 'book'; personId?: string; startDate?: string; endDate?: string } | { kind: 'leave'; entry: Entry } | { kind: 'day'; day: string };
type Span = 'month' | 'quarter' | 'year';
const MONTHS: Record<Span, number> = { month: 1, quarter: 3, year: 12 };
type CalendarOf = (person: { countryId: string | null } | null | undefined) => CapacityCalendar;
/** Each person follows their country's holidays and weekend, or the standard calendar. */
function calendarsOf(v: LeavePage): CalendarOf {
  const make = (id: string | null, weekend: number[]) => [id, { weekend, holidays: new Set(v.holidays.filter((h) => h.countryId === id).map((h) => toDay(h.date))) }] as const;
  const all = new Map([make(null, v.weekend), ...v.countries.map((c) => make(c.id, c.weekend))]);
  return (person) => all.get(person?.countryId ?? null) ?? all.get(null)!;
}
const countryOf = (v: LeavePage, id: string | null) => v.countries.find((c) => c.id === id)?.name;
/** The holidays of the people listed, by date. Says where, once anyone follows a country. */
function holidayNames(v: LeavePage): Map<string, string[]> {
  const used = new Set(v.people.map((p) => p.countryId)), named = Map.groupBy(v.holidays.filter((h) => !used.size || used.has(h.countryId)), (h) => h.date);
  return new Map([...named].map(([day, list]) => [day, [...Map.groupBy(list, (h) => h.name)].map(([name, same]) => { const places = same.map((h) => countryOf(v, h.countryId) ?? 'standard'); return used.size > 1 || places[0] !== 'standard' ? `${name} (${places.join(', ')})` : name; })]));
}
const partOf = (l: LeaveView) => (l.startDate === l.endDate ? (l.startHalf ? ', afternoon' : l.endHalf ? ', morning' : '') : `${l.startHalf ? ', from midday' : ''}${l.endHalf ? ', until midday' : ''}`);

export function Leave() {
  const filter = useSearch({ from: '/leave' });
  const navigate = useNavigate();
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['leave', query], queryFn: () => get<LeavePage>(`/leave?${query}`), placeholderData: keepPreviousData });
  const [open, setOpen] = useState<Open>();
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const v = view.data;
  const shape = filter.view ?? 'timeline', span: Span = shape === 'calendar' ? 'month' : filter.span ?? 'month';
  const go = (change: Partial<LeaveFilter>) => navigate({ to: '/leave', search: { ...filter, ...change } });
  const step = (n: number) => { const [y, m] = [Number(v.from.slice(0, 4)), Number(v.from.slice(5, 7)) - 1]; go({ on: new Date(Date.UTC(y, m + n * MONTHS[span], 1)).toISOString().slice(0, 10) }); };
  const title = span === 'year' ? v.from.slice(0, 4) : span === 'quarter' ? `${monthName(v.from.slice(0, 7))} to ${monthName(v.to.slice(0, 7))} ${v.to.slice(0, 4)}` : `${monthName(v.from.slice(0, 7), 'long')} ${v.from.slice(0, 4)}`;
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); close(); notify({ message }); };
  const pick = (entry: Entry) => setOpen({ kind: 'leave', entry });
  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-6 pt-5">
        <div className="min-w-0 max-sm:flex-1"><h1>Leave</h1><p className="text-quiet">{v.awayToday ? <strong className="font-semibold text-ink">{plural(v.awayToday, 'person', 'people')} away today</strong> : 'Nobody is away today'}{v.awayThisWeek > v.awayToday && `, ${v.awayThisWeek} at some point this week`}.
          {!v.me && ' Your login is not linked to you in the people directory, so you cannot book your own leave yet.'}</p></div>
        <div className="flex gap-2"><ExportButton path={`/leave?${query}`} />{v.canBook && <Button variant="main" onClick={() => setOpen({ kind: 'book' })}>Book leave</Button>}</div>
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3 px-6 pt-3 pb-4">
        <Segments label="View" value={shape} options={[['timeline', 'Timeline'], ['calendar', 'Calendar'], ['list', 'List']] as const} onChange={(x: 'timeline' | 'calendar' | 'list') => go({ view: x === 'timeline' ? undefined : x })} />
        {shape !== 'list' && <div className="flex flex-wrap items-center gap-2">
          <Button className="px-2.5!" aria-label={`Previous ${span}`} onClick={() => step(-1)}>‹</Button><Button className="px-2.5!" aria-label={`Next ${span}`} onClick={() => step(1)}>›</Button>
          <h2 aria-live="polite" className="min-w-36">{title}</h2>{(v.today < v.from || v.today > v.to) && <Button variant="quiet" onClick={() => go({ on: undefined })}>Today</Button>}
          {shape === 'timeline' && <Segments label="Show" value={span} options={[['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']] as const} onChange={(x: Span) => go({ span: x === 'month' ? undefined : x })} />}</div>}
        <FilterBar filter={filter} keep={['view', 'span', 'on', ...(shape === 'list' ? [] : ['when', 'dates', 'from', 'to'])]} fields={[
          ...(shape === 'list' ? [{ key: 'when', label: 'When', all: 'Now and later', options: [{ value: 'past', label: 'Past' }, { value: 'all', label: 'All' }] }, { key: 'dates', label: 'Between', type: 'dates' as const }] : []),
          { key: 'show', label: 'Show', all: 'Everyone', options: [...(shape === 'timeline' ? [{ value: 'away', label: 'People with leave' }] : []), ...(v.me ? [{ value: 'mine', label: 'Only me' }] : [])] }, { key: 'q', label: 'Person', type: 'search' }, ...unitFields(v.units, true),
          ...(v.canManage ? [{ key: 'leaveType', label: 'Leave type', many: true, more: true, options: v.types.map((t) => ({ value: t.id, label: t.name })) }] : []), ...(v.locations.length ? [{ key: 'location', label: 'Location', many: true, more: true, options: v.locations }] : []), ...countryField(v.countries, true)]} />
      </div>
      {!v.people.length && shape !== 'calendar' ? <div className="border-t border-line bg-surface px-6"><Empty title={shape === 'list' ? 'No leave to show' : 'Nobody matches these filters'}>{shape === 'list' ? 'Change the dates or filters to see more.' : 'Change or clear the filters to see more.'}</Empty></div>
        : <div className={`flex min-h-0 flex-1 flex-col ${view.isPlaceholderData ? 'stale' : ''}`}>
          {shape === 'timeline' ? <Timeline v={v} span={span} pick={pick} book={(personId, startDate, endDate) => setOpen({ kind: 'book', personId, startDate, endDate })} /> : shape === 'calendar' ? <Calendar v={v} pick={(day) => setOpen({ kind: 'day', day })} /> : <List v={v} pick={pick} />}</div>}
      {open?.kind === 'book' && <LeaveDialog v={v} {...open} onClose={close} onDone={done} />}
      {open?.kind === 'leave' && (open.entry.leave.canEdit ? <LeaveDialog v={v} entry={open.entry} onClose={close} onDone={done} /> : <Dialog title={open.entry.person.name} description={dateRange(open.entry.leave.startDate, open.entry.leave.endDate) + partOf(open.entry.leave)} onClose={close}>
        <p>{plural(open.entry.leave.days, 'working day')}{open.entry.leave.detail && `, ${open.entry.leave.detail.type}`}</p>{open.entry.leave.detail?.note && <p className="mt-1">{open.entry.leave.detail.note}</p>}
        {open.entry.person.mine && <p className="mt-4 text-quiet">This has started, so only someone who manages leave can change it.</p>}</Dialog>)}
      {open?.kind === 'day' && <Dialog title={new Date(`${open.day}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })} description={holidayNames(v).get(open.day)?.join(', ')} onClose={close}>
        <ul>{awayOn(v, open.day).map((e) => <li key={e.leave.id} className="border-b border-line py-2"><span className="font-medium">{e.person.name}</span><span className="block text-quiet">{dateRange(e.leave.startDate, e.leave.endDate)}{partOf(e.leave)}{e.leave.detail && `, ${e.leave.detail.type}`}</span></li>)}</ul>
        {!awayOn(v, open.day).length && <p className="text-quiet">Nobody is away.</p>}
        {v.canBook && <Button className="mt-4" onClick={() => setOpen({ kind: 'book', startDate: open.day })}>Book leave from this day</Button>}</Dialog>}
    </main>
  );
}
const awayOn = (v: LeavePage, day: string, of: CalendarOf = calendarsOf(v)): Entry[] => v.people.flatMap((person) => person.leave.filter((l) => l.startDate <= day && l.endDate >= day && leaveDays(of(person), l, toDay(day), toDay(day)) > 0).map((leave) => ({ person, leave })));

const WIDTH: Record<Span, number> = { month: 34, quarter: 12, year: 3.4 };
function Timeline({ v, span, pick, book }: { v: LeavePage; span: Span; pick: (e: Entry) => void; book: (personId: string, from: string, to: string) => void }) {
  const [first, last, px] = [toDay(v.from), toDay(v.to), WIDTH[span]], of = useMemo(() => calendarsOf(v), [v]);
  const days = Array.from({ length: last - first + 1 }, (_, i) => first + i), width = days.length * px;
  const x = (day: number) => (day - first) * px;
  // Days off are one background for each calendar rather than elements in every row, so a long list stays quick to draw.
  const shades = new Map<CapacityCalendar, string>();
  const isOff = (calendar: CapacityCalendar, d: number) => calendar.holidays.has(d) || (span !== 'year' && isWeekend(calendar, d));
  for (const calendar of new Set(v.people.map(of))) {
    const off = days.filter((d) => isOff(calendar, d));
    if (off.length) shades.set(calendar, `linear-gradient(to right, ${off.flatMap((d) => [`transparent ${x(d)}px`, `var(--raised) ${x(d)}px`, `var(--raised) ${x(d) + px}px`, `transparent ${x(d) + px}px`]).join(', ')})`);
  }
  const everyoneOff = (d: number) => [...new Set(v.people.map(of))].every((calendar) => isOff(calendar, d));
  const offDays = span === 'month' ? new Set(days.filter(everyoneOff)) : undefined;
  const months = days.filter((d) => toIso(d).endsWith('-01'));
  const today = toDay(v.today);
  const names = holidayNames(v);
  // On a narrow screen, start at today rather than at the first of the month.
  const box = useRef<HTMLDivElement>(null);
  /** The days being drawn with a mouse or pen. A finger scrolls, and taps one day. */
  const [drawing, setDrawing] = useState<{ person: string; from: number; to: number }>(), touch = useRef(false);
  const drawn = drawing && [Math.min(drawing.from, drawing.to), Math.max(drawing.from, drawing.to)] as const;
  const dayUnder = (e: MouseEvent<HTMLElement>) => Math.min(last, Math.max(first, first + Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left) / px)));
  useEffect(() => { if (box.current) box.current.scrollLeft = today >= first && today <= last ? Math.max(0, x(today) - 2 * px) : 0; }, [v.from, v.to]);
  return (
    <div ref={box} tabIndex={0} role="region" aria-label="Leave timeline" className="grid-rows relative min-h-0 flex-1 overflow-auto border-t border-line bg-surface max-sm:min-h-[70vh]">
      <table className="w-max border-separate border-spacing-0">
        <thead><tr>
          <th className="sticky top-0 left-0 z-30 w-(--person) border-b border-line bg-surface pb-1.5 pl-6 text-left align-bottom font-medium text-quiet">Person</th>
          <th className="sticky top-0 z-20 border-b border-line bg-surface p-0 text-left font-normal text-quiet" style={{ width, minWidth: width }}>
            <span className="sr-only">Leave from {date(v.from)} to {date(v.to)}</span>
            {v.sprints.length > 0 && <span aria-hidden className="relative block h-6 text-[12px]">{v.sprints.map((s) => { const [a, b] = [Math.max(first, toDay(s.startDate)), Math.min(last, toDay(s.endDate))]; return <span key={s.id} title={`${s.name}, ${dateRange(s.startDate, s.endDate)}`} className="absolute inset-y-1 truncate rounded-[3px] bg-bar/45 px-1 leading-4 text-ink" style={{ left: x(a), width: (b - a + 1) * px - 2 }}>{(b - a + 1) * px > 52 && s.name}</span>; })}</span>}
            <span aria-hidden className={`relative block ${span === 'month' ? 'h-9' : 'h-7'}`}>
              {span === 'month' ? days.map((d) => <span key={d} title={names.get(toIso(d))?.join(', ')} className={`absolute top-0 grid h-full content-center text-center text-[12px] leading-[14px] ${d === today ? 'font-semibold text-ink' : ''} ${offDays?.has(d) ? 'bg-raised' : ''}`} style={{ left: x(d), width: px }}><span>{new Date(d * 86_400_000).toLocaleDateString(undefined, { weekday: 'narrow', timeZone: 'UTC' })}</span><span>{Number(toIso(d).slice(8))}</span></span>)
                : months.map((d) => <span key={d} className="absolute top-0 h-full border-l border-line pt-1 pl-1.5 text-[13px]" style={{ left: x(d) }}>{monthName(toIso(d).slice(0, 7))}</span>)}</span>
          </th></tr></thead>
        <tbody>{v.people.map((p) => <tr key={p.id}>
          <NameCell className="h-11 pl-6 leading-tight"><span className="block truncate font-medium">{p.name}{p.mine && <span className="font-normal text-quiet"> (you)</span>}</span>{(p.teams || p.countryId) && <span className="block truncate text-[13px] text-quiet">{[p.teams, countryOf(v, p.countryId)].filter(Boolean).join(', ')}</span>}</NameCell>
          <td className={`relative h-11 border-b border-line p-0 ${v.canManage || (v.canBook && p.mine) ? 'cursor-cell' : ''}`} style={{ backgroundImage: shades.get(of(p)), minWidth: width }}
            onPointerDown={(e) => { touch.current = e.pointerType === 'touch'; if (touch.current || e.button !== 0 || e.target !== e.currentTarget || !(v.canManage || (v.canBook && p.mine))) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); const day = dayUnder(e); setDrawing({ person: p.id, from: day, to: day }); }}
            onPointerMove={(e) => { if (drawing) setDrawing({ ...drawing, to: dayUnder(e) }); }} onPointerCancel={() => setDrawing(undefined)}
            onPointerUp={() => { if (drawn) { setDrawing(undefined); book(p.id, toIso(drawn[0]), toIso(drawn[1])); } }}
            onClick={(e) => { if (touch.current && e.target === e.currentTarget && (v.canManage || (v.canBook && p.mine))) { const day = toIso(dayUnder(e)); book(p.id, day, day); } }}>
            {drawn && drawing.person === p.id && <span aria-hidden className="pointer-events-none absolute top-2.5 z-[1] h-6 rounded-[4px] border border-dashed border-leave bg-leave/20 px-1.5 text-[13px] leading-[22px] whitespace-nowrap" style={{ left: x(drawn[0]), width: (drawn[1] - drawn[0] + 1) * px }}>{drawn[1] > drawn[0] && dateRange(toIso(drawn[0]), toIso(drawn[1]))}</span>}
            {span !== 'month' && months.map((d) => <span key={d} aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-line" style={{ left: x(d) }} />)}
            {today >= first && today <= last && <span aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 bg-eye" style={{ left: x(today) }} />}
            {p.leave.map((l) => { const [a, b] = [Math.max(first, toDay(l.startDate) + (l.startHalf ? 0.5 : 0)), Math.min(last + 1, toDay(l.endDate) + (l.endHalf ? 0.5 : 1))], w = (b - a) * px, text = l.detail?.type ?? 'Away'; return (
              <button key={l.id} type="button" onClick={() => pick({ person: p, leave: l })} title={`${text}, ${dateRange(l.startDate, l.endDate)}${partOf(l)}`} aria-label={`${p.name}, ${text}, ${dateRange(l.startDate, l.endDate)}${partOf(l)}, ${plural(l.days, 'working day')}`}
                className="glide absolute top-2.5 h-6 truncate rounded-[4px] border-l-[3px] border-leave bg-leave/30 px-1.5 text-left text-[13px] leading-6 hover:bg-leave/45" style={{ left: x(a), width: Math.max(w - 1, 5), ...(w < 22 && { padding: 0 }) }}>{w > 36 && text}</button>); })}
          </td></tr>)}</tbody>
      </table>
    </div>
  );
}

function Calendar({ v, pick }: { v: LeavePage; pick: (day: string) => void }) {
  const [first, last] = [toDay(v.from), toDay(v.to)];
  const start = first - ((first + 3) % 7); // Weeks start on Monday.
  const days = Array.from({ length: Math.ceil((last - start + 1) / 7) * 7 }, (_, i) => start + i);
  const names = holidayNames(v), of = calendarsOf(v), calendars = v.people.length ? [...new Set(v.people.map(of))] : [of(null)];
  return (
    <div className="border-t border-line bg-surface">
      <div aria-hidden className="grid grid-cols-7 border-b border-line text-quiet">{days.slice(0, 7).map((d) => <span key={d} className="px-2 py-1.5">{new Date(d * 86_400_000).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' })}</span>)}</div>
      <ol className="grid grid-cols-7">{days.map((d) => { const iso = toIso(d), inside = d >= first && d <= last, holidays = names.get(iso) ?? [], away = inside ? awayOn(v, iso, of) : []; return (
        <li key={d} className={`min-h-28 border-r border-b border-line max-sm:min-h-16 ${!inside || calendars.every((c) => c.holidays.has(d) || isWeekend(c, d)) ? 'bg-raised' : ''}`}>
          {inside && <button type="button" onClick={() => pick(iso)} className="grid h-full w-full content-start gap-0.5 p-2 text-left hover:bg-raised">
            <span className={`justify-self-start ${iso === v.today ? 'border-b-2 border-eye font-semibold' : 'text-quiet'}`}>{Number(iso.slice(8))}<span className="sr-only"> {monthName(iso.slice(0, 7), 'long')}</span></span>
            {away.length > 0 && <span className="sr-only max-sm:hidden">{away.length} away</span>}
            {holidays.map((h) => <span key={h} title={h} className="truncate text-[13px] text-quiet">{h}</span>)}
            {away.length > 0 && <span className="text-[13px] sm:hidden">{away.length} away</span>}
            {away.slice(0, 3).map((e) => <span key={e.leave.id} className="truncate rounded-[3px] border-l-[3px] border-leave bg-leave/30 px-1 text-[13px] leading-5 max-sm:hidden">{e.person.name}</span>)}
            {away.length > 3 && <span className="text-[13px] text-quiet max-sm:hidden">{away.length - 3} more</span>}
          </button>}</li>); })}</ol>
    </div>
  );
}

function List({ v, pick }: { v: LeavePage; pick: (e: Entry) => void }) {
  const entries = v.people.flatMap((person) => person.leave.map((leave) => ({ person, leave }))).sort((a, b) => a.leave.startDate.localeCompare(b.leave.startDate));
  const detail = entries.some((e) => e.leave.detail);
  return (
    <div className="relative overflow-x-auto border-t border-line bg-surface"><table className="table [&_td:first-child]:pl-6 [&_th:first-child]:pl-6">
      <thead><tr><th>Person</th><th>Dates</th><th className="num">Working days</th>{detail && <><th>Type</th><th>Note</th></>}<th><span className="sr-only">Actions</span></th></tr></thead>
      <tbody>{entries.map((e) => <tr key={e.leave.id}><td className="font-medium">{e.person.name}{e.person.teams && <span className="block text-[13px] font-normal text-quiet">{e.person.teams}</span>}</td><td className="whitespace-nowrap">{dateRange(e.leave.startDate, e.leave.endDate)}{partOf(e.leave)}</td><td className="num">{dayCount(e.leave.days)}</td>
        {detail && <><td>{e.leave.detail?.type}</td><td className="max-w-[36ch]">{e.leave.detail?.note}</td></>}<td className="num">{e.leave.canEdit && <button type="button" className="text-slate underline underline-offset-3" aria-label={`Edit leave for ${e.person.name}, ${dateRange(e.leave.startDate, e.leave.endDate)}`} onClick={() => pick(e)}>Edit</button>}</td></tr>)}</tbody></table></div>
  );
}

export function LeaveDialog({ v, entry, personId, startDate = '', endDate = startDate, onClose, onDone }: { v: LeavePage; entry?: Entry; personId?: string; startDate?: string; endDate?: string; onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const l = entry?.leave;
  const [from, setFrom] = useState(l?.startDate ?? startDate), [to, setTo] = useState(l?.endDate ?? endDate);
  const [startHalf, setStartHalf] = useState(l?.startHalf ?? false), [endHalf, setEndHalf] = useState(l?.endHalf ?? false);
  const attempt = useAttempt();
  const [deleting, setDeleting] = useState(false);
  const [who, setWho] = useState(personId ?? v.me?.id ?? '');
  const person = entry?.person ?? v.everyone.find((p) => p.id === who) ?? v.me, country = countryOf(v, person?.countryId ?? null);
  const one = !!from && from === to, ready = !!from && !!to && to >= from && toDay(to) - toDay(from) < 1500;
  const days = ready && !(one && startHalf && endHalf) ? leaveDays(calendarsOf(v)(person), { startDate: from, endDate: to, startHalf, endHalf }) : undefined;
  const type = l?.detail?.typeId ?? v.types.find((t) => t.name === 'Annual leave')?.id ?? v.types[0]?.id;
  const min = !v.canManage && !v.pastLeaveOpen ? v.today : undefined;
  return (
    <Dialog title={entry ? `Leave for ${entry.person.name}` : 'Book leave'} onClose={onClose}>
      <Form submit={entry ? 'Save leave' : 'Book leave'} onCancel={onClose} action={async (f) => {
        const values = { typeId: f.typeId, startDate: from, endDate: to, startHalf, endHalf, note: f.note };
        if (entry) await saveChanges(`/leave/${l!.id}`, { ...l, ...l!.detail }, values); else await api('POST', '/leave', { ...values, ...(f.personId && { personId: f.personId }) });
        await onDone(entry ? 'Leave saved' : 'Leave booked');
      }}>
        {!entry && v.canManage && <Field label="Person" name="personId" defaultValue={who} onChange={(e) => setWho(e.target.value)}><option value="">Choose a person</option>{v.everyone.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field>}
        <Field label="Type" name="typeId" defaultValue={type} hint="Only you and people who manage leave can see the type and note.">{v.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Field>
        <div className="grid grid-cols-2 gap-4"><Field label="First day" name="startDate" type="date" min={min} value={from} onChange={(e) => { setFrom(e.target.value); if (!to || to < e.target.value) setTo(e.target.value); }} /><Field label="Last day" name="endDate" type="date" min={from || min} value={to} onChange={(e) => setTo(e.target.value)} /></div>
        {one ? <label className="grid gap-1 font-medium">How much of the day<select className="control font-normal" value={startHalf ? 'afternoon' : endHalf ? 'morning' : 'day'} onChange={(e) => { setStartHalf(e.target.value === 'afternoon'); setEndHalf(e.target.value === 'morning'); }}><option value="day">Whole day</option><option value="morning">Morning only</option><option value="afternoon">Afternoon only</option></select></label>
          : <div className="flex flex-wrap gap-x-6 gap-y-2"><label className="flex items-center gap-2"><input type="checkbox" checked={startHalf} onChange={(e) => setStartHalf(e.target.checked)} className="size-4 accent-(--slate)" />Starts at midday</label><label className="flex items-center gap-2"><input type="checkbox" checked={endHalf} onChange={(e) => setEndHalf(e.target.checked)} className="size-4 accent-(--slate)" />Ends at midday</label></div>}
        <Field label="Note" name="note" defaultValue={l?.detail?.note} hint="Optional" maxLength={200} />
        {days !== undefined && <p aria-live="polite" className={days ? 'font-medium' : 'text-bad'}>{days ? plural(days, 'working day') : 'No working days in these dates'}{country && ` in ${country}`}</p>}
        {entry && (deleting ? <div className="flex flex-wrap items-center gap-2 rounded-[5px] bg-bad-soft px-3 py-2"><span className="flex-1 text-bad">Cancel this leave?</span><Button onClick={() => setDeleting(false)}>Keep it</Button><Button variant="danger" className="border border-current" onClick={() => attempt(async () => { await api('DELETE', `/leave/${l!.id}`); await onDone('Leave cancelled'); })}>Cancel leave</Button></div>
          : <Button variant="danger" className="justify-self-start" onClick={() => setDeleting(true)}>Cancel this leave</Button>)}
      </Form>
    </Dialog>
  );
}
