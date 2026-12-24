import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useVirtualizer } from '@tanstack/react-virtual';
import { LINE_STATUSES, canAccess, type ApiError, type CostGroupView, type LineField, type LineView, type PlanSummary, type ProjectView } from '@falcon/shared';
import { ApiFailure, api, get, messageOf, queryClient, toQuery } from '../api.ts';
import { groupOptions } from '../components/costGroups.ts';
import { EditCell } from '../components/EditCell.tsx';
import { FilterBar } from '../components/FilterBar.tsx';
import { LinePanel } from '../components/LinePanel.tsx';
import { Button, Dialog, Empty, Failed, Field, Form, Loading, StatusDot, statusColour, useNotify, ExportButton } from '../components/ui.tsx';
import { date, daysIn, localToday, money, moneyExact, monthName } from '../format.ts';
import { useAccess } from '../session.ts';

const FIELD_NAMES: Record<string, string> = { name: 'Line', workstream: 'Workstream', startDate: 'Start', endDate: 'End', status: 'Status', description: 'Description', costGroupId: 'Cost group' };
type Row = { kind: 'group'; name: string; ids: string[] } | { kind: 'line'; line: LineView };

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
  const notify = useNotify();
  const reload = useCallback(() => queryClient.invalidateQueries({ queryKey: ['project', planId] }), [planId]);
  useQuietRefresh(planId, view.data?.plan.revision, reload);

  const save = useCallback(async (line: LineView, field: LineField, to: string): Promise<boolean> => {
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
  }, [planId, reload, notify]);

  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const data = view.data;
  const filtered = Object.values(filter).some(Boolean);
  const archived = filter.archived === 'yes';
  const selected = data.lines.filter((l) => chosen.has(l.id));
  const open = data.lines.find((l) => l.id === openId);
  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-6 pt-5 pb-4">
        <div>
          <h1>Project plan</h1>
          <p className="text-quiet">
            {data.lines.length} {archived && 'archived '}{data.lines.length === 1 ? 'line' : 'lines'}{filtered && ` of ${archived ? data.archivedCount : data.plan.lineCount}`}
            {data.costs && !archived && <>, costing <strong className="font-semibold text-ink">{data.plan.currency} {money(data.costs.total)}</strong>{(filter.from || filter.to) && ' in these dates'}{filter.group && (filter.group === 'none' ? ' outside any cost group' : ` in ${data.costGroups.find((g) => g.id === filter.group)?.name ?? 'this cost group'}`)}</>}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <FilterBar filter={filter} fields={[
            { key: 'q', label: 'Search', type: 'search' }, { key: 'workstream', label: 'Workstream', options: data.workstreams }, { key: 'status', label: 'Status', options: LINE_STATUSES },
            { key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' },
            ...(data.costGroups.length || filter.group ? [{ key: 'group', label: 'Cost group', options: [...groupOptions(data.costGroups), { value: 'none', label: 'None' }] }] : []),
            ...(data.archivedCount || archived ? [{ key: 'archived', label: 'Show', all: 'Current', options: [{ value: 'yes', label: `Archived (${data.archivedCount})` }] }] : []),
          ]} />
          <ExportButton path={`/plans/${planId}/project?${query}`} />
          {canWrite && <Button variant="main" onClick={() => setAdding(true)}>Add line</Button>}
        </div>
      </div>
      {selected.length > 0 && <BulkChange planId={planId} costGroups={data.costGroups} ids={selected.map((l) => l.id)} onDone={async () => { await reload(); setChosen(new Set()); }} onClear={() => setChosen(new Set())} />}
      {data.lines.length ? (
        <Grid chosen={chosen} setChosen={setChosen} data={data} canWrite={canWrite} save={save} onOpen={setOpenId} stale={view.isPlaceholderData} />
      ) : (
        <div className="border-t border-line bg-surface px-6">
          <Empty title={filtered ? 'No lines match these filters' : 'No work in this plan yet'}>
            {filtered ? 'Change or clear the filters to see more.' : canWrite ? 'Add a line for each piece of work, then assign a delivery team to see its cost by month.' : 'Work appears here once a plan manager adds it.'}
          </Empty>
        </div>
      )}
      {adding && <NewLine plan={data.plan} workstreams={data.workstreams} onClose={() => setAdding(false)} onAdded={async (id) => { await reload(); setAdding(false); setOpenId(id); }} />}
      {open && <LinePanel line={open} plan={data.plan} costGroups={data.costGroups} canWrite={canWrite} filter={filter} onClose={() => setOpenId(undefined)} reload={reload} save={save} />}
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

/** Picks up other people's changes, but never while someone is typing or has a dialog open. */
function useQuietRefresh(planId: string, revision: number | undefined, reload: () => void) {
  const latest = useQuery({ queryKey: ['plan', planId], queryFn: () => get<PlanSummary>(`/plans/${planId}`), refetchInterval: 30_000 });
  const newer = !!revision && !!latest.data && latest.data.revision > revision;
  useEffect(() => {
    if (!newer) return;
    const attempt = () => {
      if (!document.querySelector('[role=dialog]') && !document.activeElement?.matches('input, select, textarea')) reload();
    };
    attempt();
    const timer = setInterval(attempt, 2000);
    return () => clearInterval(timer);
  }, [newer, reload]);
}

function download(name: string, content: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

const ROW = 40;
function Grid({ data, canWrite, save, onOpen, stale, chosen, setChosen }: { chosen: ReadonlySet<string>; setChosen: (ids: ReadonlySet<string>) => void; data: ProjectView; canWrite: boolean; save: (l: LineView, f: LineField, to: string) => Promise<boolean>; onOpen: (id: string) => void; stale: boolean }) {
  const { months, lines, costs, plan } = data;
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useMemo<Row[]>(() => [...Map.groupBy(lines, (l) => l.workstream)].flatMap(([name, group]): Row[] => [
    { kind: 'group', name, ids: group.map((l) => l.id) }, ...group.map((line): Row => ({ kind: 'line', line })),
  ]), [lines]);
  const peak = useMemo(() => Math.max(1, ...lines.flatMap((l) => Object.values(l.costs?.months ?? {}).map(Number))), [lines]);
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 10 });
  const items = virtual.getVirtualItems();
  const before = items[0]?.start ?? 0;
  const after = virtual.getTotalSize() - (items.at(-1)?.end ?? 0);
  const today = localToday();
  const choose = (ids: string[], on: boolean) => { const next = new Set(chosen); for (const id of ids) on ? next.add(id) : next.delete(id); setChosen(next); };
  const box = (label: string, ids: string[]) => canWrite && <input type="checkbox" aria-label={label} checked={ids.every((id) => chosen.has(id))} onChange={(e) => choose(ids, e.target.checked)} className="size-4 shrink-0 accent-(--slate)" />;
  const width = 5 + (costs ? 1 : 0) + months.length;

  const head = 'sticky top-0 z-20 border-b border-line bg-surface px-2 py-1.5 text-left align-bottom font-medium text-quiet';
  const foot = 'sticky bottom-0 z-20 h-10 border-t border-line bg-surface px-2 text-right font-semibold';
  return (
    <div ref={scroller} tabIndex={0} role="region" aria-label="Project plan by month" className={`relative min-h-0 flex-1 overflow-auto border-t border-line bg-surface ${stale ? 'opacity-60' : ''}`}>
      <table aria-rowcount={rows.length + 1} className="w-max min-w-full border-separate border-spacing-0">
        <colgroup><col style={{ width: 'var(--name)' }} /><col style={{ width: 126 }} /><col style={{ width: 106 }} /><col style={{ width: 106 }} /><col style={{ width: 92 }} />{costs && <col style={{ width: 104 }} />}{months.map((m) => <col key={m} style={{ width: 80 }} />)}</colgroup>
        <thead>
          <tr>
            <th className={`${head} left-0 z-30! pl-6!`}>Line</th><th className={head}>Status</th><th className={head}>Start</th><th className={head}>End</th><th className={head}>Teams</th>
            {costs && <th className={`${head} text-right!`}>Total {plan.currency}</th>}
            {months.map((m, i) => (
              <th key={m} className={`${head} min-w-20 border-l`}>
                <span className="block text-[12px] font-normal">{i === 0 || m.endsWith('-01') ? m.slice(0, 4) : '\u00a0'}</span>{monthName(m)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {before > 0 && <tr aria-hidden><td colSpan={width} style={{ height: before }} /></tr>}
          {items.map((item) => {
            const row = rows[item.index]!;
            if (row.kind === 'group') return (
              <tr key={`g-${row.name}`} style={{ height: ROW }}>
                <th scope="rowgroup" className="sticky left-0 z-10 max-w-(--name) truncate border-b border-line bg-raised pl-6 text-left font-semibold"><span className="flex items-center gap-3">{box(`Select all in ${row.name}`, row.ids)}<span className="truncate">{row.name} <span className="font-normal text-quiet">{row.ids.length}</span></span></span></th>
                <td colSpan={width - 1} className="border-b border-line bg-raised" />
              </tr>
            );
            const { line } = row;
            const edit = (field: Exclude<LineField, 'costGroupId'>) => ({ value: line[field], disabled: !canWrite, onSave: (to: string) => save(line, field, to) });
            const label = (what: string) => `${what} of ${line.name}`;
            return (
              <tr key={line.id} style={{ height: ROW }}>
                <th scope="row" className="sticky left-0 z-10 w-(--name) border-b border-line bg-surface pr-1 pl-6 font-normal"><span className={`flex items-center ${canWrite ? 'gap-1' : '-ml-2'}`}>{box(`Select ${line.name}`, [line.id])}<EditCell label={label('Name')} {...edit('name')} /></span></th>
                <td className="w-[126px] border-b border-line px-1"><span className="flex items-center pl-1"><StatusDot status={line.status} /><EditCell label={label('Status')} options={LINE_STATUSES} {...edit('status')} /></span></td>
                <td className="border-b border-line"><EditCell label={label('Start')} type="date" {...edit('startDate')} /></td>
                <td className="border-b border-line"><EditCell label={label('End')} type="date" {...edit('endDate')} /></td>
                <td className="border-b border-line px-1">
                  <button type="button" onClick={() => onOpen(line.id)} className="h-8 w-full rounded px-1.5 text-left whitespace-nowrap text-slate underline decoration-line underline-offset-4 hover:bg-raised hover:decoration-current">
                    {line.teams.length ? `${line.teams.length} ${line.teams.length === 1 ? 'team' : 'teams'}` : canWrite ? 'Assign' : 'None'}<span className="sr-only">, open {line.name}</span>
                  </button>
                </td>
                {line.costs && <td className="border-b border-line px-2 text-right font-medium" title={moneyExact(line.costs.total)}>{money(line.costs.total)}</td>}
                {months.map((m) => <MonthCell key={m} month={m} line={line} peak={peak} today={today} />)}
              </tr>
            );
          })}
          {after > 0 && <tr aria-hidden><td colSpan={width} style={{ height: after }} /></tr>}
        </tbody>
        {costs && (
          <tfoot><tr>
            <th scope="row" className={`${foot} left-0 z-30! pl-6! text-left!`}>Total</th><td colSpan={4} className={foot} />
            <td className={foot} title={moneyExact(costs.total)}>{money(costs.total)}</td>
            {months.map((m) => <td key={m} className={`${foot} border-l`} title={costs.months[m] && moneyExact(costs.months[m])}>{costs.months[m] ? money(costs.months[m]) : ''}</td>)}
          </tr></tfoot>
        )}
      </table>
    </div>
  );
}

/** The line's bar, drawn to the day, with its cost written on it. Darker means costlier. */
function MonthCell({ month, line, peak, today }: { month: string; line: LineView; peak: number; today: string }) {
  const first = line.startDate.slice(0, 7);
  const last = line.endDate.slice(0, 7);
  const active = month >= first && month <= last;
  const days = daysIn(month);
  const cost = line.costs?.months[month];
  const left = month === first ? ((Number(line.startDate.slice(8)) - 1) / days) * 100 : 0;
  const right = month === last ? (1 - Number(line.endDate.slice(8)) / days) * 100 : 0;
  const [l, r] = [month === first ? '4px' : 0, month === last ? '4px' : 0];
  const strength = cost ? 35 + 65 * (Number(cost) / peak) : 35;
  return (
    <td className="relative border-b border-l border-line p-0 text-right" title={cost && moneyExact(cost)}>
      {today.startsWith(month) && <span aria-hidden className="absolute inset-y-0 w-0.5 bg-eye" style={{ left: `${((Number(today.slice(8)) - 0.5) / days) * 100}%` }} />}
      {active && <span aria-hidden className="absolute inset-y-1.5" style={{
        left: `${left}%`, right: `${right}%`, marginLeft: month === first ? 0 : -1,
        background: line.status === 'Cancelled' ? 'var(--line)' : `color-mix(in srgb, var(--bar) ${strength}%, var(--surface))`,
        borderRadius: `${l} ${r} ${r} ${l}`,
      }} />}
      {line.milestones.filter((m) => m.targetDate.startsWith(month)).map((m) => (
        <span key={m.id} title={`${m.name}, ${date(m.targetDate)}, ${m.status}`} className="absolute top-[28px] z-[1] size-2 -translate-x-1/2 rotate-45 border border-surface box-content" style={{ left: `${((Number(m.targetDate.slice(8)) - 0.5) / days) * 100}%`, background: statusColour(m.status) }}>
          <span className="sr-only">Milestone: {m.name}, {date(m.targetDate)}, {m.status}</span>
        </span>
      ))}
      <span className="relative px-2 text-[13px]">{cost && Number(cost) ? money(cost) : active && <span className="sr-only">Active</span>}</span>
    </td>
  );
}

function BulkChange({ planId, costGroups, ids, onDone, onClear }: { planId: string; costGroups: CostGroupView[]; ids: string[]; onDone: () => Promise<void>; onClear: () => void }) {
  const [dates, setDates] = useState({ startDate: '', endDate: '' });
  /** Empty means leave as it is. */
  const [group, setGroup] = useState('');
  const notify = useNotify();
  const run = async () => {
    try {
      await api('POST', `/plans/${planId}/lines/change`, { ids, ...(dates.startDate && { startDate: dates.startDate }), ...(dates.endDate && { endDate: dates.endDate }), ...(group && { costGroupId: group === 'none' ? null : group }) });
      await onDone();
      notify({ message: `Changed ${ids.length} ${ids.length === 1 ? 'line' : 'lines'}` });
    } catch (e) { notify({ message: messageOf(e), bad: true }); }
  };
  const field = (key: 'startDate' | 'endDate', label: string) => <label className="flex items-center gap-2">{label}<input type="date" className="control w-36!" value={dates[key]} onChange={(e) => setDates({ ...dates, [key]: e.target.value })} /></label>;
  return (
    <div role="group" aria-label="Change selected lines" className="flex flex-wrap items-center gap-3 border-t border-line bg-raised px-6 py-2">
      <strong className="mr-2 font-semibold">{ids.length} selected</strong>
      {field('startDate', 'New start')}{field('endDate', 'New end')}
      {costGroups.length > 0 && <label className="flex items-center gap-2">New cost group<select className="control w-40!" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">Leave as it is</option>{groupOptions(costGroups).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}<option value="none">None</option></select></label>}
      <Button variant="main" disabled={!dates.startDate && !dates.endDate && !group} onClick={run}>Change lines</Button>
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
