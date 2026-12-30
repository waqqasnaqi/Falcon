import { Fragment, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { canAccess, type DemandView } from '@falcon/shared';
import { get, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { NameCell, PeriodGrid, periodLabel } from '../components/PeriodGrid.tsx';
import { Empty, ExportButton, Failed, Loading } from '../components/ui.tsx';
import { dateRange, dayCount, plural } from '../format.ts';
import { useAccess } from '../session.ts';
import { periodFields, unitFields } from './Capacity.tsx';

export function Demand() {
  const access = useAccess(), opensTeams = canAccess(access, 'plan.teams') || canAccess(access, 'plan.rates');
  const filter = useSearch({ from: '/capacity/demand' });
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['demand', query], queryFn: () => get<DemandView>(`/capacity/demand?${query}`), placeholderData: keepPreviousData });
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { periods, teams, available, demand, unlinked, plans, counted, included, deliveryTeams, from, to } = view.data;
  const short = teams.filter((t) => t.demand.some((d, i) => d - t.available[i]! > 0.005)).length;
  const narrowed = !!(filter.only || filter.deliveryTeam);
  const toggle = (id: string) => { const next = new Set(shown); if (!next.delete(id)) next.add(id); setShown(next); };
  const figures = (have: number[], need: number[], name: string, strong = false) => have.map((h, i) => {
    const gap = h - need[i]!, bad = gap < -0.005;
    return <td key={i} className={`relative h-12 border-b border-l border-line px-2 text-right leading-tight whitespace-nowrap ${bad ? 'bg-bad-soft' : ''}`}>
      <span className={`block ${bad ? 'font-semibold text-bad' : need[i] ? strong ? 'font-semibold' : '' : 'text-quiet'}`}>{bad ? `${dayCount(-gap)} short` : `${dayCount(gap)} spare`}</span>
      <span className="block text-[12px] text-quiet">{dayCount(need[i]!)} of {dayCount(h)}</span><span className="sr-only"> days needed from {name} in {periodLabel(periods[i]!)}</span></td>;
  });
  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-6 pt-5">
        <div className="min-w-0 max-sm:flex-1"><h1>Demand against capacity</h1>
          <p className="max-w-[110ch] text-quiet">Days needed by {filter.deliveryTeam ? plural(filter.deliveryTeam.length, 'chosen delivery team') : plural(counted, filter.plan ? 'plan' : 'Committed plan')} out of the days each team has, {dateRange(from, to)}. {narrowed && 'Other work the same teams do is left out. '}{short > 0 && <strong className="font-semibold text-bad">{plural(short, 'team is', 'teams are')} short.</strong>}{view.data.shortened && <span className="text-warn"> {view.data.shortened}</span>}</p></div>
        <ExportButton path={`/capacity/demand?${query}`} />
      </div>
      <div className="px-6 pt-3 pb-4"><FilterBar filter={filter} fields={[...periodFields(view.data.pis, view.data.by), ...unitFields(view.data.units, true), { key: 'show', label: 'Show', all: 'All teams', options: [{ value: 'short', label: 'Short of people' }] },
        ...(included.length > 1 || filter.only ? [{ key: 'only', label: 'Plans', all: 'All that count', many: true, options: included.map((p) => ({ value: p.id, label: p.name })) }] : []), ...(deliveryTeams.length || filter.deliveryTeam ? [{ key: 'deliveryTeam', label: 'Delivery team', many: true, more: true, options: deliveryTeams.map((t) => ({ value: t.id, label: t.name })) }] : []),
        ...(plans.length ? [{ key: 'plan', label: 'Try adding a plan', all: 'Committed only', options: plans.map((p) => ({ value: p.id, label: p.name })) }] : [])]} /></div>
      {unlinked.length > 0 && <div className="border-t border-line bg-surface px-6 py-3"><strong className="font-semibold text-warn">{dayCount(unlinked.reduce((n, u) => n + u.days, 0))} days are not counted</strong>, because these delivery teams have no organisation team:{' '}
        {unlinked.map((u, i) => <Fragment key={`${u.planId} ${u.team}`}>{i > 0 && ', '}{opensTeams ? <Link to="/plans/$plan/teams" params={{ plan: u.planId }} className="text-slate underline underline-offset-3">{u.team} in {u.plan}</Link> : `${u.team} in ${u.plan}`}</Fragment>)}.{!opensTeams && ' A plan manager can choose one.'}</div>}
      {!teams.length ? <div className="border-t border-line bg-surface px-6"><Empty title={filter.show || filter.team || filter.area || filter.portfolio || narrowed ? 'Nothing matches these filters' : 'Nothing to compare yet'}>{filter.show === 'short' ? 'No team is short of people in this period.' : narrowed ? (unlinked.length ? `The chosen work has no organisation team to compare with. ${opensTeams ? 'Follow the link above to choose one.' : 'A plan manager can choose one.'}` : 'The chosen work needs no days in this period.') : 'Put people in teams, then choose an organisation team for each delivery team in a plan.'}</Empty></div> : (
        <PeriodGrid label="Demand against capacity by period" first="Team and plan" periods={periods} stale={view.isPlaceholderData}>
          <tr><NameCell className="h-12 pl-6 font-semibold">All teams shown</NameCell>{figures(available, demand, 'all teams', true)}</tr>
          {teams.map((t) => { const open = shown.has(t.id); return <Fragment key={t.id}>
            <tr><NameCell className="h-12 pl-6"><button type="button" aria-expanded={open} disabled={!t.sources.length} onClick={() => toggle(t.id)} className="block w-full rounded-[4px] py-1 text-left leading-tight disabled:cursor-default">
              <span className={`block truncate font-medium ${t.sources.length ? 'text-slate' : ''}`}>{t.name}</span><span className="block truncate text-[13px] text-quiet">{[t.area, t.sources.length ? plural(new Set(t.sources.map((x) => x.planId)).size, 'plan') : 'no demand'].filter(Boolean).join(', ')}</span></button></NameCell>{figures(t.available, t.demand, t.name)}</tr>
            {open && t.sources.map((x) => <tr key={`${x.planId} ${x.team}`}><NameCell className="h-10 pl-10 leading-tight"><Link to="/plans/$plan/project" params={{ plan: x.planId }} className="block truncate text-slate underline underline-offset-3">{x.plan}</Link><span className="block truncate text-[13px] text-quiet">{x.team}</span></NameCell>
              {x.demand.map((v, i) => <td key={i} className={`border-b border-l border-line px-2 text-right ${v ? '' : 'text-quiet'}`}>{dayCount(v)}</td>)}</tr>)}
          </Fragment>; })}
        </PeriodGrid>)}
    </main>
  );
}
