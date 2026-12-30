import { Suspense, type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query';
import { lazyRouteComponent, useNavigate, useRouterState } from '@tanstack/react-router';
import { Dialog as D } from 'radix-ui';
import { canAccess, type PlansView, type PlanSummary, type SearchKind, type SearchResult, type SearchView } from '@falcon/shared';
import { get, messageOf } from '../api.ts';
import { date } from '../format.ts';
import { ADMIN_PAGES, CAPACITY_PAGES, MAIN_PAGES, PLAN_PAGES, placeAt, planHome, recentPaths, type Place } from '../navigation.ts';
import { useSession } from '../session.ts';
import type { Adding } from './QuickAdd.tsx';
import { StatusDot } from './ui.tsx';

/** Holds the forms of several pages, so it is fetched when something is first added. */
const QuickAdd = lazyRouteComponent(() => import('./QuickAdd.tsx'), 'QuickAdd');

interface Option { key: string; label: string; detail?: string | undefined; note?: ReactNode; run: () => void }
interface Group { title: string; options: Option[]; more?: boolean }
const TITLES: Record<SearchKind, string> = { plan: 'Plans', line: 'Lines', milestone: 'Milestones', team: 'Delivery teams', person: 'People', 'organisation-team': 'Teams in the organisation' };
const MAC = /Mac|iP(hone|ad|od)/.test(navigator.platform);
/** Every word typed has to start a word in the text. */
const matches = (text: string, query: string) => { const words = text.toLowerCase().split(/\s+/); return query.toLowerCase().split(/\s+/).every((q) => words.some((w) => w.startsWith(q))); };
const together = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(', ');

/** Finds anything, goes anywhere and adds anything, from every page. */
export function Finder({ planId }: { planId?: string | undefined }) {
  const { access, canBookLeave } = useSession();
  const name = canBookLeave || (['plan.plans', 'plan.project', 'plan.milestones', 'people.directory'] as const).some((p) => canAccess(access, p, 'write')) ? 'Search or add' : 'Search';
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<Adding>();
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      // Never on top of another dialog: someone may be halfway through a form.
      setOpen((now) => !now && !document.querySelector('[role=dialog]'));
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  return (
    <>
      <button type="button" aria-keyshortcuts={MAC ? 'Meta+K' : 'Control+K'} onClick={() => setOpen(true)} className="flex h-8 shrink-0 items-center gap-2 rounded-[5px] border border-line bg-ground px-2.5 text-quiet hover:text-ink max-sm:ml-auto max-sm:size-9 max-sm:justify-center max-sm:px-0">
        <Glass /><span className="max-lg:sr-only">{name}</span><kbd aria-hidden className="ml-3 font-sans text-[12px] max-lg:hidden">{MAC ? '⌘ K' : 'Ctrl K'}</kbd>
      </button>
      {open && <Palette name={name} planId={planId} onClose={() => setOpen(false)} onAdd={(a) => { setOpen(false); setAdding(a); }} />}
      {adding && <Suspense><QuickAdd adding={adding} onClose={() => setAdding(undefined)} /></Suspense>}
    </>
  );
}
const Glass = () => <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><circle cx="7" cy="7" r="4.6" /><path d="m10.6 10.6 3.2 3.2" /></svg>;

function Palette({ name, planId, onClose, onAdd }: { name: string; planId?: string | undefined; onClose: () => void; onAdd: (a: Adding) => void }) {
  const { access, username, canBookLeave } = useSession();
  const navigate = useNavigate();
  const here = useRouterState({ select: (s) => s.location.pathname });
  const id = useId();
  const [text, setText] = useState('');
  /** Set while choosing which plan a new line or milestone belongs to. */
  const [asking, setAsking] = useState<'line' | 'milestone'>();
  const [chosen, setChosen] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const typed = text.trim().replace(/\s+/g, ' '), query = useSettled(typed);
  const may = { plans: canAccess(access, 'plan.plans'), line: canAccess(access, 'plan.project', 'write'), milestone: canAccess(access, 'plan.milestones', 'write') };

  const found = useQuery({ queryKey: ['search', query], queryFn: () => get<SearchView>(`/search?${new URLSearchParams({ q: query })}`), enabled: !!query && !asking, placeholderData: keepPreviousData });
  const plans = useQuery({ queryKey: ['plans', ''], queryFn: () => get<PlansView>('/plans'), enabled: may.plans && !planId && (may.line || may.milestone) });
  const plan = useQuery({ queryKey: ['plan', planId], queryFn: () => get<PlanSummary>(`/plans/${planId}`), enabled: !!planId });
  const openPlans = plans.data?.plans.filter((p) => p.status !== 'Closed') ?? [];

  const go = (place: Place) => { onClose(); void navigate({ to: place.to, params: { plan: place.planId } } as never); };
  const visit = (r: SearchResult, kind: SearchKind) => {
    onClose();
    const params = { plan: r.planId ?? r.id }, q = r.name.slice(0, 100);
    switch (kind) {
      case 'plan': return void navigate({ to: planHome(access), params });
      case 'line': return void navigate({ to: '/plans/$plan/project', params, search: { open: r.id } });
      case 'milestone': return void navigate({ to: '/plans/$plan/milestones', params, search: { q } });
      case 'team': return void navigate({ to: '/plans/$plan/teams', params });
      case 'person': return void navigate({ to: '/people', search: { q } });
      case 'organisation-team': return void navigate({ to: '/capacity/teams', search: { team: [r.id] } });
    }
  };
  const addTo = (kind: 'line' | 'milestone') => {
    if (planId) return onAdd({ kind, planId });
    if (openPlans.length === 1) return onAdd({ kind, planId: openPlans[0]!.id });
    setAsking(kind); setText(''); setChosen(undefined);
  };

  const recent = recentPaths(username).filter((p) => p !== here).flatMap((path) => { const place = placeAt(path, access); return place ? [{ path, place }] : []; }).slice(0, 5);
  const names = useQueries({ queries: recent.map(({ place }) => ({ queryKey: ['plan', place.planId], queryFn: () => get<PlanSummary>(`/plans/${place.planId}`), enabled: !!place.planId })) });

  const adds: (Option | false)[] = [
    may.line && (!!planId || openPlans.length > 0) && { key: 'add-line', label: 'Add line', detail: planId ? plan.data?.name : openPlans.length === 1 ? openPlans[0]!.name : 'Choose a plan next', run: () => addTo('line') },
    may.milestone && (!!planId || openPlans.length > 0) && { key: 'add-milestone', label: 'Add milestone', detail: planId ? plan.data?.name : openPlans.length === 1 ? openPlans[0]!.name : 'Choose a plan next', run: () => addTo('milestone') },
    canAccess(access, 'plan.plans', 'write') && { key: 'add-plan', label: 'Create plan', run: () => onAdd({ kind: 'plan' }) },
    canAccess(access, 'people.directory', 'write') && { key: 'add-person', label: 'Add person', run: () => onAdd({ kind: 'person' }) },
    canBookLeave && { key: 'add-leave', label: 'Book leave', run: () => onAdd({ kind: 'leave' }) },
  ];
  const allAdds = adds.filter((a) => a !== false);
  const pages: Option[] = [
    ...(planId ? PLAN_PAGES.filter((p) => p.may(access)).map((p) => ({ key: p.to, label: p.label, detail: plan.data?.name, run: () => go({ ...p, group: '', planId }) })) : []),
    ...MAIN_PAGES.filter((p) => p.may(access) && p.to !== '/capacity' && p.to !== '/admin').map((p) => ({ key: p.to, label: p.label, run: () => go({ ...p, group: '' }) })),
    ...CAPACITY_PAGES.filter((p) => p.may(access)).map((p) => ({ key: p.to, label: p.label, detail: 'Capacity', run: () => go({ ...p, group: 'Capacity' }) })),
    ...ADMIN_PAGES.filter((p) => p.may(access)).map((p) => ({ key: p.to, label: p.label, detail: 'Admin', run: () => go({ ...p, group: 'Admin' }) })),
    { key: '/help', label: 'Help', detail: 'How to use Falcon', run: () => { onClose(); void navigate({ to: '/help' }); } },
  ];
  // Pages and actions are known at once and stay on top, so nothing moves under someone's finger when results arrive.
  const groups: Group[] = (asking ? [{ title: 'Plans', options: openPlans.filter((p) => !typed || matches(p.name, typed)).map((p) => ({ key: p.id, label: p.name, note: <State status={p.status} />, run: () => onAdd({ kind: asking, planId: p.id }) })) }]
    : !typed ? [
      { title: 'Recent', options: recent.flatMap(({ path, place }, i) => (place.planId && !names[i]!.data ? [] : [{ key: `recent-${path}`, label: names[i]!.data?.name ?? place.label, detail: place.planId ? place.label : place.group, run: () => go(place) }])) },
      { title: 'Add', options: allAdds },
    ] : [
      { title: 'Pages', options: pages.filter((p) => matches(`${p.label} ${p.detail === 'Capacity' ? p.detail : ''}`, typed)) },
      { title: 'Add', options: allAdds.filter((a) => matches(`${a.label} new add create`, typed)) },
      ...(found.data?.groups ?? []).map(({ kind, results, more }) => ({ title: TITLES[kind], more, options: results.map((r) => ({
        key: r.id, label: r.name, detail: together(r.detail, r.planName),
        note: r.date ? <span className="flex items-center gap-2"><State status={r.status} />{date(r.date)}</span> : <State status={r.status} />, run: () => visit(r, kind),
      })) })),
    ]).filter((g) => g.options.length);
  const options = groups.flatMap((g) => g.options);
  const active = options.find((o) => o.key === chosen) ?? options[0];
  const waiting = !asking && !!typed && (query !== typed || found.isFetching);
  const optionId = (key: string) => `${id}-${key}`;

  useEffect(() => { if (chosen) list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [chosen]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const i = options.findIndex((o) => o.key === active?.key), n = options.length;
      if (n) setChosen(options[(i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n]!.key);
    } else if (e.key === 'Enter') { e.preventDefault(); active?.run(); }
    else if (e.key === 'Backspace' && !text && asking) setAsking(undefined);
  };
  const label = asking ? `Which plan is the ${asking} for?` : name;
  return (
    <D.Root open onOpenChange={(now) => !now && onClose()}>
      <D.Portal>
        <D.Overlay className="fade-in fixed inset-0 z-40 bg-[rgb(10_20_28/.45)]" />
        <D.Content aria-describedby={undefined} className="dialog-in fixed top-[12vh] left-1/2 z-50 flex max-h-[70vh] w-[calc(100%-2rem)] max-w-[620px] -translate-x-1/2 flex-col overflow-hidden rounded-[8px] bg-surface shadow-panel max-sm:top-3 max-sm:max-h-[calc(100dvh-1.5rem)] max-sm:w-[calc(100%-1.5rem)]">
          <D.Title className="sr-only">{label}</D.Title>
          <div className="flex shrink-0 items-center gap-3 border-b border-line px-4 text-quiet">
            <Glass />
            <input role="combobox" aria-label={label} aria-expanded={options.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={active && optionId(active.key)} autoFocus autoComplete="off" spellCheck={false} maxLength={100}
              placeholder={asking ? label : name === 'Search' ? 'Search, or go to a page' : 'Search, go to a page, or add something'} value={text} onChange={(e) => { setText(e.target.value); setChosen(undefined); }} onKeyDown={onKeyDown}
              className="h-13 min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none! shadow-none! placeholder:text-quiet" />
            <D.Close className="-mr-2 rounded-[5px] px-2 py-1 hover:bg-raised">Close</D.Close>
          </div>
          <div ref={list} id={`${id}-list`} role="listbox" aria-label="Results" className="min-h-0 overflow-y-auto p-2 empty:hidden">
            {groups.map((g, i) => (
              <div key={g.title} role="group" aria-labelledby={`${id}-group-${i}`} className="pb-2 last:pb-0">
                <div id={`${id}-group-${i}`} role="presentation" className="px-2.5 pt-1.5 pb-1 text-[13px] text-quiet">{g.title}{g.more && <span>, closest {g.options.length}. Add a word to narrow them</span>}</div>
                {g.options.map((o) => (
                  <div key={o.key} id={optionId(o.key)} role="option" aria-selected={o === active} onMouseMove={() => o !== active && setChosen(o.key)} onClick={o.run}
                    className={`flex cursor-pointer items-center gap-4 rounded-[5px] px-2.5 py-2 ${o === active ? 'bg-bar/25' : ''}`}>
                    <span className="min-w-0 flex-1 truncate"><span className="font-medium">{o.label}</span>{' '}{o.detail && <span className="ml-2.5 text-quiet max-sm:ml-0 max-sm:block max-sm:truncate max-sm:text-[13px]">{o.detail}</span>}</span>
                    {o.note && <span className="shrink-0 text-[13px] text-quiet">{o.note}</span>}
                  </div>))}
              </div>))}
          </div>
          {!options.length && <p className="px-4.5 py-5 text-quiet">{found.error && !asking ? messageOf(found.error) : waiting || (asking && plans.isPending) ? 'Searching…' : typed ? `Nothing matches “${typed}”. Try fewer words, or part of a name.` : 'Type the name of something to find it.'}</p>}
          {found.error && options.length > 0 && !asking && !!typed && <p className="border-t border-line px-4.5 py-3 text-bad">{messageOf(found.error)}</p>}
          <p role="status" className="sr-only">{typed && !waiting ? `${options.length} ${options.length === 1 ? 'result' : 'results'}` : ''}</p>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
const State = ({ status }: { status: string | null }) => (status ? <span className="flex items-center gap-1.5"><StatusDot status={status} />{status}</span> : null);

/** The value once typing pauses. */
function useSettled(value: string) {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const timer = setTimeout(() => setSettled(value), 120); return () => clearTimeout(timer); }, [value]);
  return settled;
}
