import { useRef, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { PlanSummary } from '@falcon/shared';
import { get } from '../api.ts';
import { JOURNEYS, LANES, STAGES, journeyFor, lanesOf, mayDo, mayOpen, pageName, type Journey, type JourneyStep } from '../journeys.ts';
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
  const mine = lanesOf(access);
  const planId = recentPaths(username).map((p) => /^\/plans\/([^/]+)\//.exec(p)?.[1]).find((id) => id);
  const plan = useQuery({ queryKey: ['plan', planId], queryFn: () => get<PlanSummary>(`/plans/${planId}`), enabled: !!planId, retry: false }).data;
  const show = () => requestAnimationFrame(() => { detail.current?.focus({ preventScroll: true }); detail.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });
  return (
    <main className="mx-auto w-full max-w-[1280px] px-6 py-8">
      <h1>Help</h1>
      <p className="mt-1 max-w-[74ch] text-quiet">How work moves through Falcon, and who does what. Choose any job to see its steps. {access.superAdmin ? 'You are a SuperAdmin, so you can do all of them.' : <span className="max-lg:hidden">You can do the solid ones. The dashed ones need access you do not have.</span>}</p>
      <JobPicker journey={journey} />
      <JourneyMap journey={journey} onChoose={show} mine={mine} />
      <section ref={detail} tabIndex={-1} aria-labelledby="journey" className="mt-9 scroll-my-6 outline-none! shadow-none!">
        <Steps journey={journey} plan={plan} onChoose={show} />
      </section>
      <Everywhere />
    </main>
  );
}

/** The map in the space a phone has. */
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

const ROW = 58, INSET = 8;
/** One row for each role and one column for each stage. The lines show what makes what possible. */
function JourneyMap({ journey, onChoose, mine }: { journey: Journey; onChoose: () => void; mine: readonly string[] }) {
  const { access } = useSession();
  const at = (j: Journey) => ({ x: j.stage * 100, y: LANES.indexOf(j.lane) * ROW + ROW / 2 });
  const lines = JOURNEYS.flatMap((from) => (from.leadsTo ?? []).map((id) => {
    const to = JOURNEYS.find((j) => j.id === id)!, a = at(from), b = at(to), start = a.x + 100 - INSET, end = b.x + INSET, turn = b.x - INSET;
    // Goes straight along its own row, then turns in the gap before the next column.
    return { key: `${from.id} ${id}`, on: from === journey || to === journey, d: `M${start} ${a.y}H${turn}C${b.x} ${a.y} ${b.x} ${b.y} ${end} ${b.y}` };
  })).sort((a, b) => Number(a.on) - Number(b.on));
  return (
    <nav aria-label="Jobs in Falcon" className="mt-6 max-lg:hidden">
      <div aria-hidden className="grid grid-cols-[136px_repeat(6,minmax(0,1fr))] border-b border-line pb-2 text-quiet"><span />{STAGES.map((s) => <span key={s} className="px-[8%]">{s}</span>)}</div>
      <div className="relative">
        <svg aria-hidden viewBox={`0 0 ${STAGES.length * 100} ${LANES.length * ROW}`} preserveAspectRatio="none" className="absolute inset-y-0 right-0 left-[136px] h-full w-[calc(100%-136px)]" fill="none">
          {lines.map((l) => <path key={l.key} d={l.d} vectorEffect="non-scaling-stroke" className={l.on ? 'stroke-slate' : 'stroke-bar/70'} strokeWidth={l.on ? 2.25 : 1.25} />)}
        </svg>
        {LANES.map((lane) => (
          <div key={lane} className="grid h-[58px] grid-cols-[136px_minmax(0,1fr)] items-center border-b border-line">
            <h2 className={`text-[14px]! ${mine.includes(lane) ? '' : 'font-normal! text-quiet'}`}>{lane}</h2>
            <ul className="grid grid-cols-6 items-center">
              {JOURNEYS.filter((j) => j.lane === lane).sort((a, b) => a.stage - b.stage).map((j) => { const here = j === journey, can = mayDo(access, j); return (
                <li key={j.id} style={{ gridColumn: j.stage + 1 }} className="relative px-[8%]">
                  <Link to="/help" search={{ journey: j.id }} onClick={onChoose} aria-current={here ? 'true' : undefined}
                    className={`flex min-h-10 items-center rounded-[6px] border px-2.5 py-1 leading-tight ${here ? 'border-slate bg-slate font-medium text-on-slate' : can ? 'border-slate/60 bg-surface font-medium hover:border-slate' : 'border-dashed border-quiet/60 bg-ground text-quiet hover:text-ink'}`}>
                    {j.title}{!can && <span className="sr-only">, needs access you do not have</span>}
                  </Link>
                </li>); })}
            </ul>
          </div>))}
      </div>
    </nav>
  );
}

function Steps({ journey, plan, onChoose }: { journey: Journey; plan: PlanSummary | undefined; onChoose: () => void }) {
  const { access } = useSession();
  const can = mayDo(access, journey), n = journey.steps.length;
  const before = JOURNEYS.filter((j) => j.leadsTo?.includes(journey.id)), after = JOURNEYS.filter((j) => journey.leadsTo?.includes(j.id));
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
    <dl className="mt-7 flex flex-wrap gap-x-14 gap-y-4 empty:hidden">{others('Comes after', before)}{others('Makes possible', after)}</dl>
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
