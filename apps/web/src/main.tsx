import { Fragment, StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { Link, Navigate, Outlet, RouterProvider, createRootRoute, createRoute, createRouter, redirect, useParams, useRouterState } from '@tanstack/react-router';
import { DropdownMenu as M } from 'radix-ui';
import { availabilityFilter, budgetFilter, canAccess, capacityFilter, catalogueFilter, costFilter, demandFilter, historyFilter, kudosFilter, leaveFilter, organisationFilter, lineFilter, milestoneFilter, overviewFilter, personFilter, planFilter, problemFilter, resourcingFilter, userFilter, workloadFilter, workspaceHistoryFilter, seesGarden, type PlansView, type PlanSummary, type Session } from '@falcon/shared';
import { z } from 'zod';
import { api, fromQuery, get, queryClient, toQuery } from './api.ts';
import { Button, Dialog, Empty, Failed, Field, Form, Loading, Notifications, useNotify } from './components/ui.tsx';
import { Finder } from './components/Finder.tsx';
import { journeyFor } from './journeys.ts';
import { ADMIN_PAGES, CAPACITY_PAGES, MAIN_PAGES, PLAN_PAGES, useCarried, useRememberPage } from './navigation.ts';
import { AccessPage } from './pages/Access.tsx';
import { Backup } from './pages/Backup.tsx';
import { Help } from './pages/Help.tsx';
import { History } from './pages/History.tsx';
import { Budget } from './pages/Budget.tsx';
import { Capacity } from './pages/Capacity.tsx';
import { CapacitySettingsPage } from './pages/CapacitySettings.tsx';
import { Cost } from './pages/Cost.tsx';
import { Availability } from './pages/Availability.tsx';
import { Demand } from './pages/Demand.tsx';
import { Kudos } from './pages/Kudos.tsx';
import { Leave } from './pages/Leave.tsx';
import { Milestones } from './pages/Milestones.tsx';
import { Organisation } from './pages/Organisation.tsx';
import { Pis } from './pages/Pis.tsx';
import { Overview } from './pages/Overview.tsx';
import { People } from './pages/People.tsx';
import { Plans } from './pages/Plans.tsx';
import { Problems } from './pages/Problems.tsx';
import { PlanSettings } from './pages/PlanSettings.tsx';
import { Project } from './pages/Project.tsx';
import { Resourcing } from './pages/Resourcing.tsx';
import { SignIn } from './pages/SignIn.tsx';
import { Teams } from './pages/Teams.tsx';
import { Users } from './pages/Users.tsx';
import { WorkspaceHistory } from './pages/WorkspaceHistory.tsx';
import { WorkspaceSettings } from './pages/WorkspaceSettings.tsx';
import { Workload } from './pages/Workload.tsx';
import { reportError, watchForErrors } from './report.ts';
import { SessionContext, useSession } from './session.ts';
import './styles.css';

function Shell() {
  const session = useQuery({ queryKey: ['session'], queryFn: () => get<Session>('/session'), staleTime: 0 });
  if (session.isPending) return <main className="px-6"><Loading /></main>;
  if (session.error) return <main className="px-6"><Failed error={session.error} retry={session.refetch} /></main>;
  if (session.data.state !== 'signed-in') return <SignIn setup={session.data.state === 'setup'} />;
  return (
    <SessionContext value={session.data}>
      <div className="flex h-full flex-col"><TopBar /><div className="flex min-h-0 flex-1 flex-col overflow-auto"><Outlet /></div></div>
    </SessionContext>
  );
}

const tab = 'flex h-12 items-center border-b-2 border-transparent px-1 text-quiet hover:text-ink [&.active]:border-slate [&.active]:font-medium [&.active]:text-ink';

/** How many problems nobody has dealt with. */
const Count = ({ problems }: { problems: number }) => problems > 0 && <span className="ml-1.5 inline-block min-w-5 rounded-full bg-bad-soft px-1.5 text-center text-[12px] leading-5 font-semibold text-bad"><span className="sr-only">, problems not fixed: </span>{problems > 99 ? '99+' : problems}</span>;

/** Keeps the open page in view where the bar is too narrow for all of them, as on a phone. */
function useOpenPageInView() {
  const bar = useRef<HTMLElement>(null), path = useRouterState({ select: (s) => s.location.pathname });
  useEffect(() => { bar.current?.querySelector('.active')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, [path]);
  return bar;
}

/** The name of the open plan, and a way to the same page of another one. */
function PlanSwitcher({ planId, title }: { planId: string; title: string | undefined }) {
  const { access } = useSession(), path = useRouterState({ select: (s) => s.location.pathname });
  const plans = useQuery({ queryKey: ['plans', ''], queryFn: () => get<PlansView>('/plans'), enabled: canAccess(access, 'plan.plans') }).data?.plans ?? [];
  const others = plans.filter((p) => p.id !== planId && p.status !== 'Closed');
  const page = PLAN_PAGES.find((p) => path.endsWith(p.to.slice(p.to.lastIndexOf('/')))) ?? PLAN_PAGES[0];
  const name = <span className="max-w-[28ch] truncate">{title ?? '\u00a0'}</span>, item = 'block max-w-[44ch] truncate rounded px-3 py-2 data-highlighted:bg-raised';
  return <span className="mr-2 flex shrink-0 border-r border-line pr-3 font-semibold">
    {!others.length ? <span className="flex py-1 pr-1 pl-2">{name}</span> : <M.Root modal={false}>
      <M.Trigger className="flex items-center gap-1.5 rounded-[5px] py-1 pr-1.5 pl-2 hover:bg-raised">{name}<span className="sr-only">, switch plan</span>
        <svg aria-hidden viewBox="0 0 12 12" className="size-3 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m3 4.5 3 3 3-3" /></svg></M.Trigger>
      <M.Portal><M.Content align="start" sideOffset={6} className="z-50 max-h-[min(60vh,420px)] min-w-56 overflow-y-auto rounded-[6px] border border-line bg-surface p-1 shadow-panel">
        <M.Label className="px-3 py-1.5 text-[13px] text-quiet">{page.label} in another plan</M.Label>
        {others.map((p) => <M.Item key={p.id} asChild className={item}><Link to={page.to} params={{ plan: p.id }}>{p.name}</Link></M.Item>)}
        <M.Separator className="my-1 h-px bg-line" />
        <M.Item asChild className={item}><Link to="/plans">All plans</Link></M.Item>
      </M.Content></M.Portal>
    </M.Root>}
  </span>;
}

/** The pages inside a plan, Capacity or Admin, under the main bar. */
function SectionBar({ label, pages, planId, title, carried, problems = 0 }: { problems?: number; label: string; pages: typeof PLAN_PAGES | typeof CAPACITY_PAGES | typeof ADMIN_PAGES; planId?: string; title?: string | undefined; carried: ReturnType<typeof useCarried> }) {
  const { access } = useSession(), bar = useOpenPageInView();
  const setup = pages.findIndex((p) => 'startsSetup' in p), mine = pages.flatMap((p, i) => (p.may(access) ? [{ p, group: setup >= 0 && i >= setup }] : []));
  return <nav ref={bar} aria-label={label} className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface px-4 py-1.5 whitespace-nowrap">
    {planId && <PlanSwitcher planId={planId} title={title} />}
    {mine.map(({ p, group }, i) => <Fragment key={p.to}>{group && mine[i - 1]?.group === false && <span aria-hidden className="mx-1.5 h-4 w-px shrink-0 bg-line" />}<Link to={p.to} {...(planId && { params: { plan: planId } as never })} search={carried(p) as never} activeOptions={{ includeSearch: false }} className="rounded-[5px] px-2.5 py-1 text-quiet hover:text-ink [&.active]:bg-ground [&.active]:font-medium [&.active]:text-ink">{p.label}{p.to === '/problems' && <Count problems={problems} />}</Link></Fragment>)}</nav>;
}

/** Picks up other people's changes on whichever plan page is open, but never while someone is typing or has something open. */
function useQuietRefresh(planId: string | undefined, latest: number | undefined) {
  useEffect(() => {
    if (!planId || !latest) return;
    const attempt = () => {
      const at = document.activeElement;
      if (document.querySelector('[role=dialog], [role=menu]') || (at?.matches('input:not([type=checkbox]), select, textarea') && !at.closest('search'))) return;
      const behind = (data: unknown) => { const plan = (data as { plan?: unknown } | undefined)?.plan as PlanSummary | undefined; return plan?.id === planId && plan.revision < latest; };
      void queryClient.invalidateQueries({ type: 'active', predicate: (q) => behind(q.state.data) && q.state.fetchStatus === 'idle' });
    };
    attempt();
    const timer = setInterval(attempt, 2000);
    return () => clearInterval(timer);
  }, [planId, latest]);
}

function TopBar() {
  const { username, access } = useSession();
  const { plan: planId } = useParams({ strict: false }) as { plan?: string };
  const plan = useQuery({ queryKey: ['plan', planId], queryFn: () => get<PlanSummary>(`/plans/${planId}`), enabled: !!planId, refetchInterval: 30_000 });
  useQuietRefresh(planId, plan.data?.revision);
  const problems = useQuery({ queryKey: ['open-problems'], queryFn: () => get<{ open: number }>('/problems/open'), enabled: access.superAdmin, refetchInterval: 60_000 }).data?.open ?? 0;
  const { pathname: path, search } = useRouterState({ select: (s) => s.location });
  const carried = useCarried(path, search);
  useRememberPage(username, path, access);
  const bar = useOpenPageInView();
  const [changing, setChanging] = useState(false);
  const notify = useNotify();
  const signOut = async () => { await api('POST', '/sign-out').catch(() => {}); queryClient.clear(); location.assign('/'); };
  const admin = ADMIN_PAGES.some((p) => p.to === path);
  return <>
    <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-6 border-b border-line bg-surface px-6 pt-2 sm:pt-0">
      <Link to="/plans" className="flex items-center gap-2 font-semibold"><img src="/falcon.svg" alt="" className="size-6" />Falcon</Link>
      <nav ref={bar} aria-label="Main" className="order-last -mx-1 flex w-full items-center gap-5 overflow-x-auto px-1 whitespace-nowrap sm:order-none sm:w-auto sm:flex-1">
        {MAIN_PAGES.filter((p) => p.may(access)).map((p) => <Link key={p.to} to={p.to} search={carried(p) as never} activeOptions={{ includeSearch: false }} className={`${tab} ${p.to === '/admin' && admin ? 'active' : ''}`}>{p.label}{p.to === '/admin' && <Count problems={problems} />}</Link>)}
      </nav>
      <Finder planId={planId} />
      <div className="-ml-3 flex items-center gap-1">
      <Link to="/help" search={path === '/help' ? {} : { journey: journeyFor(access, path).id }} activeOptions={{ includeSearch: false }} className="rounded-[5px] px-2 py-1 hover:bg-raised [&.active]:bg-ground [&.active]:font-medium">Help</Link>
      <M.Root>
        <M.Trigger className="rounded-[5px] px-2 py-1 hover:bg-raised">{username}</M.Trigger>
        <M.Portal>
          <M.Content align="end" sideOffset={6} className="z-50 min-w-44 rounded-[6px] border border-line bg-surface p-1 shadow-panel">
            <M.Item asChild className="block rounded px-3 py-2 data-highlighted:bg-raised"><Link to="/access">My access</Link></M.Item>
            <M.Item className="rounded px-3 py-2 data-highlighted:bg-raised" onSelect={() => setChanging(true)}>Change password</M.Item>
            <M.Item className="rounded px-3 py-2 data-highlighted:bg-raised" onSelect={signOut}>Sign out</M.Item>
          </M.Content>
        </M.Portal>
      </M.Root>
      </div>
      {changing && (
        <Dialog title="Change password" description="This signs you out everywhere else." onClose={() => setChanging(false)}>
          <Form submit="Change password" onCancel={() => setChanging(false)} action={async (v) => { await api('POST', '/password', v); setChanging(false); notify({ message: 'Password changed' }); }}>
            <Field label="Current password" name="current" type="password" autoComplete="current-password" />
            <Field label="New password" name="next" type="password" autoComplete="new-password" hint="At least 12 characters" />
          </Form>
        </Dialog>
      )}
    </header>
    {planId && <SectionBar label="Plan" pages={PLAN_PAGES} planId={planId} title={plan.data?.name} carried={carried} />}
    {path.startsWith('/capacity') && <SectionBar label="Capacity" pages={CAPACITY_PAGES} carried={carried} />}
    {admin && <SectionBar label="Admin" pages={ADMIN_PAGES} carried={carried} problems={problems} />}
  </>;
}

function Home() {
  const { access } = useSession();
  if (canAccess(access, 'plan.plans')) return <Plans />;
  if (canAccess(access, 'capacity.leave')) return <Navigate to="/leave" />;
  if (canAccess(access, 'people.directory')) return <Navigate to="/people" />;
  if (seesGarden(access)) return <Navigate to="/kudos" />;
  return <main className="px-6"><Empty title="Nothing to show yet">Your account does not have access to any pages that are available. Ask an administrator to add you to a group. <Link to="/access" className="text-slate underline">See your access</Link></Empty></main>;
}

function CapacityHome() {
  const { access } = useSession();
  const first = CAPACITY_PAGES.find((p) => p.may(access));
  return <Navigate to={first?.to ?? '/plans'} replace />;
}

const root = createRootRoute({ component: Shell, notFoundComponent: () => <main className="px-6"><Empty title="This page does not exist"><Link to="/plans" className="text-slate underline">Go to the start page</Link></Empty></main> });
/** Ignores a filter in the address that is not valid instead of failing the page. */
const filters = <T extends z.ZodType>(schema: T) => (search: Record<string, unknown>): z.output<T> => {
  const r = schema.safeParse(search);
  if (r.success) return r.data;
  const bad = new Set(r.error.issues.map((i) => String(i.path[0]))), rest = schema.safeParse(Object.fromEntries(Object.entries(search).filter(([k]) => !bad.has(k))));
  return rest.success ? rest.data : schema.parse({});
};
const project = createRoute({
  getParentRoute: () => root, path: '/plans/$plan/project', component: () => <Project />,
  validateSearch: filters(lineFilter.extend({ /** The line whose details are open, so it can be linked to. */ open: z.uuid().optional().catch(undefined) })),
});
const routes = [
  createRoute({ getParentRoute: () => root, path: '/', beforeLoad: () => { throw redirect({ to: '/plans' }); } }),
  createRoute({ getParentRoute: () => root, path: '/plans', component: Home, validateSearch: filters(planFilter) }),
  createRoute({ getParentRoute: () => root, path: '/people', component: People, validateSearch: filters(personFilter) }),
  project,
  createRoute({ getParentRoute: () => root, path: '/plans/$plan/overview', component: Overview, validateSearch: filters(overviewFilter) }),
  createRoute({ getParentRoute: () => root, path: '/plans/$plan/budget', component: Budget, validateSearch: filters(budgetFilter) }),
  createRoute({ getParentRoute: () => root, path: '/plans/$plan/milestones', component: Milestones, validateSearch: filters(milestoneFilter) }),
  createRoute({ getParentRoute: () => root, path: '/plans/$plan/history', component: History, validateSearch: filters(historyFilter) }),
  createRoute({ getParentRoute: () => root, path: '/plans/$plan/teams', component: Teams, validateSearch: filters(catalogueFilter) }),
  createRoute({ getParentRoute: () => root, path: '/plans/$plan/resourcing', component: Resourcing, validateSearch: filters(resourcingFilter) }),
  createRoute({ getParentRoute: () => root, path: '/plans/$plan/cost', component: Cost, validateSearch: filters(costFilter) }),
  createRoute({ getParentRoute: () => root, path: '/plans/$plan/settings', component: PlanSettings }),
  createRoute({ getParentRoute: () => root, path: '/help', component: Help, validateSearch: filters(z.object({ /** The journey that is open. */ journey: z.string().max(40).optional().catch(undefined) })) }),
  createRoute({ getParentRoute: () => root, path: '/access', component: AccessPage }),
  createRoute({ getParentRoute: () => root, path: '/admin', beforeLoad: () => { throw redirect({ to: '/users' }); } }),
  createRoute({ getParentRoute: () => root, path: '/history', component: WorkspaceHistory, validateSearch: filters(workspaceHistoryFilter) }),
  createRoute({ getParentRoute: () => root, path: '/settings', component: WorkspaceSettings }),
  createRoute({ getParentRoute: () => root, path: '/capacity/workload', component: Workload, validateSearch: filters(workloadFilter) }),
  // Where Workload was, for links people have kept.
  createRoute({ getParentRoute: () => root, path: '/workload', beforeLoad: ({ search }) => { throw redirect({ to: '/capacity/workload', search }); } }),
  createRoute({ getParentRoute: () => root, path: '/leave', component: Leave, validateSearch: filters(leaveFilter) }),
  createRoute({ getParentRoute: () => root, path: '/kudos', component: Kudos, validateSearch: filters(kudosFilter.extend({ view: z.literal('list').optional().catch(undefined), /** Whose island, or all of them. */ island: z.union([z.uuid(), z.literal('all')]).optional().catch(undefined), /** Whose plot is open. */ person: z.uuid().optional().catch(undefined) })) }),
  createRoute({ getParentRoute: () => root, path: '/capacity', component: CapacityHome }),
  createRoute({ getParentRoute: () => root, path: '/capacity/days', component: Capacity, validateSearch: filters(capacityFilter) }),
  createRoute({ getParentRoute: () => root, path: '/capacity/availability', component: Availability, validateSearch: filters(availabilityFilter) }),
  createRoute({ getParentRoute: () => root, path: '/capacity/demand', component: Demand, validateSearch: filters(demandFilter) }),
  createRoute({ getParentRoute: () => root, path: '/capacity/pis', component: Pis }),
  createRoute({ getParentRoute: () => root, path: '/capacity/teams', component: Organisation, validateSearch: filters(organisationFilter) }),
  createRoute({ getParentRoute: () => root, path: '/capacity/settings', component: CapacitySettingsPage }),
  createRoute({ getParentRoute: () => root, path: '/users', component: Users, validateSearch: filters(userFilter.extend({ /** Which list is open. */ view: z.enum(['groups', 'roles', 'areas']).optional().catch(undefined) })) }),
  createRoute({ getParentRoute: () => root, path: '/problems', component: Problems, validateSearch: filters(problemFilter) }),
  createRoute({ getParentRoute: () => root, path: '/backup', component: Backup }),
] as const;
/** Shown in place of a page that broke. The bars around it keep working. Trying again fetches everything anew, because what was fetched may be what broke it. */
function Broken({ reset }: { reset: () => void }) {
  return <main className="px-6"><Empty title="This page stopped working">Your saved work is safe, and an administrator can see what happened. <span className="mt-4 flex gap-2"><Button onClick={() => { queryClient.removeQueries({ type: 'inactive' }); reset(); }}>Try again</Button><Button onClick={() => location.reload()}>Reload Falcon</Button></span></Empty></main>;
}
const router = createRouter({ routeTree: root.addChildren(routes), defaultErrorComponent: Broken, parseSearch: fromQuery, stringifySearch: (search) => { const query = toQuery(search); return query && `?${query}`; } });
declare module '@tanstack/react-router' { interface Register { router: typeof router } }

watchForErrors();
createRoot(document.getElementById('root')!, { onCaughtError: (error) => { console.error(error); reportError(error); } }).render(
  <StrictMode><QueryClientProvider client={queryClient}><Notifications><RouterProvider router={router} /></Notifications></QueryClientProvider></StrictMode>,
);
