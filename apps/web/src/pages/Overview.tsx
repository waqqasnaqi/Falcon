import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { canAccess, hasPermission, type OverviewView, type PeriodView, type SetupStep, type StreamView } from '@falcon/shared';
import { get, refresh, toQuery } from '../api.ts';
import { CostOutlook } from '../components/CostOutlook.tsx';
import { FilterBar } from '../components/FilterBar.tsx';
import { BarRow, NameCell, PeriodGrid, VIEW_BY, periodLabel } from '../components/PeriodGrid.tsx';
import { Button, ExportButton, Failed, Loading, StatusDot, useNotify } from '../components/ui.tsx';
import { date, dateRange, money, moneyExact, plural } from '../format.ts';
import { useAccess } from '../session.ts';
import { CommitPlan, EditPlan } from './Plans.tsx';

const PAGE = { project: '/plans/$plan/project', milestones: '/plans/$plan/milestones', resourcing: '/plans/$plan/resourcing', budget: '/plans/$plan/budget', teams: '/plans/$plan/teams' } as const;
const link = 'text-slate underline decoration-line underline-offset-3 hover:decoration-current';
/** A few figures have to fit in a narrow column: 1.08m, 933k, 640. The exact amount is in the tooltip and on the Budget page. */
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 });
const brief = (v: string | number) => compact.format(Number(v)).toLowerCase();
const people = (n: number) => String(Number(n.toFixed(1)));

export function Overview() {
  const { plan: planId } = useParams({ from: '/plans/$plan/overview' });
  const filter = useSearch({ from: '/plans/$plan/overview' });
  const query = toQuery(filter);
  const access = useAccess();
  const notify = useNotify();
  const view = useQuery({ queryKey: ['overview', planId, query], queryFn: () => get<OverviewView>(`/plans/${planId}/overview?${query}`), placeholderData: keepPreviousData });
  const [editing, setEditing] = useState(false);
  const [committing, setCommitting] = useState(false);
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const v = view.data, { plan, periods, streams, costs, staffing } = v;
  const unfinished = v.steps.some((s) => !s.done);
  const canCommit = !plan.committed && plan.status !== 'Closed' && plan.lineCount > 0 && canAccess(access, 'plan.plans', 'write') && hasPermission(access, 'commit-plan');
  const about = [plan.manager && `managed by ${plan.manager}`, plan.sponsor && `sponsored by ${plan.sponsor}`].filter(Boolean).join(', ');
  const started = !!streams?.length || !!costs?.forecast.some((c) => Number(c)) || !!v.planMilestones.length;
  return (
    <main className="pb-10">
      <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-4 px-6 pt-5">
        <div className="min-w-0">
          <h1>{plan.name}</h1>
          <p className="mt-1 text-quiet"><span className="mr-2 inline-flex align-middle"><StatusDot status={plan.status} /></span><span>{plan.status}{plan.committed ? ' and committed' : ''}, {dateRange(plan.startDate, plan.endDate)}{about && `, ${about}`}</span></p>
        </div>
        <div className="flex flex-wrap gap-2"><ExportButton path={`/plans/${planId}/overview?${query}`} />{canAccess(access, 'plan.plans', 'write') && <Button onClick={() => setEditing(true)}>Edit details</Button>}{canCommit && <Button variant={unfinished ? 'plain' : 'main'} onClick={() => setCommitting(true)}>Commit plan</Button>}</div>
      </div>
      {unfinished && plan.status !== 'Closed' && <Setup steps={v.steps} planId={planId} />}

      <div className="grid gap-x-12 gap-y-8 px-6 py-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-labelledby="attention"><h2 id="attention" className="mb-2">Needs attention</h2>
          {v.attention.length ? <ul className="border-t border-line">{v.attention.map((a) => (
            <li key={a.kind} className="flex gap-3 border-b border-line py-2.5">
              <span aria-hidden className={`mt-[7px] size-2 shrink-0 rounded-full ${a.tone === 'bad' ? 'bg-bad' : 'bg-warn'}`} />
              <span className="min-w-0"><Link to={PAGE[a.page]} params={{ plan: planId }} search={a.search as never} className={`font-medium ${link}`}>{a.title}</Link><span className="block text-quiet">{a.detail}</span></span>
            </li>))}</ul> : <p className="text-quiet">{started ? 'Nothing. No late work, open places or missing figures.' : 'Nothing yet. Problems show up here once the plan has some work in it.'}</p>}
        </section>
        <div className="grid content-start gap-8">
          {v.outlook.costs && (started || v.outlook.costs.budget) && <section aria-labelledby="cost"><h2 id="cost">Cost</h2>{costs?.actual ? <CostOutlook whole={v.outlook.costs} currency={plan.currency} /> : <p className="mt-0.5 text-quiet">The forecast for the whole plan is <strong className="font-semibold text-ink">{plan.currency} {money(v.outlook.costs.forecast)}</strong>.</p>}</section>}
          {started && v.nextMilestones && <section aria-labelledby="next"><h2 id="next" className="mb-2">Next milestones</h2>
            {v.nextMilestones.length ? <ul className="grid gap-1.5">{v.nextMilestones.map((m) => <li key={m.id} className="flex items-center gap-2.5"><StatusDot status={m.status} /><span className="min-w-0 flex-1 truncate">{m.name}{m.status === 'At Risk' && <span className="text-quiet">, at risk</span>}</span><span className="text-quiet">{date(m.targetDate)}</span></li>)}
              {v.moreMilestones > 0 && <li>{canAccess(access, 'plan.milestones') ? <Link to={PAGE.milestones} params={{ plan: planId }} className={link}>{v.moreMilestones} more</Link> : <span className="text-quiet">{v.moreMilestones} more</span>}</li>}</ul>
              : <p className="text-quiet">None coming up.</p>}
          </section>}
        </div>
      </div>

      {started && <section aria-labelledby="time">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-6 pb-4"><h2 id="time">Work, cost and people over time</h2>
          <FilterBar filter={filter} fields={[VIEW_BY, { key: 'dates', label: 'Dates', type: 'dates', plan }]} /></div>
        {!periods.length ? <p className="border-t border-line bg-surface px-6 py-14 text-quiet">The last month is before the first. Change the filters to see figures.</p> : (
          <PeriodGrid fill label="Work, cost and people by period" first="Workstream" periods={periods} stale={view.isPlaceholderData}>
            {streams?.map((s) => <tr key={s.name}><NameCell className="h-12 pl-6"><Link to={PAGE.project} params={{ plan: planId }} search={{ workstream: [s.name] }} title={s.name} className={`block truncate ${link}`}>{s.name}</Link><Condition s={s} /></NameCell>
              <BarRow periods={periods} startDate={s.from} endDate={s.to} label={s.lines ? plural(s.lines, 'line') : ''} marks={s.milestones} /></tr>)}
            {v.planMilestones.length > 0 && <tr><NameCell className="h-12 pl-6">{streams ? 'Other milestones' : 'Milestones'}</NameCell><BarRow periods={periods} startDate={null} endDate={null} label="" marks={v.planMilestones} /></tr>}
            {costs && <Pair periods={periods} title={`Cost, ${plan.currency}`} link={costs.actual ? <Link to={PAGE.budget} params={{ plan: planId }} className={link}>Open budget</Link> : undefined}
              plan={['Forecast', costs.forecast.map(Number)]} got={costs.actual && ['Actual', costs.actual.map((a) => (a === null ? null : Number(a)))]} show={brief} exact={(n) => moneyExact(String(n))} />}
            {staffing && staffing.some((s) => s.needed || s.filled) && <Pair periods={periods} title="People, full-time equivalents" link={<Link to={PAGE.resourcing} params={{ plan: planId }} className={link}>Open resourcing</Link>}
              plan={['Needed', staffing.map((s) => s.needed)]} got={['Assigned', staffing.map((s) => s.filled)]} show={people} exact={(n) => String(Number(n.toFixed(2)))} />}
          </PeriodGrid>)}
      </section>}
      {committing && <CommitPlan plan={plan} onClose={() => setCommitting(false)} />}
      {editing && <EditPlan plan={plan} onClose={() => setEditing(false)} onDone={async () => { await refresh(); setEditing(false); notify({ message: 'Plan saved' }); }} />}
    </main>
  );
}

const Condition = ({ s }: { s: StreamView }) => {
  const parts = [s.delayed && `${s.delayed} delayed`, s.atRisk && `${s.atRisk} at risk`, s.complete && `${s.complete} complete`].filter(Boolean);
  return <span className="flex items-center gap-1.5 text-[13px] text-quiet">{(s.delayed > 0 || s.atRisk > 0) && <StatusDot status={s.delayed ? 'Delayed' : 'At Risk'} />}{parts.join(', ')}</span>;
};

/** What was planned as an outline and what there is as a solid bar, with both figures underneath. */
function Pair({ periods, title, link: more, plan, got, show, exact }: { periods: PeriodView[]; title: string; link?: ReactNode; plan: [string, number[]]; got: [string, (number | null)[]] | null; show: (n: number) => string; exact: (n: number) => string }) {
  const peak = Math.max(1e-9, ...plan[1], ...(got?.[1] ?? []).map((n) => n ?? 0));
  const height = (n: number) => `${Math.max(0, n / peak) * 64}px`;
  return (
    <tr>
      <NameCell className="pl-6 align-bottom"><span className="block pt-4 font-medium">{title}</span>{more && <span className="block text-[13px]">{more}</span>}
        <span className="mt-5 flex items-center gap-2 leading-5"><span aria-hidden className="size-3 rounded-[3px] border-[1.5px] border-quiet" />{plan[0]}</span>
        <span className="mb-2 flex items-center gap-2 leading-5">{got && <><span aria-hidden className="size-3 rounded-[3px] bg-have" />{got[0]}</>}</span></NameCell>
      {periods.map((p, i) => {
        const [a, b] = [plan[1][i]!, got?.[1][i] ?? null];
        return (
          <td key={p.key} className="border-b border-l border-line px-1.5 pb-2 text-right align-bottom text-[13px]" title={`${periodLabel(p)}: ${plan[0].toLowerCase()} ${exact(a)}${b === null ? '' : `, ${got![0].toLowerCase()} ${exact(b)}`}`}>
            <span aria-hidden className="grow-up mb-1.5 flex h-[66px] items-end justify-center gap-0.5 border-b border-line">
              {a > 0 && <span className="w-full max-w-4 rounded-t-[3px] border-[1.5px] border-b-0 border-quiet" style={{ height: height(a) }} />}{b !== null && b > 0 && <span className="w-full max-w-4 rounded-t-[3px] bg-have" style={{ height: height(b) }} />}
            </span>
            <span className="block leading-5 text-quiet"><span className="sr-only">{plan[0]} </span>{show(a)}</span>
            <span className="block leading-5 font-medium">{b === null ? '\u00a0' : <><span className="sr-only">{got![0]} </span>{show(b)}</>}</span>
          </td>
        );
      })}
    </tr>
  );
}

const STEP: Record<SetupStep['key'], { page: keyof typeof PAGE; todo: string; missing?: (n: number) => string }> = {
  roles: { page: 'teams', todo: 'Add roles and their rates', missing: (n) => `${plural(n, 'role')} without a rate` }, teams: { page: 'teams', todo: 'Add delivery teams' },
  lines: { page: 'project', todo: 'Add lines of work' }, work: { page: 'project', todo: 'Give each line a team', missing: (n) => `${plural(n, 'line')} without one` },
  people: { page: 'resourcing', todo: 'Assign people' }, budget: { page: 'budget', todo: 'Set the budget' },
};
/** Shown until everything is in place, then gone. The first open step is the one to do next. */
function Setup({ steps, planId }: { steps: SetupStep[]; planId: string }) {
  const next = steps.find((s) => !s.done)!;
  return (
    <section aria-labelledby="setup" className="mx-6 mt-5 rounded-[8px] border border-line bg-surface px-5 py-4">
      <h2 id="setup">Finish setting up <span className="font-normal text-quiet">{steps.filter((s) => s.done).length} of {steps.length} done</span></h2>
      <ol className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-x-6 gap-y-3">{steps.map((s) => {
        const { page, todo, missing } = STEP[s.key];
        return <li key={s.key} className="flex gap-2.5">
          {s.done ? <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 size-4 shrink-0 text-good"><circle cx="8" cy="8" r="8" fill="currentColor" /><path d="m4.6 8.3 2.3 2.3 4.5-4.8" fill="none" stroke="var(--surface)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
            : <span aria-hidden className={`mt-0.5 size-4 shrink-0 rounded-full border-[1.5px] ${s === next ? 'border-slate' : 'border-quiet/60'}`} />}
          <span>{s.done ? <span className="text-quiet">{todo}<span className="sr-only">, done</span></span> : <Link to={PAGE[page]} params={{ plan: planId }} className={`${link} ${s === next ? 'font-semibold' : ''}`}>{todo}</Link>}
            {!s.done && s.left > 0 && missing && <span className="block text-[13px] text-quiet">{missing(s.left)}</span>}</span>
        </li>; })}</ol>
    </section>
  );
}
