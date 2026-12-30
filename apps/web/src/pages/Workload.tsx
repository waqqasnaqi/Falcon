import { Fragment, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import type { WorkloadView } from '@falcon/shared';
import { get, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { BarRow, NameCell, PeriodGrid, VIEW_BY, periodLabel } from '../components/PeriodGrid.tsx';
import { Empty, ExportButton, Failed, Loading } from '../components/ui.tsx';

export function Workload() {
  const filter = useSearch({ from: '/capacity/workload' });
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['workload', query], queryFn: () => get<WorkloadView>(`/workload?${query}`), placeholderData: keepPreviousData });
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { periods, people, total, facets } = view.data;
  const over = people.filter((p) => p.load.some((v) => v !== null && v > 100)).length;
  const toggle = (id: string) => { const next = new Set(shown); if (!next.delete(id)) next.add(id); setShown(next); };
  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-6 pt-5">
        <div className="min-w-0 max-sm:flex-1"><h1>Workload</h1><p className="text-quiet">Each person's busiest day in each period, across {filter.plans === 'all' ? 'all plans, drafts included' : 'Committed plans'}.{over > 0 && <> <strong className="font-semibold text-bad">{over} {over === 1 ? 'person is' : 'people are'} over 100%.</strong></>}</p></div>
        <ExportButton path={`/workload?${query}`} />
      </div>
      <div className="px-6 pt-3 pb-4"><FilterBar filter={filter} fields={[
        VIEW_BY, { key: 'q', label: 'Person', type: 'search' }, { key: 'show', label: 'Show', all: 'Everyone', options: [{ value: 'over', label: 'Over 100%' }, { value: 'free', label: 'With time free' }, { value: 'unassigned', label: 'Not assigned' }] },
        { key: 'plans', label: 'Plans', all: 'Committed only', options: [{ value: 'all', label: 'All plans' }] }, { key: 'type', label: 'Type', many: true, options: facets.types.map((t) => ({ value: t.id, label: t.name })) },
        { key: 'dates', label: 'Dates', type: 'dates', all: 'Until year end' }, { key: 'status', label: 'Status', more: true, all: 'Active', options: [{ value: 'inactive', label: 'Inactive' }] },
        ...(facets.employers.length ? [{ key: 'employer', label: 'Employer', many: true, more: true, options: facets.employers }] : []), ...(facets.locations.length ? [{ key: 'location', label: 'Location', many: true, more: true, options: facets.locations }] : []),
      ]} /></div>
      {!people.length ? <div className="border-t border-line bg-surface px-6"><Empty title={total ? 'Nobody matches these filters' : 'The directory is empty'}>{total ? 'Change or clear the filters to see more.' : 'Add people to the directory, then assign them to teams in a plan.'}</Empty></div> : (
        <PeriodGrid label="Workload by period" first="Person" periods={periods} stale={view.isPlaceholderData}>
          {people.map((p) => { const open = shown.has(p.id); return (
            <Fragment key={p.id}>
              <tr>
                <NameCell className="h-11 pl-6"><button type="button" aria-expanded={open} disabled={!p.assignments.length} onClick={() => toggle(p.id)} className="block w-full rounded-[4px] py-1 text-left leading-tight disabled:cursor-default">
                  <span className={`block truncate font-medium ${p.assignments.length ? 'text-slate' : ''}`}>{p.name}</span><span className="block truncate text-[13px] text-quiet">{p.type}, {p.assignments.length ? `${p.assignments.length} ${p.assignments.length === 1 ? 'assignment' : 'assignments'}` : 'not assigned'}</span></button></NameCell>
                {p.load.map((v, i) => <td key={i} className={`relative border-b border-l border-line px-2 text-right ${v === null ? 'bg-raised' : v > 100 ? 'bg-bad-soft font-semibold text-bad' : v ? '' : 'text-quiet'}`}>
                  {v === null ? <span className="sr-only">Not working here in {periodLabel(periods[i]!)}</span> : <>{Number(v.toFixed(2))}%<span aria-hidden className={`absolute bottom-0 left-0 h-[3px] ${v > 100 ? 'bg-bad' : 'bg-bar'}`} style={{ width: `${Math.min(v, 100)}%` }} /></>}</td>)}
              </tr>
              {open && p.assignments.map((a) => <tr key={a.id}>
                <NameCell className="h-10 pl-10 leading-tight"><Link to="/plans/$plan/resourcing" params={{ plan: a.planId }} search={{ q: p.name }} className="block truncate text-slate underline underline-offset-3">{a.planName}</Link><span className="block truncate text-[13px] text-quiet">{a.roleName}, {a.teamName}</span></NameCell>
                <BarRow periods={periods} startDate={a.startDate} endDate={a.endDate} label={`${a.allocation}%`} muted={!!a.problem} /></tr>)}
            </Fragment>); })}
        </PeriodGrid>)}
    </main>
  );
}
