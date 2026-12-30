import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { LINE_STATUSES, canAccess, type CostRow, type CostSplit, type CostView, type PeriodView } from '@falcon/shared';
import { get, toQuery } from '../api.ts';
import { Amount, Breakdown } from '../components/Breakdown.tsx';
import { groupOptions } from '../components/costGroups.ts';
import { FilterBar, type FilterField } from '../components/FilterBar.tsx';
import { NameCell, PeriodGrid, VIEW_BY, periodLabel } from '../components/PeriodGrid.tsx';
import { Empty, ExportButton, Failed, Loading } from '../components/ui.tsx';
import { dateRange, money, moneyExact } from '../format.ts';
import { useAccess } from '../session.ts';

const SPLITS: Record<CostSplit, string> = { group: 'Cost group', workstream: 'Workstream', line: 'Line', team: 'Delivery team', role: 'Role', grade: 'Grade', type: 'Role type', kind: 'People and other' };
const choices = (list: { id: string; name: string }[]) => list.map((x) => ({ value: x.id, label: x.name }));
interface Open { row?: CostRow; period?: PeriodView }

export function Cost() {
  const { plan: planId } = useParams({ from: '/plans/$plan/cost' });
  const filter = useSearch({ from: '/plans/$plan/cost' });
  const query = toQuery(filter), base = `/plans/${planId}/cost`;
  const linked = canAccess(useAccess(), 'plan.project');
  const view = useQuery({ queryKey: ['cost', planId, query], queryFn: () => get<CostView>(`${base}?${query}`), placeholderData: keepPreviousData });
  const [open, setOpen] = useState<Open>();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { plan, split, periods, costs, facets: f, from, to } = view.data, total = Number(costs.total);
  const share = (v: string) => (total ? Number(v) / total : 0);
  const several = (key: string, label: string, options: FilterField['options'], more = true): FilterField[] => (options!.length > 1 || (filter as Record<string, unknown>)[key] ? [{ key, label, many: true, more, options: options! }] : []);
  const cell = 'border-b border-line px-2 text-right';
  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-4 px-6 pt-5">
        <div className="min-w-0 max-sm:flex-1"><h1>Cost</h1><p className="text-quiet"><strong className="font-semibold text-ink">{plan.currency} {money(costs.total)}</strong> {periods.length > 0 && `from ${dateRange(from, to)}`}, worked out from the plan as it is now. Select an amount to see what makes it up.</p></div>
        <ExportButton path={`${base}?${query}`} />
      </div>
      <div className="px-6 pt-4 pb-4"><FilterBar filter={filter} fields={[
        { key: 'split', label: 'Split by', view: true, all: SPLITS.group, options: Object.entries(SPLITS).filter(([k]) => k !== 'group').map(([value, label]) => ({ value, label })) }, VIEW_BY,
        { key: 'dates', label: 'Dates', type: 'dates', plan },
        ...several('group', 'Cost group', f.groups.length ? [...groupOptions(f.groups), { value: 'none', label: 'None' }] : [], false), ...several('workstream', 'Workstream', f.workstreams, false), ...several('team', 'Delivery team', choices(f.teams), false),
        ...several('role', 'Role', choices(f.roles)), ...several('roleType', 'Role type', choices(f.types)), ...several('grade', 'Grade', f.grades), ...several('line', 'Line', choices(f.lines)), { key: 'status', label: 'Line status', many: true, more: true, options: LINE_STATUSES },
        { key: 'kind', label: 'Kind', more: true, options: [{ value: 'people', label: 'People' }, { value: 'other', label: 'Other costs' }] }, ...several('currency', 'Entered in', f.currencies),
        { key: 'costFrom', label: 'Row total from', type: 'number', more: true }, { key: 'costTo', label: 'Row total to', type: 'number', more: true },
      ]} /></div>
      {!costs.rows.length ? <div className="border-t border-line bg-surface px-6"><Empty title={query ? 'No costs match these filters' : 'Nothing costs anything yet'}>{query ? 'Change or clear the filters to see more. Filters on teams, roles and grades leave out other costs.' : 'Costs appear once a line has a delivery team or another cost.'}</Empty></div> : (
        <PeriodGrid label="Cost by period" first={SPLITS[split]} columns={['Total', 'Share']} periods={periods} stale={view.isPlaceholderData}>
          <Bars cells={costs.cells} currency={plan.currency} periods={periods} />
          <tr className="h-11 font-semibold"><NameCell className="pl-6! font-semibold">All shown</NameCell><td className={cell}><Amount value={costs.total} label="All shown, total" onClick={() => setOpen({})} /></td><td className={cell} />
            {costs.cells.map((v, i) => <td key={i} className={`${cell} border-l`}>{Number(v) ? <Amount value={v} label={`All shown, ${periodLabel(periods[i]!)} ${periods[i]!.group}`} onClick={() => setOpen({ period: periods[i]! })} /> : <span className="font-normal text-quiet">–</span>}</td>)}</tr>
          {costs.rows.map((r) => <tr key={r.key} className="h-12">
            <NameCell className="pl-6! leading-tight">{split === 'line' && linked ? <Link to="/plans/$plan/project" params={{ plan: planId }} search={{ open: r.key }} title={r.name} className="block truncate text-slate underline decoration-line underline-offset-3 hover:decoration-current">{r.name}</Link> : <span title={r.name} className={`block truncate ${r.key === 'none' || r.key === 'other' ? 'text-quiet' : ''}`}>{r.name}</span>}{r.detail && <span className="block truncate text-[13px] text-quiet">{split === 'group' ? `Inside ${r.detail}` : r.detail}</span>}</NameCell>
            <td className={cell}><Amount value={r.total} label={`${r.name}, total`} onClick={() => setOpen({ row: r })} className="font-medium" /></td>
            <td className={cell}>{share(r.total) > 0 && share(r.total) < 0.01 ? 'under 1' : Math.round(share(r.total) * 100)}%<span aria-hidden className="mt-1 block h-[3px] rounded-full bg-raised"><span className="block h-full rounded-full bg-bar" style={{ width: `${Math.max(0, share(r.total)) * 100}%` }} /></span></td>
            {r.cells.map((v, i) => <td key={i} className={`${cell} border-l`}>{Number(v) ? <Amount value={v} label={`${r.name}, ${periodLabel(periods[i]!)} ${periods[i]!.group}`} onClick={() => setOpen({ row: r, period: periods[i]! })} /> : <span className="text-quiet">–</span>}</td>)}
          </tr>)}
        </PeriodGrid>)}
      {open && <Breakdown plan={plan} title={open.row?.name ?? 'All costs shown'} when={open.period ? dateRange(open.period.from, open.period.to) : dateRange(from, to)} path={`${base}/breakdown`} onClose={() => setOpen(undefined)}
        question={{ ...filter, row: open.row?.key, periodFrom: open.period?.from, periodTo: open.period?.to }} />}
    </main>
  );
}

/** The same outline as the forecast on the Budget page. The figures are in the row below. */
function Bars({ cells, currency, periods }: { cells: string[]; currency: string; periods: PeriodView[] }) {
  const peak = Math.max(1, ...cells.map(Number));
  return <tr aria-hidden><td className="sticky left-0 z-10 border-b border-line bg-surface pl-6 text-[13px] text-quiet">Cost by period</td><td colSpan={2} className="border-b border-line" />
    {cells.map((v, i) => <td key={i} className="h-[70px] border-b border-l border-line px-2 align-bottom" title={`${periodLabel(periods[i]!)}: ${currency} ${moneyExact(v)}`}>{Number(v) > 0 && <span className="grow-up mx-auto block w-5 rounded-t-[3px] border-[1.5px] border-b-0 border-quiet" style={{ height: `${(Number(v) / peak) * 56}px` }} />}</td>)}</tr>;
}
