import { useCallback, useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { LINE_STATUSES, canAccess, type ApiError, type CostGroupView, type LineField, type LineView, type MovedLine, type PlanSummary, type ProjectView } from '@falcon/shared';
import { ApiFailure, api, get, messageOf, queryClient, toQuery } from '../api.ts';
import { groupOptions } from '../components/costGroups.ts';
import { LinkDialog } from '../components/Dependencies.tsx';
import { FilterBar } from '../components/FilterBar.tsx';
import { LinePanel } from '../components/LinePanel.tsx';
import { MoveDialog } from '../components/MoveDialog.tsx';
import { PlanGrid, type GridActions, type GridHandle, type GridView } from '../components/PlanGrid.tsx';
import { useSaver } from '../components/useSaver.ts';
import { Button, Confirm, Dialog, Empty, Failed, Field, Form, Loading, Segments, useNotify, ExportButton, type MenuItem } from '../components/ui.tsx';
import { localToday, money, plural } from '../format.ts';
import { useAccess } from '../session.ts';
import type { Dates } from '../timeline.ts';

const FIELD_NAMES: Record<string, string> = { name: 'Line', workstream: 'Workstream', startDate: 'Start', endDate: 'End', status: 'Status', description: 'Description', costGroupId: 'Cost group' };
/** How the grid is shown is a habit rather than part of the plan, so the browser remembers it. */
const VIEW_KEY = 'falcon.plan-view';
const savedView = (): GridView => { try { const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}'); return { columns: v.columns === 'timeline' ? 'timeline' : 'all', by: v.by === 'quarter' || v.by === 'year' ? v.by : 'month', zoom: 1 }; } catch { return { columns: 'all', by: 'month', zoom: 1 }; } };
const CLOSEST = 6;
/** A move being asked about. `done` tells the grid whether it went ahead. */
interface Moving { line: LineView; to?: Dates; done: (moved: boolean) => void }

export function Project() {
  const { plan: planId } = useParams({ from: '/plans/$plan/project' });
  const { open: openId, ...filter } = useSearch({ from: '/plans/$plan/project' });
  const navigate = useNavigate({ from: '/plans/$plan/project' });
  const setOpenId = useCallback((id?: string) => void navigate({ search: (now) => ({ ...now, open: id }), replace: !id }), [navigate]);
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['project', planId, query], queryFn: () => get<ProjectView>(`/plans/${planId}/project?${query}`), placeholderData: keepPreviousData });
  const canWrite = canAccess(useAccess(), 'plan.project', 'write');
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [conflict, setConflict] = useState<ApiError>();
  const [shown, setView] = useState(savedView);
  const [moving, setMoving] = useState<Moving>();
  const [linking, setLinking] = useState<{ from: string; to: string }>();
  const [deleting, setDeleting] = useState<LineView>();
  const notify = useNotify();
  const reload = useCallback(() => queryClient.invalidateQueries({ queryKey: ['project', planId] }), [planId]);

  const run = useSaver(reload);
  useEffect(() => { try { localStorage.setItem(VIEW_KEY, JSON.stringify({ columns: shown.columns, by: shown.by })); } catch { /* Storage is off or full. */ } }, [shown.columns, shown.by]);
  const changeView = (change: Partial<GridView>) => setView((now) => ({ ...now, ...change }));
  const grid = useRef<GridHandle>(null);
  const move = useCallback((line: LineView, to?: Dates) => new Promise<boolean>((done) => setMoving({ line, ...(to && { to }), done })), []);

  const save = useCallback(async (line: LineView, field: LineField, to: string): Promise<boolean> => {
    // Dates that other lines depend on are asked about, like a bar that was dragged.
    if ((field === 'startDate' || field === 'endDate') && line.before.length) return move(line, { startDate: line.startDate, endDate: line.endDate, [field]: to });
    const change = { changes: { [field]: { from: line[field], to } } };
    try {
      await api('PATCH', `/plans/${planId}/lines/${line.id}`, change);
      await reload();
      return true;
    } catch (e) {
      if (e instanceof ApiFailure && e.status === 409) setConflict(e.body);
      else notify({
        message: messageOf(e), bad: true,
        ...(e instanceof ApiFailure && (e.status === 0 || e.status >= 500) && { action: { label: 'Download unsaved change', run: () => download(`${line.name} unsaved change.json`, { line: line.name, ...change }) } }),
      });
      return false;
    }
  }, [planId, reload, notify, move]);

  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const data = view.data, today = localToday();
  const filtered = Object.values(filter).some(Boolean);
  const archived = filter.archived === 'yes';
  const selected = data.lines.filter((l) => chosen.has(l.id));
  const open = data.lines.find((l) => l.id === openId);
  const base = `/plans/${planId}`, linked = data.lines.some((l) => l.after.length);
  const act: GridActions = {
    planId, choices: data.choices, run, reload, save, move, open: setOpenId,
    place: async (line, workstream, before) => {
      const near = data.lines.filter((l) => l.workstream === line.workstream), back = { from: workstream, workstream: line.workstream, before: near[near.indexOf(line) + 1]?.id ?? null };
      const put = (to: object, done: string, undo?: () => void) => run(api('POST', `${base}/lines/${line.id}/place`, to), done, undo && { label: 'Undo', run: undo });
      return put({ from: line.workstream, workstream, before }, workstream === line.workstream ? `${line.name} moved` : `${line.name} moved to ${workstream}`, () => void put(back, 'Put back'));
    },
    link: (from, to) => setLinking({ from, to }),
    moveLater: ({ id, name }) => void move(data.lines.find((l) => l.id === id) ?? ({ id, name } as LineView)),
    add: (line) => run(api('POST', `${base}/lines`, line), `${line.name} added`),
    menu: (line): MenuItem[] => {
      const near = data.lines.filter((l) => l.workstream === line.workstream), i = near.indexOf(line), sortable = canWrite && !archived && !shown.sort;
      return [
      { label: 'Open details', run: () => setOpenId(line.id) },
      ...(sortable && i > 0 ? [{ label: 'Move up', run: () => void act.place(line, line.workstream, near[i - 1]!.id) }] : []),
      ...(sortable && i < near.length - 1 ? [{ label: 'Move down', run: () => void act.place(line, line.workstream, near[i + 2]?.id ?? null) }] : []),
      ...(canWrite ? [
        { label: 'Duplicate', run: () => void run(api('POST', `${base}/lines/${line.id}/duplicate`), `${line.name} duplicated`) },
        { label: line.archived ? 'Restore' : 'Archive', run: () => void run(api('POST', `${base}/lines/${line.id}/archived`, { archived: !line.archived }), `${line.name} ${line.archived ? 'restored' : 'archived'}`) },
        { label: 'Delete', danger: true, run: () => setDeleting(line) },
      ] : []),
    ]; },
  };
  const moved = async (lines: MovedLine[]) => {
    await reload();
    moving?.done(true); setMoving(undefined);
    notify({ message: lines.length === 1 ? `${lines[0]!.name} has new dates` : `${lines.length} lines moved`, fades: true, action: { label: 'Undo', run: () => void run(api('POST', `${base}/lines/dates`, { lines: lines.map((l) => ({ id: l.id, from: l.to, to: l.from })) }), 'Dates put back') } });
  };
  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-6 pt-5 pb-4">
        <div>
          <h1>Project plan</h1>
          <p className="text-quiet">
            {data.lines.length} {archived && 'archived '}{data.lines.length === 1 ? 'line' : 'lines'}{filtered && ` of ${archived ? data.archivedCount : data.plan.lineCount}`}
            {data.costs && !archived && <>, costing <strong className="font-semibold text-ink">{data.plan.currency} {money(data.costs.total)}</strong>{(filter.dates || filter.from || filter.to) && ' in these dates'}{filter.group && ` in ${filter.group.length > 1 ? `${filter.group.length} cost groups` : filter.group[0] === 'none' ? 'no cost group' : data.costGroups.find((g) => g.id === filter.group![0])?.name ?? 'this cost group'}`}</>}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <FilterBar filter={filter} fields={[
            { key: 'q', label: 'Search', type: 'search' }, { key: 'workstream', label: 'Workstream', many: true, options: data.workstreams }, { key: 'status', label: 'Status', many: true, options: LINE_STATUSES },
            { key: 'dates', label: 'Dates', type: 'dates', plan: data.plan },
            ...(data.costGroups.length || filter.group ? [{ key: 'group', label: 'Cost group', many: true, options: [...groupOptions(data.costGroups), { value: 'none', label: 'None' }] }] : []),
            ...(data.teams.length || filter.team ? [{ key: 'team', label: 'Delivery team', many: true, more: true, options: data.teams.map((t) => ({ value: t.id, label: t.name })) }] : []),
            ...(data.costs ? [{ key: 'costFrom', label: 'Cost from', type: 'number' as const, more: true }, { key: 'costTo', label: 'Cost to', type: 'number' as const, more: true }] : []),
            ...(linked || filter.early ? [{ key: 'early', label: 'Order of work', more: true, options: [{ value: 'yes', label: 'Starting too early' }] }] : []),
            ...(data.archivedCount || archived ? [{ key: 'archived', label: 'Show', all: 'Current', options: [{ value: 'yes', label: `Archived (${data.archivedCount})` }] }] : []),
          ]} />
          <div className="flex gap-2"><ExportButton path={`/plans/${planId}/project?${query}`} />
            {canWrite && <Button variant="main" onClick={() => setAdding(true)}>Add line</Button>}</div>
        </div>
      </div>
      {selected.length > 0 && <BulkChange planId={planId} workstreams={data.workstreams} costGroups={data.costGroups} lines={selected} reload={reload} onDone={async () => { await reload(); setChosen(new Set()); }} onClear={() => setChosen(new Set())} />}
      {(data.lines.length > 0 || (canWrite && !filtered)) ? <>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line bg-surface px-6 py-2">
          <Segments label="Columns" value={shown.columns} options={[['all', 'All columns'], ['timeline', 'Timeline only']]} onChange={(columns) => changeView({ columns })} />
          <Segments label="View by" value={shown.by} options={[['month', 'Month'], ['quarter', 'Quarter'], ['year', 'Year']]} onChange={(by) => changeView({ by, zoom: 1 })} />
          <div role="group" aria-label="Timeline" className="flex items-center gap-1">
            <Button className="px-3!" aria-label="Zoom out" disabled={shown.zoom <= 1} onClick={() => grid.current!.zoom(1 / 1.5)}>−</Button><Button className="px-3!" aria-label="Zoom in" title="Or hold Ctrl and scroll, or pinch" disabled={shown.zoom >= CLOSEST} onClick={() => grid.current!.zoom(1.5)}>+</Button>
            {data.plan.startDate <= today && data.plan.endDate >= today && <Button variant="quiet" onClick={() => grid.current!.showToday()}>Today</Button>}</div>
          {shown.sort && <Button variant="quiet" onClick={() => changeView({ sort: undefined })}>Back to the plan’s order</Button>}
          {canWrite && !archived && !shown.sort && data.lines.length > 0 && <p className="text-[13px] text-quiet pointer-coarse:hidden max-lg:hidden">Drag a bar to move it, or an end to change its length. Drag its circle to the line that comes next, or the dots before a name to reorder.</p>}
        </div>
        <PlanGrid ref={grid} onZoom={(by) => setView((now) => ({ ...now, zoom: Math.min(CLOSEST, Math.max(1, now.zoom * by)) }))} onSort={(sort) => changeView({ sort })} chosen={chosen} setChosen={setChosen} data={data} canWrite={canWrite} act={act} view={shown} adding={canWrite && !filtered} stale={view.isPlaceholderData} />
      </> : (
        <div className="border-t border-line bg-surface px-6">
          <Empty title={filtered ? 'No lines match these filters' : 'No work in this plan yet'}>
            {filtered ? 'Change or clear the filters to see more.' : 'Work appears here once a plan manager adds it.'}
          </Empty>
        </div>
      )}
      {adding && <NewLine plan={data.plan} workstreams={data.workstreams} onClose={() => setAdding(false)} onAdded={async (id) => { await reload(); setAdding(false); setOpenId(id); }} />}
      {open && <LinePanel line={open} plan={data.plan} costGroups={data.costGroups} canWrite={canWrite} filter={filter} onClose={() => setOpenId(undefined)} reload={reload} save={save} tools={act} />}
      {moving && <MoveDialog planId={planId} line={moving.line} {...(moving.to && { to: moving.to })} currency={data.plan.currency} onMoved={moved} onClose={() => { moving.done(false); setMoving(undefined); }} />}
      {linking && <LinkDialog {...linking} tools={act} onClose={() => setLinking(undefined)} />}
      {deleting && <Confirm title={`Delete ${deleting.name}?`} action="Delete line" danger onClose={() => setDeleting(undefined)} run={async () => { await api('DELETE', `${base}/lines/${deleting.id}`); await reload(); notify({ message: `${deleting.name} deleted` }); }}>
        Its team assignments, other costs and links to other lines go with it. Archiving keeps it out of the plan and its cost instead.
      </Confirm>}
      {conflict && (
        <Dialog title="Someone else changed this first" description="Nothing was overwritten. Reload to see the saved value, then make your change again if you still need it." onClose={() => setConflict(undefined)}>
          <table className="table mb-5"><thead><tr><th>Field</th><th>Saved</th><th>Yours</th></tr></thead>
            <tbody>{conflict.conflicts?.map((c) => <tr key={c.field}><td>{FIELD_NAMES[c.field]}</td>{[c.saved, c.yours].map((x, i) => <td key={i}>{c.field === 'costGroupId' ? data.costGroups.find((g) => g.id === x)?.name ?? 'None' : String(x)}</td>)}</tr>)}</tbody></table>
          <div className="flex justify-end"><Button variant="main" onClick={async () => { await reload(); setConflict(undefined); }}>Reload</Button></div>
        </Dialog>
      )}
    </main>
  );
}

function download(name: string, content: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

function BulkChange({ planId, costGroups, workstreams, lines, reload, onDone, onClear }: { planId: string; costGroups: CostGroupView[]; workstreams: string[]; lines: LineView[]; reload: () => Promise<void>; onDone: () => Promise<void>; onClear: () => void }) {
  /** Empty means leave as it is. */
  const [to, setTo] = useState({ startDate: '', endDate: '', workstream: '', status: '', group: '' });
  const notify = useNotify(), many = plural(lines.length, 'line'), archived = lines.every((l) => l.archived);
  const send = async (change: object, done: string) => {
    try {
      await api('POST', `/plans/${planId}/lines/change`, { lines: lines.map(({ id, startDate, endDate, costGroupId, workstream, status }) => ({ id, startDate, endDate, costGroupId, workstream, status })), ...change });
      await onDone();
      notify({ message: done });
    } catch (e) { if (e instanceof ApiFailure && e.status === 409) await reload(); notify({ message: messageOf(e), bad: true }); }
  };
  const { group, ...rest } = to, change = { ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v.trim())), ...(group && { costGroupId: group === 'none' ? null : group }) };
  const set = (key: keyof typeof to) => (e: { target: { value: string } }) => setTo({ ...to, [key]: e.target.value });
  const day = (key: 'startDate' | 'endDate', label: string) => <label className="flex items-center gap-2">{label}<input type="date" className="control w-36!" value={to[key]} onChange={set(key)} /></label>;
  return (
    <div role="group" aria-label="Change selected lines" className="flex flex-wrap items-center gap-3 border-t border-line bg-raised px-6 py-2">
      <strong className="mr-2 font-semibold">{lines.length} selected</strong>
      {day('startDate', 'New start')}{day('endDate', 'New end')}
      <label className="flex items-center gap-2">New status<select className="control w-40!" value={to.status} onChange={set('status')}><option value="">Leave as it is</option>{LINE_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
      <label className="flex items-center gap-2">New workstream<input list="bulk-workstreams" autoComplete="off" maxLength={120} placeholder="Leave as it is" className="control w-40!" value={to.workstream} onChange={set('workstream')} /></label><datalist id="bulk-workstreams">{workstreams.map((w) => <option key={w} value={w} />)}</datalist>
      {costGroups.length > 0 && <label className="flex items-center gap-2">New cost group<select className="control w-40!" value={group} onChange={set('group')}><option value="">Leave as it is</option>{groupOptions(costGroups).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}<option value="none">None</option></select></label>}
      <Button variant="main" disabled={!Object.keys(change).length} onClick={() => send(change, `Changed ${many}`)}>Change lines</Button>
      <Button onClick={() => send({ archived: !archived }, archived ? `Restored ${many}` : `Archived ${many}`)}>{archived ? 'Restore lines' : 'Archive lines'}</Button>
      <Button variant="quiet" onClick={onClear}>Clear selection</Button>
    </div>
  );
}

export function NewLine({ plan, workstreams, onClose, onAdded }: { plan: PlanSummary; workstreams: string[]; onClose: () => void; onAdded: (id: string) => Promise<void> }) {
  return (
    <Dialog title="Add line" onClose={onClose}>
      <Form submit="Add line" onCancel={onClose} action={async (v) => onAdded((await api<{ id: string }>('POST', `/plans/${plan.id}/lines`, v)).id)}>
        <Field label="Name" name="name" />
        <Field label="Workstream" name="workstream" list="workstreams" hint="Lines are grouped by workstream" autoComplete="off" />
        <datalist id="workstreams">{workstreams.map((w) => <option key={w} value={w} />)}</datalist>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Start date" name="startDate" type="date" min={plan.startDate} max={plan.endDate} defaultValue={plan.startDate} />
          <Field label="End date" name="endDate" type="date" min={plan.startDate} max={plan.endDate} defaultValue={plan.endDate} />
        </div>
        <Field label="Status" name="status" defaultValue="Not Started">{LINE_STATUSES.map((s) => <option key={s}>{s}</option>)}</Field>
      </Form>
    </Dialog>
  );
}
