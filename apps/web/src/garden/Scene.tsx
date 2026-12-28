import { useEffect, useMemo, useRef, useState } from 'react';
import type { GardenView, KudosView } from '@falcon/shared';
import { Button, RowMenu } from '../components/ui.tsx';
import { ago, dateTime, plural } from '../format.ts';
import { KIND_NAMES } from '../kudos.ts';
import { layOut, plantName } from './layout.ts';
import { personColour, type GardenFlower } from './engine/index.js';
import { Stage, type Hit, type Target } from './stage.ts';

const STILL = 'falcon.garden.still';
const wantsStill = () => { try { const saved = localStorage.getItem(STILL); if (saved) return saved === 'yes'; } catch { /* Storage is off. */ } return matchMedia('(prefers-reduced-motion: reduce)').matches; };
const tagLook = 'absolute top-0 left-0 invisible flex max-w-[220px] items-center gap-1.5 rounded-full border border-line bg-surface py-0.5 pr-2.5 pl-2 text-[13px] whitespace-nowrap shadow-[0_1px_4px_rgb(21_35_45/.18)] hover:border-slate focus-visible:z-10 aria-expanded:border-slate aria-expanded:bg-slate aria-expanded:text-on-slate';

export interface SceneProps {
  garden: GardenView; /** Whose island to look at. */ island: string | 'all'; person?: string | undefined;
  onPerson: (id: string | undefined) => void; onIsland: (id: string) => void; onThank: (to: { person?: string; area?: string }) => void; onEdit: (k: KudosView) => void; onRemove: (k: KudosView) => void;
  /** This browser cannot draw it. */ onFailed: () => void;
}

export default function Scene({ garden, island, person, onPerson, onIsland, onThank, onEdit, onRemove, onFailed }: SceneProps) {
  const host = useRef<HTMLDivElement>(null), panel = useRef<HTMLElement>(null), cameFrom = useRef<HTMLElement>(null);
  const [stage, setStage] = useState<Stage>();
  const [still, setStill] = useState(wantsStill), [slow, setSlow] = useState(false);
  const [tip, setTip] = useState<{ hit: Hit; x: number; y: number }>();
  const [flower, setFlower] = useState<string>();
  const month = new Date().toISOString().slice(0, 7), model = useMemo(() => layOut(garden, month), [garden, month]);
  const names = new Map(garden.people.map((p) => [p.id, p.name])), kudos = new Map(garden.kudos.map((k) => [k.id, k])), areas = new Map(garden.areas.map((a) => [a.id, a]));
  const plot = model.plots.find((p) => p.pid === person), open = plot && garden.people.find((p) => p.id === person);

  const tapped = (hit: Hit) => {
    if (hit.person) { setFlower(hit.flower); onPerson(hit.person); } else if (hit.area) onIsland(hit.area);
    else if (hit.free && areas.get(hit.free)?.thank && garden.me) onThank({ area: hit.free }); else onPerson(undefined);
  };
  const latest = useRef({ tapped, onFailed });
  latest.current = { tapped, onFailed };
  useEffect(() => {
    const closing = new AbortController();
    let mine: Stage | undefined;
    const fail = () => { if (!closing.signal.aborted) latest.current.onFailed(); };
    Stage.open(host.current!, 'The garden. Arrow keys move around, plus and minus zoom.', { onHover: (hit, x, y) => setTip((old) => (Object.keys(hit).length ? { hit, x, y } : old && undefined)), onTap: (hit) => latest.current.tapped(hit), onLost: fail, onSlow: () => { setSlow(true); setStill(true); } }, closing.signal)
      .then((s) => { mine = s; setStage(s); }).catch((e: unknown) => { console.error(e); fail(); });
    return () => { closing.abort(); mine?.close(); setStage(undefined); };
  }, []);

  useEffect(() => { if (stage) stage.still = still; }, [stage, still]);
  // A panel covers part of the picture, so what it is about moves into the rest.
  const target: Target = plot ? { person: plot.pid } : island === 'all' ? 'all' : { area: island }, key = JSON.stringify(target);
  useEffect(() => {
    if (!stage) return;
    const box = plot && panel.current, wide = matchMedia('(min-width: 640px)').matches;
    stage.cover(box && wide ? box.offsetWidth + 24 : 0, box && !wide ? box.offsetHeight : 0);
    stage.look(JSON.parse(key) as Target);
  }, [stage, key]);
  // After the view is set, so that what is in it gets drawn first.
  useEffect(() => { stage?.show(model); }, [stage, model]);
  useEffect(() => { stage?.mark({ person: plot?.pid, flower }); }, [stage, plot?.pid, flower]);
  useEffect(() => { if (plot) panel.current?.focus(); else setFlower(undefined); }, [plot?.pid]);

  const close = () => { onPerson(undefined); cameFrom.current?.focus(); cameFrom.current = null; };
  const toggle = () => { const next = !still; setStill(next); setSlow(false); try { localStorage.setItem(STILL, next ? 'yes' : 'no'); } catch { /* It lasts until the page closes. */ } };
  const round = 'grid size-9 place-items-center rounded-full border border-line bg-surface text-[18px] leading-none hover:bg-raised';
  return (
    <div ref={host} className="garden group/garden relative min-h-[420px] flex-1 overflow-hidden" onKeyDown={(e) => { if (e.key === 'Escape' && plot) close(); }}>
      {!stage && <p role="status" className="absolute inset-0 grid place-items-center text-quiet">Drawing the garden…</p>}
      {stage && garden.areas.map((a) => <Tag key={a.id} stage={stage} where={{ area: a.id }} onClick={() => onIsland(a.id)}>
        <span aria-hidden className="h-3.5 w-1 rounded-full" style={{ background: model.islands.find((i) => i.tid === a.id)!.colour }} /><strong className="truncate font-semibold">{a.name}</strong></Tag>)}
      {stage && model.plots.map((p) => <Tag key={p.pid} stage={stage} where={{ person: p.pid }} expanded={p.pid === plot?.pid} onClick={(e) => { cameFrom.current = e; onPerson(p.pid); }}>
        <span aria-hidden className="size-2.5 shrink-0 rounded-full group-data-crowded/garden:hidden" style={{ background: personColour(p.pid) }} /><span className="truncate">{names.get(p.pid)}</span>{p.pid === garden.me && <span className="font-medium">(you)</span>}<span className="opacity-75 group-data-crowded/garden:sr-only">{p.seeds.length}<span className="sr-only"> {p.seeds.length === 1 ? 'flower' : 'flowers'}</span></span></Tag>)}
      {tip && <Tip {...tip} flower={model.flowerById.get(tip.hit.flower ?? '')} kudos={kudos.get(tip.hit.flower ?? '')} name={names.get(tip.hit.person ?? '')} area={areas.get(tip.hit.area ?? tip.hit.free ?? '')} blossom={model.islands.find((i) => i.tid === tip.hit.area)?.thanks ?? 0} mayAdd={!!garden.me} />}
      {stage && <div className="absolute bottom-3 left-3 flex gap-2">
        <button type="button" className={round} aria-label="Zoom in" onClick={() => stage.zoom(1.5)}>+</button><button type="button" className={round} aria-label="Zoom out" onClick={() => stage.zoom(1 / 1.5)}>−</button>
        <button type="button" className="h-9 rounded-full border border-line bg-surface px-3.5 hover:bg-raised" onClick={() => stage.look(target)}>Fit</button>
        <button type="button" aria-pressed={still} className="h-9 rounded-full border border-line bg-surface px-3.5 hover:bg-raised aria-pressed:bg-slate aria-pressed:text-on-slate" onClick={toggle}>Pause movement</button>
        <p role="status" className={slow ? 'self-center rounded-full border border-line bg-surface px-3 py-1 text-[13px] max-sm:sr-only' : 'sr-only'}>{slow && 'Paused, because this computer draws the garden slowly'}</p>
      </div>}
      {open && plot && <aside ref={panel} tabIndex={-1} aria-label={`${open.name}’s plot`} className="panel-in absolute flex flex-col rounded-[8px] border border-line bg-surface shadow-panel outline-none max-sm:inset-x-2 max-sm:bottom-2 max-sm:max-h-[56%] sm:top-3 sm:right-3 sm:max-h-[calc(100%-24px)] sm:w-[360px]">
        <div className="flex items-start justify-between gap-3 px-4 pt-3.5 pb-3">
          <div className="min-w-0"><h2 className="truncate">{open.name}{open.id === garden.me && ' (you)'}</h2><p className="text-quiet">{areas.get(open.areaId)!.name}, {plot.seeds.length ? `${plural(plot.seeds.length, 'flower')} in bloom` : 'nothing in bloom now'}</p></div>
          <button type="button" className="-mr-1.5 rounded-[5px] px-2 py-1 text-quiet hover:bg-raised" onClick={close}>Close</button>
        </div>
        {areas.get(open.areaId)!.thank && garden.me && open.id !== garden.me && <div className="px-4 pb-3"><Button variant="main" className="w-full" onClick={() => onThank({ person: open.id })}>Thank {open.name}</Button></div>}
        {plot.seeds.length ? <ul className="min-h-0 overflow-y-auto border-t border-line">{plot.seeds.toReversed().map(({ id }) => { const k = kudos.get(id), f = model.flowerById.get(id); return k && <Flower key={id} k={k} f={f} stage={stage} chosen={id === flower} onChoose={(on) => setFlower(on ? id : undefined)} onEdit={() => onEdit(k)} onRemove={() => onRemove(k)} />; })}</ul>
          : <p className="border-t border-line px-4 py-3 text-quiet">Flowers fade after 60 days. The list keeps every thank-you.</p>}
      </aside>}
    </div>
  );
}

/** A label the stage keeps in place. A real button, so the garden can be used without a mouse. */
function Tag({ stage, where, expanded, onClick, children }: { stage: Stage; where: { person?: string; area?: string }; expanded?: boolean; onClick: (from: HTMLElement) => void; children: React.ReactNode }) {
  const at = useRef<HTMLButtonElement>(null), { person, area } = where;
  useEffect(() => stage.tag(at.current!, { ...(person && { person }), ...(area && { area }) }), [stage, person, area]);
  const hover = (on: boolean) => person && stage.mark({ hover: on ? person : '', person: expanded ? person : undefined });
  return <button ref={at} type="button" {...(expanded !== undefined && { 'aria-expanded': expanded })} className={`${tagLook} ${person ? 'min-h-6 group-data-crowded/garden:px-1.5 group-data-crowded/garden:py-0 group-data-crowded/garden:text-[12px]' : ''}`} onClick={(e) => onClick(e.currentTarget)} onFocus={() => hover(true)} onBlur={() => hover(false)}>{children}</button>;
}

const article = (what: string) => `${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what}`;
/** The mouse's shortcut to what the plot's own panel says. */
function Tip({ hit, x, y, flower, kudos, name, area, blossom, mayAdd }: { hit: Hit; x: number; y: number; flower?: GardenFlower | undefined; kudos?: KudosView | undefined; name?: string | undefined; area?: { name: string; thank: boolean } | undefined; blossom: number; mayAdd: boolean }) {
  const lines = flower && kudos ? [flower.spec.name, `${plantName(flower.spec.kind)} from ${kudos.from}, ${ago(kudos.at)}`, kudos.note && `“${kudos.note}”`, kudos.golden && 'Golden: the tenth thank-you in a month']
    : hit.area && area ? [`${area.name}’s tree`, `${plural(blossom, 'blossom')}, one for every thank-you this month`] : hit.free && area?.thank && mayAdd ? ['A free plot', `Choose it to thank someone in ${area.name}`] : hit.person && name ? [name] : [];
  if (!lines.length) return null;
  return <div aria-hidden className="pointer-events-none absolute z-20 w-max max-w-[260px] rounded-[6px] border border-line bg-surface px-3 py-2 text-[13px] shadow-panel" style={{ left: `min(${Math.round(x) + 14}px, calc(100% - 268px))`, top: `min(${Math.round(y) + 16}px, calc(100% - 110px))` }}>
    {lines.filter(Boolean).map((l, i) => <span key={i} className={`block ${i ? 'text-quiet' : 'font-semibold'}`}>{l}</span>)}</div>;
}

function Flower({ k, f, stage, chosen, onChoose, onEdit, onRemove }: { k: KudosView; f: GardenFlower | undefined; stage: Stage | undefined; chosen: boolean; onChoose: (on: boolean) => void; onEdit: () => void; onRemove: () => void }) {
  const art = useRef<HTMLSpanElement>(null), row = useRef<HTMLLIElement>(null);
  useEffect(() => { if (stage && f) stage.portrait(art.current!, f.spec, f.id); }, [stage, f?.id, f?.spec.golden]);
  useEffect(() => { if (chosen) row.current?.scrollIntoView({ block: 'nearest' }); }, [chosen]);
  return <li ref={row} onPointerEnter={() => onChoose(true)} onPointerLeave={() => onChoose(false)} className={`flex items-start gap-3 border-b border-line px-4 py-2.5 last:border-b-0 ${chosen ? 'bg-raised' : ''}`}>
    <span ref={art} aria-hidden className="h-[60px] w-[55px] shrink-0 [&>canvas]:size-full" />
    <div className="min-w-0 flex-1">
      <p className="wrap-anywhere">{k.note || KIND_NAMES[k.kind]}</p>
      <p className="text-[13px] text-quiet"><span title={dateTime(k.at)}>From {k.from}, {ago(k.at)}</span>{f && <span className="block">{f.spec.name}, {article(`${k.golden ? 'golden ' : ''}${plantName(f.spec.kind).toLowerCase()}`)}</span>}</p>
    </div>
    <RowMenu label={`Actions for the thank-you from ${k.from}`} items={[k.canEdit && { label: 'Change note', run: onEdit }, k.canRemove && { label: 'Remove', danger: true, run: onRemove }]} />
  </li>;
}
