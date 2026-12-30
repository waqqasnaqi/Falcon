import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as Pointer, type Ref, type RefObject } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Link } from '@tanstack/react-router';
import { Popover as P } from 'radix-ui';
import { periodsIn, type Period } from '@falcon/engine';
import { LINE_STATUSES, type Costs, type LineField, type LineView, type ProjectView } from '@falcon/shared';
import { api } from '../api.ts';
import { date, dateRange, daysIn, localToday, money, moneyExact, monthName, number, plural } from '../format.ts';
import { addDays, arrow, chain, dayAt, daysBetween, lengthOf, partOf, pull, usualDates, xOf, type Dates, type Edge, type Grip } from '../timeline.ts';
import { Dependencies, type DependencyTools } from './Dependencies.tsx';
import { EditCell } from './EditCell.tsx';
import { RowMenu, StatusDot, statusColour, type MenuItem } from './ui.tsx';

export interface GridActions extends DependencyTools {
  save: (line: LineView, field: LineField, to: string) => Promise<boolean>;
  /** Asks first. Resolves once the person has decided and the page is up to date. */
  move: (line: LineView, to: Dates) => Promise<boolean>;
  link: (from: string, to: string) => void;
  /** Puts a line above another, or last in a workstream. */
  place: (line: LineView, workstream: string, before: string | null) => Promise<boolean>;
  add: (line: { name: string; workstream: string } & Dates) => Promise<boolean>;
  open: (id: string) => void;
  menu: (line: LineView) => MenuItem[];
}
export interface GridView { columns: 'all' | 'timeline'; /** Quarters and years are those of the financial year. */ by: 'month' | 'quarter' | 'year'; /** 1 fits the page. */ zoom: number; /** Within each workstream. Without it, lines are in the plan's own order. */ sort?: { by: SortBy; down: boolean } | undefined }
/** What the buttons above the grid can ask of it. */
export type SortBy = 'name' | 'status' | 'startDate' | 'endDate' | 'cost';
export interface GridHandle { zoom: (by: number) => void; showToday: () => void }
interface Props { ref: Ref<GridHandle>; onZoom: (by: number) => void; onSort: (sort: GridView['sort']) => void; data: ProjectView; canWrite: boolean; act: GridActions; stale: boolean; view: GridView; /** New lines can be typed in. Off while filters hide part of the plan. */ adding: boolean; chosen: ReadonlySet<string>; setChosen: (ids: ReadonlySet<string>) => void }

type Row = { kind: 'group'; name: string; lines: LineView[]; closed: boolean } | { kind: 'line'; line: LineView } | { kind: 'add'; stream: string } | { kind: 'stream' };
/** What the pointer is doing: pulling a bar, drawing a link, or drawing the dates of a new line. */
type Drag = { kind: 'bar'; id: string; dates: Dates; x: number; y: number; /** Let go, and waiting for an answer. */ asking?: boolean } | { kind: 'link'; id: string; x: number; y: number } | { kind: 'row'; id: string; x: number; y: number; /** The rows it would go between, counted from the top. */ gap: number } | { kind: 'draw'; stream: string; dates: Dates; x: number; y: number };

const ROW = 40, SMALL = 4;
const rowKey = (r: Row) => (r.kind === 'group' ? `g-${r.name}` : r.kind === 'line' ? r.line.id : r.kind === 'add' ? `a-${r.stream}` : 'stream');
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ORDER: Record<SortBy, (a: LineView, b: LineView) => number> = {
  name: (a, b) => a.name.localeCompare(b.name), startDate: (a, b) => a.startDate.localeCompare(b.startDate), endDate: (a, b) => a.endDate.localeCompare(b.endDate),
  status: (a, b) => (LINE_STATUSES as readonly string[]).indexOf(a.status) - (LINE_STATUSES as readonly string[]).indexOf(b.status), cost: (a, b) => Number(a.costs?.total ?? 0) - Number(b.costs?.total ?? 0),
};
/** Wider columns for longer periods, so a part of a year does not look as long as a whole one. */
const WIDTH = { month: { each: 80, least: 80 }, quarter: { each: 42, least: 90 }, year: { each: 15, least: 104 } };
const monthsIn = (p: Period) => (Number(p.to.slice(0, 4)) - Number(p.from.slice(0, 4))) * 12 + Number(p.to.slice(5, 7)) - Number(p.from.slice(5, 7)) + 1;
type Dated = Pick<Period, 'from' | 'to'>;
/** The last days of a month have no room for a number. */
const mondays = (p: Dated) => { const first = addDays(p.from, (8 - new Date(`${p.from}T00:00:00Z`).getUTCDay()) % 7); return [0, 7, 14, 21, 28].map((n) => addDays(first, n)).filter((d) => d <= addDays(p.to, -3)); };
/** What was spent in one column. Amounts are kept by month. */
const costIn = (costs: Costs | undefined, p: Dated) => {
  const amounts = Object.entries(costs?.months ?? {}).filter(([m]) => m >= p.from.slice(0, 7) && m <= p.to.slice(0, 7)).map(([, v]) => v);
  return amounts.length > 1 ? String(amounts.reduce((sum, v) => sum + Number(v), 0)) : amounts[0];
};

export function PlanGrid({ ref, onZoom, onSort, data, canWrite, act, stale, view, adding, chosen, setChosen }: Props) {
  const { months, startMonth, lines, costs, plan } = data;
  const scroller = useRef<HTMLDivElement>(null), table = useRef<HTMLTableElement>(null);
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  /** Workstreams typed in here that have no lines yet. */
  const [fresh, setFresh] = useState<string[]>([]);
  const [drag, setDrag] = useState<Drag>();
  const [draft, setDraft] = useState<{ stream: string; dates: Dates }>();
  const { sort } = view, today = localToday(), all = view.columns === 'all', live = canWrite && lines.every((l) => !l.archived);
  const usual = useMemo(() => usualDates(plan, today), [plan.startDate, plan.endDate, today]);

  const rows = useMemo<Row[]>(() => {
    const groups = Map.groupBy(sort ? lines.toSorted((a, b) => ORDER[sort.by](a, b) * (sort.down ? -1 : 1)) : lines, (l) => l.workstream);
    if (adding) for (const name of fresh) if (!groups.has(name)) groups.set(name, []);
    return [...[...groups].flatMap(([name, group]): Row[] => [
      { kind: 'group', name, lines: group, closed: closed.has(name) },
      ...(closed.has(name) ? [] : [...group.map((line): Row => ({ kind: 'line', line })), ...(adding ? [{ kind: 'add', stream: name } as const] : [])]),
    ]), ...(adding ? [{ kind: 'stream' } as const] : [])];
  }, [lines, fresh, closed, adding, sort]);
  const place = useMemo(() => new Map(rows.flatMap((r, i) => (r.kind === 'line' ? [[r.line.id, i] as const] : []))), [rows]);
  const periods = useMemo(() => (months.length ? periodsIn(`${months[0]}-01`, `${months.at(-1)}-${daysIn(months.at(-1)!)}`, view.by, startMonth) : []), [months, view.by, startMonth]);
  const peak = useMemo(() => Math.max(1, ...lines.flatMap((l) => periods.map((p) => Number(costIn(l.costs, p) ?? 0)))), [lines, periods]);
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 10 });
  const items = virtual.getVirtualItems();
  const before = items[0]?.start ?? 0, after = virtual.getTotalSize() - (items.at(-1)?.end ?? 0);

  // The columns are measured rather than assumed. They share the space that the table leaves, so only the timeline stretches.
  const [edges, setEdges] = useState<Edge[]>([]), [head, setHead] = useState(0), [room, setRoom] = useState(0);
  // In parts of a pixel, as a day can be under three pixels wide.
  const measure = () => { const zero = table.current!.getBoundingClientRect().left; return [...table.current!.querySelectorAll<HTMLElement>('th[data-period]')].map((th) => { const r = th.getBoundingClientRect(); return { from: th.dataset.from!, to: th.dataset.to!, left: r.left - zero, width: r.width }; }); };
  useLayoutEffect(() => {
    const read = () => { const next = measure(); setEdges((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next)); setHead(table.current!.tHead!.offsetHeight); setRoom(scroller.current!.clientWidth - (next[0]?.left ?? 0)); };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(table.current!); watch.observe(scroller.current!);
    return () => watch.disconnect();
  }, [periods, view.columns, !!costs]);
  // Rows slide to where they now belong, so it is clear what a sort, an edit or a closed workstream did.
  const placed = useRef<Map<string, number>>(undefined);
  useLayoutEffect(() => {
    const was = placed.current; placed.current = new Map(rows.map((r, i) => [rowKey(r), i]));
    if (!was || calm()) return;
    for (const tr of table.current!.querySelectorAll<HTMLElement>('tr[data-row]')) {
      const from = was.get(tr.dataset.row!), by = from === undefined ? 0 : Math.max(-10, Math.min(10, from - placed.current.get(tr.dataset.row!)!));
      if (by || from === undefined) tr.animate([from === undefined ? { opacity: 0 } : { transform: `translateY(${by * ROW}px)` }, {}], { duration: 300, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }
  }, [rows]);

  // The day under the pointer, or in the middle, stays where it is while the columns grow around it.
  const anchor = useRef<{ part: number; x: number }>(undefined);
  const timeline = () => { const all = measure(), first = all[0], last = all.at(-1); return { left: first?.left ?? 0, width: first && last ? last.left + last.width - first.left : 1 }; };
  const nameWidth = () => table.current!.querySelector<HTMLElement>('thead th')!.offsetWidth;
  const zoomAt = (by: number, x: number) => {
    const s = scroller.current!, t = timeline(), at = Math.max(x, t.left - s.scrollLeft);
    anchor.current = { part: (s.scrollLeft + at - t.left) / t.width, x: at };
    onZoom(by);
  };
  useLayoutEffect(() => {
    if (!anchor.current) return;
    const t = timeline(); scroller.current!.scrollLeft = t.left + anchor.current.part * t.width - anchor.current.x;
    anchor.current = undefined;
  }, [view.zoom]);
  useImperativeHandle(ref, () => ({
    zoom: (by) => zoomAt(by, (nameWidth() + scroller.current!.clientWidth) / 2),
    showToday: () => scroller.current!.scrollTo({ left: xOf(measure(), today) - (nameWidth() + scroller.current!.clientWidth) / 2, behavior: calm() ? 'auto' : 'smooth' }),
  }));
  // Pinching on a trackpad arrives as a wheel with Ctrl held. React listens passively, which could not stop the browser zooming.
  const wheel = useRef<(e: WheelEvent) => void>(undefined);
  wheel.current = (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomAt(Math.exp(-Math.max(-20, Math.min(20, e.deltaY)) / 100), e.clientX - scroller.current!.getBoundingClientRect().left);
  };
  useEffect(() => {
    const s = scroller.current!; let rest = 0;
    // Bars follow the fingers directly, and glide only when something else moves them.
    const on = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { s.dataset.zooming = ''; clearTimeout(rest); rest = window.setTimeout(() => delete s.dataset.zooming, 200); } wheel.current!(e); };
    s.addEventListener('wheel', on, { passive: false });
    return () => { clearTimeout(rest); s.removeEventListener('wheel', on); };
  }, []);

  /** As in a spreadsheet: Enter goes to the same cell of the next line, and in text so do the up and down arrows. */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const from = e.target as HTMLInputElement, tr = from.closest<HTMLElement>('tr[data-line]');
    const step = e.key === 'Enter' || (from.type === 'text' && e.key === 'ArrowDown') ? 1 : from.type === 'text' && e.key === 'ArrowUp' ? -1 : 0;
    if (!tr || !step || !from.matches('input.cell')) return;
    e.preventDefault();
    const all = [...table.current!.querySelectorAll<HTMLElement>('tr[data-line]')], next = all[all.indexOf(tr) + step]?.children[(from.closest('td, th') as HTMLTableCellElement).cellIndex]?.querySelector<HTMLInputElement>('input.cell');
    if (next) { next.focus(); next.select(); }
  };

  // Changing how much is shown keeps today, or the start of the plan, in sight.
  const shownBefore = useRef(view);
  useLayoutEffect(() => {
    if (shownBefore.current.by === view.by && shownBefore.current.columns === view.columns) return;
    shownBefore.current = view;
    const name = table.current!.querySelector<HTMLElement>('thead th')!.offsetWidth;
    scroller.current!.scrollLeft = !all ? Math.max(0, xOf(measure(), today) - name - 160) : 0;
  }, [view, all, today]);

  const choose = (ids: string[], on: boolean) => { const next = new Set(chosen); for (const id of ids) on ? next.add(id) : next.delete(id); setChosen(next); };
  const box = (label: string, ids: string[]) => canWrite && ids.length > 0 && <input type="checkbox" aria-label={label} checked={ids.every((id) => chosen.has(id))} onChange={(e) => choose(ids, e.target.checked)} className="size-4 shrink-0 accent-(--slate)" />;
  const focusNew = (stream: string) => requestAnimationFrame(() => table.current?.querySelector<HTMLInputElement>(`[data-new="${CSS.escape(stream)}"]`)?.focus());

  /** Bars are pulled with a mouse or pen. A finger scrolls instead, and dates can always be typed. */
  const onPointerDown = (e: Pointer<HTMLElement>) => {
    const target = e.target as HTMLElement, bar = target.closest<HTMLElement>('[data-bar]'), blank = target.closest<HTMLElement>('td[data-draw]'), handle = target.closest<HTMLElement>('[data-move]'), held = bar ?? handle;
    if (e.button !== 0 || (!held && !blank)) return;
    const line = held && lines.find((l) => l.id === held.closest<HTMLElement>('[data-line]')!.dataset.line);
    if (held && !line) return;
    const spot = (ev: { clientX: number; clientY: number }) => { const r = table.current!.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
    const from = spot(e), still = e.pointerType === 'touch' || !live, fromDay = dayAt(measure(), from.x);
    // A bar counts from the middle of the day it is held by, so it moves by the nearest whole days wherever that is.
    const nudge = line ? (xOf(measure(), fromDay) + xOf(measure(), fromDay, 'right')) / 2 - from.x : 0;
    if (e.pointerType !== 'touch') e.preventDefault();
    const grip = (target.dataset.grip ?? 'move') as Grip | 'link', stream = blank?.dataset.draw;
    let now: Drag | undefined, moved = false;
    const show = (d: Drag | undefined) => { now = d; setDrag(d); };
    const onMove = (ev: globalThis.PointerEvent) => {
      if (still) return;
      const box = scroller.current!.getBoundingClientRect(), left = box.left + table.current!.querySelector<HTMLElement>('thead th')!.offsetWidth;
      if (moved && handle) scroller.current!.scrollTop += ev.clientY > box.bottom - 70 ? 12 : ev.clientY < box.top + 70 ? -12 : 0;
      else if (moved) scroller.current!.scrollLeft += ev.clientX > box.right - 36 ? 14 : ev.clientX < left + 20 ? -14 : 0;
      const at = spot(ev);
      if (!moved && Math.hypot(at.x - from.x, at.y - from.y) < SMALL) return;
      moved = true;
      if (handle) { show({ kind: 'row', id: line!.id, ...at, gap: Math.max(1, Math.min(rows.length, Math.round((at.y - table.current!.tHead!.offsetHeight) / ROW))) }); return; }
      const day = dayAt(measure(), at.x + nudge);
      if (stream !== undefined) show({ kind: 'draw', stream, dates: day < fromDay ? { startDate: day < plan.startDate ? plan.startDate : day, endDate: fromDay } : { startDate: fromDay, endDate: day > plan.endDate ? plan.endDate : day }, ...at });
      else if (grip === 'link') show({ kind: 'link', id: line!.id, ...at });
      else show({ kind: 'bar', id: line!.id, dates: pull(line!, grip, daysBetween(fromDay, day), plan), ...at });
    };
    const stop = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', cancel); window.removeEventListener('keydown', onKey, true); };
    const cancel = () => { stop(); show(undefined); };
    const onKey = (ev: globalThis.KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancel(); } };
    const onUp = async (ev: globalThis.PointerEvent) => {
      stop();
      const done = now;
      if (!moved) { if (line && !handle && grip !== 'link') act.open(line.id); return; }
      if (done?.kind === 'draw') { setDraft({ stream: done.stream, dates: done.dates }); focusNew(done.stream); }
      if (done?.kind === 'link') { const to = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-line]')?.dataset.line; if (to && to !== done.id) act.link(done.id, to); }
      if (done?.kind === 'row') {
        const above = rows[done.gap - 1]!, below = rows[done.gap], next = below?.kind === 'line' ? below.line.id : null;
        const to = above.kind === 'group' ? above.name : above.kind === 'line' ? above.line.workstream : above.kind === 'add' ? above.stream : undefined;
        const still = to === line!.workstream && (next === line!.id || (!next && rows[place.get(line!.id)! + 1]?.kind !== 'line'));
        if (to !== undefined && !still) void act.place(line!, to, next);
      }
      // The bar waits in its new place while the person decides.
      if (done?.kind === 'bar' && (done.dates.startDate !== line!.startDate || done.dates.endDate !== line!.endDate)) { show({ ...done, asking: true }); await act.move(line!, done.dates); }
      setDrag(undefined);
    };
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', cancel); window.addEventListener('keydown', onKey, true);
  };

  const shownLine = (l: LineView): LineView => (drag?.kind === 'bar' && drag.id === l.id ? { ...l, ...drag.dates } : l);
  const widths = useMemo(() => {
    const usual = periods.map((p) => Math.max(WIDTH[view.by].least, monthsIn(p) * WIDTH[view.by].each)), total = usual.reduce((a, b) => a + b, 0);
    const wider = usual.map((w) => Math.floor((w * room) / total)), spare = room - wider.reduce((a, b) => a + b, 0);
    return (total >= room ? usual : wider.map((w, i) => (i ? w : w + spare))).map((w) => Math.round(w * view.zoom));
  }, [periods, view.by, view.zoom, room]);
  const weeks = view.by === 'month' && widths[0]! >= 150;
  const width = 1 + (all ? 5 + (costs ? 1 : 0) : 0) + periods.length;
  const top = 'sticky top-0 z-20 border-b border-line bg-surface px-2 py-1.5 text-left align-bottom font-medium text-quiet';
  const foot = 'sticky bottom-0 z-20 h-10 border-t border-line bg-surface px-2 text-right font-semibold';
  const name = 'sticky left-0 z-10 w-(--name) max-w-(--name) border-b border-line pl-6 text-left max-sm:pl-3';
  const heading = (by: SortBy, text: string, className = '') => <th aria-sort={sort?.by === by ? (sort.down ? 'descending' : 'ascending') : undefined} className={`${top} ${className}`}>
    <button type="button" title={`Sort by ${text.toLowerCase()}`} onClick={() => onSort(sort?.by !== by ? { by, down: false } : sort.down ? undefined : { by, down: true })} className={`rounded whitespace-nowrap hover:text-ink ${sort?.by === by ? 'text-ink' : ''}`}>{text}
      <svg aria-hidden viewBox="0 0 10 10" className={`ml-1 inline size-2.5 transition-transform ${sort?.by !== by ? 'opacity-0' : sort.down ? '' : 'rotate-180'}`}><path d="m1 3 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg></button></th>;
  return (
    <div ref={scroller} tabIndex={0} role="region" aria-label={`Project plan by ${view.by}`} onPointerDown={onPointerDown} onKeyDown={onKeyDown} className={`grid-rows relative min-h-0 flex-1 overflow-auto border-t border-line bg-surface ${stale ? 'opacity-60' : ''} ${drag ? 'select-none' : ''} ${drag && !('asking' in drag) ? 'dragging' : ''}`}>
      <table ref={table} aria-rowcount={rows.length + 1} className="relative w-max border-separate border-spacing-0">
        <colgroup><col style={{ width: 'var(--name)' }} />{all && <><col style={{ width: 126 }} /><col style={{ width: 106 }} /><col style={{ width: 106 }} /><col style={{ width: 136 }} /><col style={{ width: 92 }} />{costs && <col style={{ width: 104 }} />}</>}{periods.map((p, i) => <col key={p.key} style={{ width: widths[i] }} />)}</colgroup>
        <thead>
          <tr>
            {heading('name', 'Line', 'left-0 z-30! pl-6! max-sm:pl-3!')}
            {all && <>{heading('status', 'Status')}{heading('startDate', 'Start')}{heading('endDate', 'End')}<th className={top}>Starts after</th><th className={top}>Teams</th>{costs && heading('cost', `Total ${plan.currency}`, 'text-right!')}</>}
            {periods.map((p, i) => {
              const newYear = i === 0 || p.from.slice(5, 7) === String(startMonth).padStart(2, '0'), names = `${monthName(p.from.slice(0, 7))} to ${monthName(p.to.slice(0, 7))}`;
              return (
                <th key={p.key} data-period={p.key} data-from={p.from} data-to={p.to} title={dateRange(p.from, p.to)} style={{ minWidth: widths[i] }} className={`${top} border-l whitespace-nowrap`}>
                  <span className="block text-[12px] font-normal">{view.by === 'year' ? names : newYear ? periodsIn(p.from, p.to, 'year', startMonth)[0]!.label : '\u00a0'}</span>
                  {view.by === 'month' ? monthName(p.key) : view.by === 'year' ? p.label : <>{p.label} <span className="text-[12px] font-normal">{names}</span></>}
                  {weeks && <span aria-hidden className="relative -mx-2 block h-4 text-[12px] font-normal">{mondays(p).map((d) => <span key={d} className="absolute border-l border-line pl-1" style={{ left: `${partOf(p, d) * 100}%` }}>{Number(d.slice(8))}</span>)}</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {before > 0 && <tr aria-hidden><td colSpan={width} style={{ height: before }} /></tr>}
          {items.map((item) => {
            const row = rows[item.index]!;
            if (row.kind === 'group') return (
              <tr key={`g-${row.name}`} data-row={`g-${row.name}`} style={{ height: ROW }}>
                <th scope="rowgroup" className={`${name} bg-raised font-semibold`}><span className="flex items-center gap-2">{box(`Select all in ${row.name}`, row.lines.map((l) => l.id))}
                  <button type="button" aria-expanded={!row.closed} onClick={() => { const next = new Set(closed); row.closed ? next.delete(row.name) : next.add(row.name); setClosed(next); }} className="flex min-w-0 items-center gap-2 rounded px-1 py-1 hover:underline">
                    <svg aria-hidden viewBox="0 0 10 10" className={`size-2.5 shrink-0 transition-transform ${row.closed ? '-rotate-90' : ''}`}><path d="m1 3 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg><span className="truncate">{row.name}</span> <span className="font-normal text-quiet">{row.lines.length}</span></button></span></th>
                <td colSpan={width - 1} className="border-b border-line bg-raised" />
              </tr>
            );
            if (row.kind === 'stream') return <NewStream key="stream" width={width} name={name} empty={!data.workstreams.length && !fresh.length} onAdd={(stream) => {
              const known = data.workstreams.find((w) => w.toLowerCase() === stream.toLowerCase()) ?? fresh.find((w) => w.toLowerCase() === stream.toLowerCase()) ?? stream;
              setFresh((f) => (f.includes(known) || lines.some((l) => l.workstream === known) ? f : [...f, known]));
              setClosed((c) => new Set([...c].filter((x) => x !== known)));
              focusNew(known);
            }} />;
            if (row.kind === 'add') return <NewRow key={`a-${row.stream}`} stream={row.stream} name={name} all={all} extra={costs ? 3 : 2} periods={periods} plan={plan}
              dates={drag?.kind === 'draw' && drag.stream === row.stream ? drag.dates : draft?.stream === row.stream ? draft.dates : undefined} usual={usual}
              setDates={(dates) => setDraft(dates && { stream: row.stream, dates })} add={act.add} />;
            const line = shownLine(row.line), pulled = line !== row.line;
            const edit = (field: Exclude<LineField, 'costGroupId'>) => ({ value: line[field], disabled: !canWrite, onSave: (to: string) => act.save(row.line, field, to) });
            const label = (what: string) => `${what} of ${line.name}`;
            const joining = drag?.kind === 'link' && drag.id !== line.id;
            return (
              <tr key={line.id} data-row={line.id} data-line={line.id} style={{ height: ROW }} className={`group/line ${joining ? 'hover:bg-raised' : ''} ${drag?.kind === 'row' && drag.id === line.id ? 'opacity-40' : ''}`}>
                <th scope="row" className={`${name} bg-surface pr-1 font-normal`}>{live && !sort && <span aria-hidden data-move title="Drag to move this line up or down" className="absolute inset-y-0 left-1 grid w-5 cursor-grab place-items-center text-quiet opacity-0 group-hover/line:opacity-100 max-sm:hidden pointer-coarse:hidden"><svg viewBox="0 0 8 14" className="h-3.5 w-2" fill="currentColor">{[2, 7, 12].flatMap((y) => [2, 6].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.2" />))}</svg></span>}<span className={`flex items-center ${canWrite ? 'gap-1' : '-ml-2'}`}>{box(`Select ${line.name}`, [line.id])}{!all && <span className="ml-1.5 flex"><StatusDot status={line.status} /></span>}<EditCell label={label('Name')} {...edit('name')} /><RowMenu label={`Actions for ${line.name}`} items={act.menu(row.line)} /></span></th>
                {all && <>
                  <td className="w-[126px] border-b border-line px-1"><span className="flex items-center pl-1"><StatusDot status={line.status} /><EditCell label={label('Status')} options={LINE_STATUSES} {...edit('status')} /></span></td>
                  <td className="border-b border-line"><EditCell label={label('Start')} type="date" {...edit('startDate')} /></td>
                  <td className="border-b border-line"><EditCell label={label('End')} type="date" {...edit('endDate')} /></td>
                  <td className="border-b border-line px-1"><AfterCell line={row.line} canWrite={canWrite} act={act} /></td>
                  <td className="border-b border-line px-1"><TeamsCell line={row.line} canWrite={canWrite} teams={data.teams} act={act} /></td>
                  {line.costs && <td className="border-b border-line px-2 text-right font-medium" title={moneyExact(line.costs.total)}>{money(line.costs.total)}</td>}
                </>}
                {periods.map((p, i) => <td key={p.key} className={`border-b border-l border-line p-0 text-right ${i ? '' : 'relative'}`}>{!i && edges.length > 0 && <Bar line={line} saved={row.line} edges={edges} peak={peak} today={today} live={live} />}<Cost period={p} line={line} pulled={pulled} wide={view.by !== 'month' || weeks} /></td>)}
              </tr>
            );
          })}
          {after > 0 && <tr aria-hidden><td colSpan={width} style={{ height: after }} /></tr>}
        </tbody>
        {costs && (
          <tfoot><tr>
            <th scope="row" className={`${foot} left-0 z-30! pl-6! max-sm:pl-3! text-left!`}>Total{!all && <span className="ml-2 font-semibold"><span className="max-sm:hidden">{plan.currency} </span>{money(costs.total)}</span>}</th>
            {all && <><td colSpan={5} className={foot} /><td className={foot} title={moneyExact(costs.total)}>{money(costs.total)}</td></>}
            {periods.map((p) => { const cost = costIn(costs, p); return <td key={p.key} className={`${foot} border-l`} title={cost && moneyExact(cost)}>{cost && money(cost)}</td>; })}
          </tr></tfoot>
        )}
      </table>
      {edges.length > 0 && <Overlay scroller={scroller} lines={lines} costs={costs && plan.currency} rows={rows} place={place} edges={edges} shown={[items[0]?.index ?? 0, items.at(-1)?.index ?? 0]} shownLine={shownLine} drag={drag} head={head} height={virtual.getTotalSize()} />}
      {drag?.kind === 'row' && <>
        <div aria-hidden className="pointer-events-none absolute left-0 z-30 h-0.5 bg-slate" style={{ top: head + drag.gap * ROW - 1, width: table.current!.offsetWidth }} />
        <div aria-hidden className="pointer-events-none absolute z-30 max-w-72 truncate rounded-[5px] bg-ink px-2.5 py-1 text-[13px] text-surface" style={{ left: drag.x + 14, top: drag.y + 10 }}>{lines.find((l) => l.id === drag.id)?.name}</div></>}
      {drag && drag.kind !== 'link' && drag.kind !== 'row' && !('asking' in drag) && <div aria-hidden className="pointer-events-none absolute z-30 -translate-x-1/2 rounded-[5px] bg-ink px-2.5 py-1 text-[13px] whitespace-nowrap text-surface" style={{ left: drag.x, top: drag.y + 22 }}>{dateRange(drag.dates.startDate, drag.dates.endDate)}, {plural(lengthOf(drag.dates), 'day')}</div>}
    </div>
  );
}

/** Drawn over the columns: how long each workstream runs, an arrow from each line to the ones that follow it, and what the bar under the pointer is about. */
function Overlay({ scroller, lines, costs: currency, rows, place, edges, shown: [first, last], shownLine, drag, head, height }: { scroller: RefObject<HTMLDivElement | null>; lines: LineView[]; costs: string | undefined; rows: Row[]; place: Map<string, number>; edges: Edge[]; shown: [number, number]; shownLine: (l: LineView) => LineView; drag: Drag | undefined; head: number; height: number }) {
  const middle = (i: number) => i * ROW + ROW / 2, width = edges.at(-1)!.left + edges.at(-1)!.width;
  const lineAt = (i: number) => { const r = rows[i]!; return shownLine((r as { line: LineView }).line); };
  const links = [...place].flatMap(([id, i]) => lineAt(i).after.flatMap((d) => {
    const j = place.get(d.lineId);
    // Only arrows that touch what is on screen are drawn, so a long plan stays quick.
    if (j === undefined || Math.max(i, j) < first || Math.min(i, j) > last) return [];
    const from = lineAt(j), to = lineAt(i);
    if (to.startDate > edges.at(-1)!.to || from.endDate < edges[0]!.from) return [];
    return [{ key: `${id}${d.id}`, ends: [id, d.lineId], early: d.early, path: arrow({ x: xOf(edges, from.endDate, 'right'), y: middle(j) }, { x: xOf(edges, to.startDate), y: middle(i) }, ROW) }];
  }));
  // Kept here, so pointing at a bar draws only this again and not the grid.
  const [over, setOver] = useState<{ id: string; column: number; x: number; box: DOMRect }>();
  useEffect(() => {
    const s = scroller.current!;
    const move = (e: globalThis.PointerEvent) => {
      const bar = e.pointerType === 'touch' || e.buttons ? null : (e.target as HTMLElement).closest<HTMLElement>('[data-bar]'), id = bar?.closest<HTMLElement>('[data-line]')?.dataset.line;
      const x = e.clientX - s.getBoundingClientRect().left + s.scrollLeft, column = edges.findLastIndex((c) => c.left <= x);
      setOver((now) => (!id ? undefined : now?.id === id && now.column === column ? now : { id, column, x: now?.id === id ? now.x : e.clientX, box: bar!.getBoundingClientRect() }));
    };
    const away = () => setOver(undefined);
    s.addEventListener('pointermove', move); s.addEventListener('pointerleave', away); s.addEventListener('scroll', away); s.addEventListener('pointerdown', away);
    return () => { s.removeEventListener('pointermove', move); s.removeEventListener('pointerleave', away); s.removeEventListener('scroll', away); s.removeEventListener('pointerdown', away); };
  }, [edges]);
  const about = drag || !over ? undefined : lines.find((l) => l.id === over.id), linked = useMemo(() => (about && (about.after.length || about.before.length) ? chain(lines, about.id) : undefined), [about, lines]);
  const start = drag?.kind === 'link' ? lineAt(place.get(drag.id)!) : undefined;
  return (<>
    <svg aria-hidden className="pointer-events-none absolute left-0 z-[2]" style={{ top: head }} width={width} height={height}>
      <defs>{[['later', 'var(--quiet)'], ['early', 'var(--bad)']].map(([id, colour]) => <marker key={id} id={`arrow-${id}`} viewBox="0 0 8 8" refX="7" refY="4" markerUnits="userSpaceOnUse" markerWidth="10.5" markerHeight="10.5" orient="auto"><path d="M0 0 8 4 0 8z" fill={colour} /></marker>)}</defs>
      {rows.slice(first, last + 1).map((r, n) => {
        if (r.kind !== 'group' || !r.lines.length) return null;
        const lines = r.lines.map(shownLine), from = xOf(edges, lines.map((l) => l.startDate).sort()[0]!), to = xOf(edges, lines.map((l) => l.endDate).sort().at(-1)!, 'right'), y = middle(first + n);
        return to > from && <path key={r.name} className="glide" {...drawn(`M${from + 1} ${y + 5}V${y - 2}H${to - 1}V${y + 5}`)} fill="none" stroke="var(--slate)" strokeWidth="2.5" strokeLinejoin="round" />;
      })}
      {links.map((l) => { const on = l.ends.every((id) => linked?.has(id)); return <path key={l.key} data-link className="glide" {...drawn(l.path)} fill="none" stroke={l.early ? 'var(--bad)' : on ? 'var(--slate)' : 'var(--quiet)'} strokeWidth={on ? 2.25 : 1.5} opacity={linked && !on ? 0.25 : 1} strokeDasharray={l.early ? '4 3' : undefined} strokeLinejoin="round" markerEnd={`url(#arrow-${l.early ? 'early' : 'later'})`} />; })}
      {linked && [...linked].map((id) => { const i = place.get(id); if (i === undefined || i < first || i > last) return null; const l = lineAt(i), from = xOf(edges, l.startDate), to = xOf(edges, l.endDate, 'right'); return to > from && <rect key={id} className="fade-in" x={from - 1} y={i * ROW + 5} width={to - from + 2} height={ROW - 10} rx="5" fill="none" stroke="var(--slate)" strokeWidth="2" />; })}
      {start && drag?.kind === 'link' && <path d={`M${xOf(edges, start.endDate, 'right')} ${middle(place.get(drag.id)!)}L${drag.x} ${drag.y - head}`} stroke="var(--slate)" strokeWidth="2" markerEnd="url(#arrow-later)" />}
    </svg>
    {about && over && <About line={about} column={edges[over.column]} currency={currency} x={over.x} box={over.box} />}
  </>);
}

/** The shape is a style too, because only styles can move to their next value. */
const drawn = (d: string) => ({ d, style: { d: `path("${d}")` } as CSSProperties });

/** What a bar is about. A person who does not use a pointer finds all of this in the cells and under Open details. */
function About({ line, column, currency, x, box }: { line: LineView; column: Edge | undefined; currency: string | undefined; x: number; box: DOMRect }) {
  const cost = column && costIn(line.costs, column), below = box.bottom + 230 < innerHeight;
  const facts: [string, string][] = [
    ['Dates', dateRange(line.startDate, line.endDate)], ['Length', plural(lengthOf(line), 'day')],
    ...(currency && line.costs ? [['Cost', `${currency} ${moneyExact(line.costs.total)}`] as [string, string]] : []),
    ...(currency && cost && line.costs && cost !== line.costs.total ? [[dateRange(column.from, column.to), `${currency} ${moneyExact(cost)}`] as [string, string]] : []),
    ...(line.teams.length ? [['Teams', line.teams.map((t) => t.teamName).join(', ')] as [string, string]] : []),
    ...(line.after.length ? [['Starts after', line.after.map((d) => d.name).join(', ')] as [string, string]] : []),
    ...(line.before.length ? [['Comes before', line.before.map((d) => d.name).join(', ')] as [string, string]] : []),
  ];
  return (
    <div key={line.id} aria-hidden data-about className="about pointer-events-none fixed z-40 w-[320px] rounded-[8px] border border-line bg-surface p-3.5 text-[13px] shadow-panel" style={{ left: Math.max(12, Math.min(x - 40, innerWidth - 332)), ...(below ? { top: box.bottom + 8 } : { bottom: innerHeight - box.top + 8 }) }}>
      <p className="flex items-center text-[14px] font-semibold"><StatusDot status={line.status} /><span className="ml-1.5 truncate">{line.name}</span><span className="ml-auto pl-3 font-normal whitespace-nowrap text-quiet">{line.status}</span></p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">{facts.map(([what, value]) => <div key={what} className="contents"><dt className="text-quiet">{what}</dt><dd className="line-clamp-2 text-right">{value}</dd></div>)}</dl>
    </div>
  );
}

/** The line's bar, drawn to the day across all columns, so it can glide to new dates in one piece. Darker means costlier. */
function Bar({ line, saved, edges, peak, today, live }: { line: LineView; saved: LineView; edges: Edge[]; peak: number; today: string; live: boolean }) {
  const start = edges[0]!, end = edges.at(-1)!, pulled = line !== saved;
  // Measured from inside the cell, which begins after its border.
  const zero = start.left + 1, at = (day: string, side?: 'left' | 'right') => xOf(edges, day, side) - zero, shown = (day: string) => day >= start.from && day <= end.to;
  const middle = (day: string) => (at(day) + at(day, 'right')) / 2;
  const span = (l: LineView) => { const left = at(l.startDate); return { left, width: at(l.endDate, 'right') - left }; };
  const { left, width } = span(line), first = shown(line.startDate), last = shown(line.endDate);
  // While a bar is being pulled its old costs would mislead.
  const shades = edges.filter((e) => line.startDate <= e.to && line.endDate >= e.from).map((e) => {
    const cost = pulled ? undefined : costIn(line.costs, e), strength = pulled ? 70 : cost ? 35 + 65 * (Number(cost) / peak) : 35;
    return `color-mix(in srgb, var(--bar) ${strength}%, var(--surface)) ${Math.max(0, e.left - zero - left)}px ${e.left - zero + e.width - left}px`;
  });
  const grip = 'absolute inset-y-0 w-2 cursor-ew-resize rounded-[2px] opacity-0 group-hover/line:opacity-100 bg-slate';
  return <>
    {shown(today) && <span aria-hidden className="absolute inset-y-0 w-0.5 bg-eye" style={{ left: middle(today) }} />}
    {pulled && <span aria-hidden className="absolute inset-y-1.5 rounded-[4px] border border-dashed border-quiet" style={span(saved)} />}
    {width > 0 && <span aria-hidden data-bar className={`glide absolute inset-y-1.5 ${live ? (pulled ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-pointer'}`} style={{
      left, width, background: line.status === 'Cancelled' ? 'var(--line)' : `linear-gradient(to right, ${shades.join(', ')})`,
      borderRadius: `${first ? 4 : 0}px ${last ? 4 : 0}px ${last ? 4 : 0}px ${first ? 4 : 0}px`,
    }}>
      {live && first && <span data-grip="start" className={`${grip} left-0`} />}
      {live && last && <><span data-grip="end" className={`${grip} right-0`} />
        <span data-grip="link" title="Drag to the line that comes after" className={`absolute top-1/2 z-[4] ${line.endDate === end.to ? 'right-2.5' : '-right-[17px]'} size-3.5 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-slate bg-surface opacity-0 group-hover/line:opacity-100`} /></>}
    </span>}
    {line.milestones.filter((m) => shown(m.targetDate)).map((m) => (
      <span key={m.id} title={`${m.name}, ${date(m.targetDate)}, ${m.status}`} className="glide absolute top-[28px] z-[1] size-2 -translate-x-1/2 rotate-45 border border-surface box-content" style={{ left: middle(m.targetDate), background: statusColour(m.status) }}>
        <span className="sr-only">Milestone: {m.name}, {date(m.targetDate)}, {m.status}</span>
      </span>
    ))}
  </>;
}

/** What the line costs in one column, written over its bar. */
function Cost({ period: p, line, pulled, wide }: { period: Period; line: LineView; pulled: boolean; /** Room to keep the cost on a bar that ends early in the column. */ wide: boolean }) {
  const active = line.startDate <= p.to && line.endDate >= p.from, cost = pulled ? undefined : costIn(line.costs, p);
  const right = line.endDate >= p.from && line.endDate <= p.to ? (1 - partOf(p, line.endDate, 'right')) * 100 : 0;
  return <span className="pointer-events-none relative px-2 text-[13px]" style={wide && right ? { right: `min(${right}%, 100% - 72px)` } : undefined}>{cost && Number(cost) ? money(cost) : active && <span className="sr-only">Active</span>}</span>;
}

const cellButton = 'flex h-8 w-full items-center gap-1.5 rounded px-1.5 text-left whitespace-nowrap hover:bg-raised';
const card = 'z-30 w-[400px] max-w-[calc(100vw-24px)] max-h-[min(520px,var(--radix-popover-content-available-height))] overflow-y-auto rounded-[8px] border border-line bg-surface p-4 shadow-panel';
/** Names the first line it waits for, and opens the rest. */
function AfterCell({ line, canWrite, act }: { line: LineView; canWrite: boolean; act: GridActions }) {
  const [open, setOpen] = useState(false);
  const n = line.after.length, early = line.after.some((d) => d.early);
  if (!canWrite && !n && !line.before.length) return null;
  // The question about moving is a dialog of its own, so this closes first.
  const tools = { ...act, moveLater: (l: Pick<LineView, 'id' | 'name'>) => { setOpen(false); act.moveLater(l); } };
  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <P.Trigger className={cellButton}>
        <span className={`max-w-[108px] truncate ${early ? 'font-medium text-bad' : n ? 'text-slate' : 'text-quiet'}`}>{n ? line.after[0]!.name : canWrite ? 'Link' : 'Nothing'}</span>{n > 1 && <span className="text-quiet">+{n - 1}</span>}
        <span className="sr-only">{early && ', starts too early'}, what {line.name} starts after</span>
      </P.Trigger>
      <P.Portal><P.Content align="start" sideOffset={4} aria-label={`Order of ${line.name}`} className={card}><Dependencies line={line} canWrite={canWrite} tools={tools} /></P.Content></P.Portal>
    </P.Root>
  );
}

function TeamsCell({ line, canWrite, teams, act }: { line: LineView; canWrite: boolean; teams: ProjectView['teams']; act: GridActions }) {
  const base = `/plans/${act.planId}`, n = line.teams.length, free = teams.filter((t) => !line.teams.some((x) => x.teamId === t.id));
  if (!canWrite && !n) return <span className="px-1.5 text-quiet">None</span>;
  return (
    <P.Root>
      <P.Trigger className={`${cellButton} ${n ? 'text-slate' : 'text-quiet'}`}>{n ? plural(n, 'team') : 'Assign'}<span className="sr-only"> on {line.name}</span></P.Trigger>
      <P.Portal><P.Content align="start" sideOffset={4} aria-label={`Teams on ${line.name}`} className={card}>
        <h3 className="mb-1 font-semibold">Delivery teams</h3>
        {n ? <ul>{line.teams.map((t) => <li key={t.id} className="flex items-center gap-2 border-b border-line py-0.5"><span className="min-w-0 flex-1 truncate">{t.teamName}</span>
          <span className="flex w-20 items-center text-quiet"><EditCell label={`Allocation of ${t.teamName}`} value={number(t.allocation)} disabled={!canWrite} onSave={(to) => act.run(api('PATCH', `${base}/assignments/${t.id}`, { changes: { allocation: { from: t.allocation, to } } }), 'Allocation changed')} />%</span>
          {canWrite && <button type="button" className="px-1 text-bad underline underline-offset-3" aria-label={`Remove ${t.teamName}`} onClick={() => act.run(api('DELETE', `${base}/assignments/${t.id}`), `${t.teamName} removed`)}>Remove</button>}</li>)}</ul> : <p className="text-quiet">No teams assigned yet.</p>}
        {canWrite && free.length > 0 && <div className="mt-3 flex flex-wrap gap-2">{free.map((t) => <button key={t.id} type="button" onClick={() => act.run(api('POST', `${base}/lines/${line.id}/teams`, { teamId: t.id, allocation: 100 }), `${t.name} assigned`)} className="h-8 max-w-full truncate rounded-[5px] border border-line px-3 text-slate hover:bg-raised">Add {t.name}</button>)}</div>}
        {canWrite && !teams.length && <p className="mt-2">This plan has no delivery teams. <Link to="/plans/$plan/teams" params={{ plan: act.planId }} className="text-slate underline">Create one first</Link></p>}
      </P.Content></P.Portal>
    </P.Root>
  );
}

const blank = 'border-b border-line';
/** Type a name and press Enter. Its dates can be typed, or drawn on the timeline. */
function NewRow({ stream, name, all, extra, periods, plan, dates, usual, setDates, add }: { stream: string; name: string; all: boolean; extra: number; periods: Period[]; plan: Dates; dates: Dates | undefined; usual: Dates; setDates: (d: Dates | undefined) => void; add: GridActions['add'] }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), active = !!text || !!dates, now = dates ?? usual;
  const input = useRef<HTMLInputElement>(null);
  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await add({ name: text.trim(), workstream: stream, ...now })) { setText(''); setDates(undefined); }
    setBusy(false);
    input.current?.focus();
  };
  const keys = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); void save(); } if (e.key === 'Escape') { setText(''); setDates(undefined); } };
  const day = (key: keyof Dates, label: string) => <input type="date" aria-label={`${label} of the new line in ${stream}`} className="cell" min={plan.startDate} max={plan.endDate} value={now[key]} onKeyDown={keys} onChange={(e) => e.target.value && setDates({ ...now, [key]: e.target.value })} />;
  return (
    <tr data-row={`a-${stream}`} style={{ height: ROW }}>
      <th scope="row" className={`${name} bg-surface pr-1 font-normal`}><span className="flex items-center gap-1 pl-5"><input ref={input} data-new={stream} aria-label={`New line in ${stream}`} placeholder={dates ? 'Name it, then press Enter' : 'Add a line'} maxLength={200} value={text} readOnly={busy} onChange={(e) => setText(e.target.value)} onKeyDown={keys} className="cell" />
        {text.trim() && <button type="button" disabled={busy} onClick={save} className="h-7 shrink-0 rounded-[5px] bg-slate px-3 font-medium text-on-slate">Add</button>}</span></th>
      {all && (active ? <><td className={blank} /><td className={blank}>{day('startDate', 'Start')}</td><td className={blank}>{day('endDate', 'End')}</td><td colSpan={extra} className={blank} /></> : <td colSpan={3 + extra} className={blank} />)}
      {periods.map((p) => {
        const shown = active && now.startDate <= p.to && now.endDate >= p.from;
        return <td key={p.key} data-draw={stream} className={`relative cursor-crosshair border-l ${blank}`}>{shown && <span aria-hidden className="absolute inset-y-2 bg-bar/45" style={{ left: now.startDate >= p.from ? `${partOf(p, now.startDate) * 100}%` : -1, right: now.endDate <= p.to ? `${(1 - partOf(p, now.endDate, 'right')) * 100}%` : 0 }} />}</td>;
      })}
    </tr>
  );
}

function NewStream({ width, name, empty, onAdd }: { width: number; name: string; empty: boolean; onAdd: (stream: string) => void }) {
  const [text, setText] = useState(''), input = useRef<HTMLInputElement>(null);
  const add = () => { if (text.trim()) { onAdd(text.trim()); setText(''); } };
  useEffect(() => { if (empty) input.current?.focus({ preventScroll: true }); }, [empty]);
  return (
    <tr data-row="stream" style={{ height: ROW }}>
      <th scope="row" className={`${name} bg-surface pr-1 font-normal`}><span className="flex items-center gap-1"><input ref={input} aria-label="New workstream" placeholder={empty ? 'Name the first workstream' : 'Add a workstream'} maxLength={120} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); if (e.key === 'Escape') setText(''); }} className="cell -ml-2" />
        {text.trim() && <button type="button" onClick={add} className="h-7 shrink-0 rounded-[5px] bg-slate px-3 font-medium text-on-slate">Add</button>}</span></th>
      <td colSpan={width - 1} className="border-b border-line px-2 text-quiet">{empty && 'A workstream groups related work, such as Payments or Testing. Press Enter, then add its lines.'}</td>
    </tr>
  );
}
