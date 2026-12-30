import { useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { PlanSummary } from '@falcon/shared';
import { get } from '../api.ts';
import { JOURNEYS, LANES, STAGES, journeyFor, mayDo, mayOpen, pageName, type Journey, type JourneyStep } from '../journeys.ts';
import { Segments } from '../components/ui.tsx';
import { recentPaths } from '../navigation.ts';
import { useSession } from '../session.ts';

const link = 'text-slate underline underline-offset-3';
/** Names on the screen are in [brackets]. */
const words = (text: string): ReactNode[] => text.split(/\[([^\]]+)\]/).map((part, i) => (i % 2 ? <strong key={i} className="font-semibold">{part}</strong> : part));
const roles = (lane: string) => (lane === 'Finance' ? 'Finance' : `${lane}s`);

/** Who does what in Falcon and in which order, then one journey at a time. */
export function Help() {
  const { access, username } = useSession();
  const { journey: chosen } = useSearch({ from: '/help' });
  const journey = JOURNEYS.find((j) => j.id === chosen) ?? journeyFor(access);
  const detail = useRef<HTMLElement>(null);
  const planId = recentPaths(username).map((p) => /^\/plans\/([^/]+)\//.exec(p)?.[1]).find((id) => id);
  const plan = useQuery({ queryKey: ['plan', planId], queryFn: () => get<PlanSummary>(`/plans/${planId}`), enabled: !!planId, retry: false }).data;
  const show = () => requestAnimationFrame(() => { detail.current?.focus({ preventScroll: true }); detail.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });
  return (
    <main className="w-full max-w-[1280px] px-6 pt-5 pb-10">
      <h1>Help</h1>
      <p className="mt-1 max-w-[74ch] text-quiet">How work moves through Falcon, from left to right. Choose a job to see its steps.</p>
      <JobPicker journey={journey} />
      <Flow journey={journey} onChoose={show} />
      <section ref={detail} tabIndex={-1} aria-labelledby="journey" className="mt-8 border-t border-line pt-7 scroll-my-6 outline-none! shadow-none!">
        <Steps journey={journey} plan={plan} onChoose={show} />
      </section>
      <Everywhere />
    </main>
  );
}

/** The jobs in the space a phone has. */
function JobPicker({ journey }: { journey: Journey }) {
  const { access } = useSession(), navigate = useNavigate();
  return (
    <div className="mt-5 grid max-w-[420px] gap-1 lg:hidden"><label htmlFor="job" className="font-medium">Job</label>
      <select id="job" className="control" value={journey.id} onChange={(e) => void navigate({ to: '/help', search: { journey: e.target.value } })}>
        {LANES.map((lane) => <optgroup key={lane} label={lane}>{JOURNEYS.filter((j) => j.lane === lane).map((j) => <option key={j.id} value={j.id}>{j.title}{mayDo(access, j) ? '' : ', needs other access'}</option>)}</optgroup>)}
      </select>
    </div>
  );
}

/** One column for each stage of the work. It starts with the jobs the reader can do, because those are the ones they came for. */
function Flow({ journey, onChoose }: { journey: Journey; onChoose: () => void }) {
  const { access } = useSession(), navigate = useNavigate();
  const mine = JOURNEYS.filter((j) => mayDo(access, j)), some = mine.length < JOURNEYS.length;
  const [wide, setWide] = useState(false), all = wide || !mine.includes(journey);
  const columns = STAGES.map((stage, i) => ({ stage, jobs: (all ? JOURNEYS : mine).filter((j) => j.stage === i).sort((a, b) => LANES.indexOf(a.lane) - LANES.indexOf(b.lane)) })).filter((c) => c.jobs.length);
  return (
    <nav aria-label="Jobs in Falcon" className="mt-5 max-lg:hidden">
      {some && <div className="mb-5 flex"><Segments label="Show" value={all ? 'all' : 'mine'} options={[['mine', 'Your jobs'], ['all', 'Everyone’s jobs']] as const} onChange={(v) => { setWide(v === 'all'); if (v === 'mine' && !mine.includes(journey)) void navigate({ to: '/help', search: {} }); }} /></div>}
      <ol className="grid gap-x-5" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, ${columns.length < 4 ? '240px' : '1fr'}))` }}>
        {columns.map(({ stage, jobs }, i) => <li key={stage}>
          <h2 className="relative mb-3 flex items-center gap-2.5 text-[14px]!"><span className="shrink-0">{stage}</span>
            {i < columns.length - 1 && <svg aria-hidden viewBox="0 0 8 10" className="-mr-3 ml-auto h-2.5 w-2 shrink-0 text-quiet"><path d="m2 1 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>}</h2>
          <ul className="grid gap-2">{jobs.map((j) => { const here = j === journey, can = mine.includes(j), next = journey.leadsTo?.includes(j.id); return (
            <li key={j.id}><Link to="/help" search={{ journey: j.id }} onClick={onChoose} aria-current={here ? 'true' : undefined}
              className={`block rounded-[6px] border px-3 py-2 leading-tight ${here ? 'border-slate bg-slate text-on-slate' : can ? 'border-line bg-surface hover:border-slate' : 'border-dashed border-quiet/60 text-quiet hover:text-ink'}`}>
              <span className="block font-medium">{j.title}</span>
              <span className={`mt-0.5 block text-[13px] ${here ? '' : 'text-quiet'}`}>{j.lane}{next && ', next'}{!can && <span className="sr-only">, needs access you do not have</span>}</span>
            </Link></li>); })}</ul>
        </li>)}
      </ol>
      {all && some && <p className="mt-3 text-[13px] text-quiet">Dashed jobs need access you do not have.</p>}
    </nav>
  );
}

function Steps({ journey, plan, onChoose }: { journey: Journey; plan: PlanSummary | undefined; onChoose: () => void }) {
  const { access } = useSession();
  const can = mayDo(access, journey), n = journey.steps.length;
  const after = JOURNEYS.filter((j) => journey.leadsTo?.includes(j.id));
  const inPlan = journey.steps.some((s) => s.to.includes('$plan') && mayOpen(access, s));
  const others = (title: string, list: Journey[]) => list.length > 0 && <div><dt className="text-quiet">{title}</dt>{list.map((j) => <dd key={j.id} className="py-0.5 leading-6"><Link to="/help" search={{ journey: j.id }} onClick={onChoose} className={`inline-block ${link}`}>{j.title}</Link>{j.lane !== journey.lane && <span className="text-quiet">, {roles(j.lane)}</span>}</dd>)}</div>;
  return <>
    <h2 id="journey" className="text-[20px]!">{journey.title}</h2>
    <p className="mt-1 max-w-[74ch]">{journey.why}</p>
    {!can && <p className="mt-1 max-w-[74ch] text-quiet">{roles(journey.lane)} {journey.lane === 'Finance' ? 'does' : 'do'} this, and your account does not cover all of it. <Link to="/access" className={link}>See your access</Link></p>}
    <ol className="mt-6 grid lg:grid-flow-col lg:auto-cols-fr">
      {journey.steps.map((s, i) => (
        <li key={i} className="relative pb-6 pl-11 last:pb-0 lg:pt-11 lg:pr-7 lg:pb-0 lg:pl-0">
          {i < n - 1 && <span aria-hidden className="absolute top-7 bottom-0 left-[13px] w-0.5 bg-bar lg:top-[13px] lg:right-0 lg:bottom-auto lg:left-7 lg:h-0.5 lg:w-auto" />}
          <span aria-hidden className={`absolute top-0 left-0 grid size-7 place-items-center rounded-full border-2 border-slate text-[13px] font-semibold ${can ? 'bg-slate text-on-slate' : 'text-slate'}`}>{i + 1}</span>
          <h3 className="font-semibold">{s.to === journey.steps[i - 1]?.to ? <span className="font-normal text-quiet">Still on {pageName(s.to)}</span> : <PageLink step={s} plan={plan} />}</h3>
          <p className="mt-1 max-w-[56ch]">{words(s.does)}</p>
          {s.tip && <p className="mt-1.5 max-w-[56ch] text-[13px] text-quiet">{words(s.tip)}</p>}
        </li>))}
    </ol>
    <dl className="mt-7 flex flex-wrap gap-x-14 gap-y-4 empty:hidden">{others('Comes next', after)}</dl>
    {inPlan && <p className="mt-5 text-[13px] text-quiet">{plan ? `Links to pages inside a plan open ${plan.name}, the last one you were in.` : 'Links to pages inside a plan open your list of plans. Choose one there.'}</p>}
  </>;
}

function PageLink({ step, plan }: { step: JourneyStep; plan: PlanSummary | undefined }) {
  const { access } = useSession(), name = pageName(step.to);
  if (!mayOpen(access, step)) return <>{name}</>;
  if (step.to.includes('$plan') && !plan) return <Link to="/plans" className={link}>{name}</Link>;
  return <Link to={step.to} params={{ plan: plan?.id } as never} className={link}>{name}</Link>;
}

const MAC = /Mac|iP(hone|ad|od)/.test(navigator.platform);
const EVERYWHERE: [string, string][] = [
  ['Find or add anything', `Press ${MAC ? '⌘' : 'Ctrl'} and K. Type part of a name to open it, or choose what to add.`],
  ['Narrow what you see', 'Lists and grids have filters. They stay in the address, so you can send someone the exact view.'],
  ['See where a figure comes from', 'Choose a cost or a number of days to see how it was worked out.'],
  ['Take it to Excel', 'Choose [Export to Excel] beside the title. The file has a summary and only what your filters show.'],
  ['If someone else got there first', 'Falcon never overwrites their change. It tells you what changed, and you decide.'],
  ['Your account', 'Open the menu under your name to change your password or see what you have access to.'],
];
const Everywhere = () => (
  <section aria-labelledby="everywhere" className="mt-10 border-t border-line pt-7">
    <h2 id="everywhere">On every page</h2>
    <dl className="mt-4 grid gap-x-12 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">{EVERYWHERE.map(([title, text]) => <div key={title}><dt className="font-semibold">{title}</dt><dd className="mt-0.5 max-w-[52ch] text-quiet">{words(text)}</dd></div>)}</dl>
  </section>
);
