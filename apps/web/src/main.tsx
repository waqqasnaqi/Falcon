import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { Link, Navigate, Outlet, RouterProvider, createRootRoute, createRoute, createRouter, redirect, useParams, useRouterState } from '@tanstack/react-router';
import { DropdownMenu as M } from 'radix-ui';
import { budgetFilter, canAccess, hasPermission, capacityFilter, demandFilter, historyFilter, leaveFilter, organisationFilter, lineFilter, milestoneFilter, overviewFilter, personFilter, planFilter, resourcingFilter, workloadFilter, type PlanSummary, type Session } from '@falcon/shared';
import type { z } from 'zod';
import { api, get, queryClient } from './api.ts';
import { Dialog, Empty, Failed, Field, Form, Loading, Notifications, useNotify } from './components/ui.tsx';
import { Backup } from './pages/Backup.tsx';
import { History } from './pages/History.tsx';
import { Budget } from './pages/Budget.tsx';
import { Capacity } from './pages/Capacity.tsx';
import { CapacitySettingsPage } from './pages/CapacitySettings.tsx';
import { Demand } from './pages/Demand.tsx';
import { Leave } from './pages/Leave.tsx';
import { Milestones } from './pages/Milestones.tsx';
import { Organisation } from './pages/Organisation.tsx';
import { Pis } from './pages/Pis.tsx';
import { Overview } from './pages/Overview.tsx';
import { People } from './pages/People.tsx';
import { Plans } from './pages/Plans.tsx';
import { Project } from './pages/Project.tsx';
import { Resourcing } from './pages/Resourcing.tsx';
import { SignIn } from './pages/SignIn.tsx';
import { Teams } from './pages/Teams.tsx';
import { Users } from './pages/Users.tsx';
import { Workload } from './pages/Workload.tsx';
import { SessionContext, useSession, type SignedIn } from './session.ts';
import './styles.css';

function Shell() {
  const session = useQuery({ queryKey: ['session'], queryFn: () => get<Session>('/session'), staleTime: 0 });
  if (session.isPending) return <main className="px-6"><Loading /></main>;
  if (session.error) return <main className="px-6"><Failed error={session.error} retry={session.refetch} /></main>;
  if (session.data.state !== 'signed-in') return <SignIn setup={session.data.state === 'setup'} />;
  return (
    <SessionContext value={session.data}>
      <div className="flex h-full flex-col"><TopBar /><CapacityBar /><div className="flex min-h-0 flex-1 flex-col overflow-auto"><Outlet /></div></div>
    </SessionContext>
  );
}

const tab = 'flex h-12 items-center border-b-2 border-transparent px-1 text-quiet hover:text-ink [&.active]:border-slate [&.active]:font-medium [&.active]:text-ink';

const CAPACITY = [
  { to: '/capacity/days', label: 'Available days', page: 'capacity.days' }, { to: '/capacity/demand', label: 'Demand', page: 'capacity.days' },
  { to: '/capacity/pis', label: 'PIs and sprints', page: 'capacity.pi' }, { to: '/capacity/teams', label: 'Teams', page: 'capacity.setup' }, { to: '/capacity/settings', label: 'Settings', page: 'capacity.setup' },
] as const;
const capacityPages = (access: SignedIn['access']) => CAPACITY.filter((p) => canAccess(access, p.page) && (p.to !== '/capacity/demand' || canAccess(access, 'plan.project')));
function CapacityBar() {
  const { access } = useSession();
  const inside = useRouterState({ select: (s) => s.location.pathname.startsWith('/capacity') });
  if (!inside) return null;
  return <nav aria-label="Capacity" className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface px-4 py-1.5 whitespace-nowrap">
    {capacityPages(access).map((p) => <Link key={p.to} to={p.to} className="rounded-[5px] px-2.5 py-1 text-quiet hover:text-ink [&.active]:bg-ground [&.active]:font-medium [&.active]:text-ink">{p.label}</Link>)}</nav>;
}

function TopBar() {
  const { username, access } = useSession();
  const { plan: planId } = useParams({ strict: false }) as { plan?: string };
  const plan = useQuery({ queryKey: ['plan', planId], queryFn: () => get<PlanSummary>(`/plans/${planId}`), enabled: !!planId });
  const [changing, setChanging] = useState(false);
  const notify = useNotify();
  const signOut = async () => { await api('POST', '/sign-out').catch(() => {}); queryClient.clear(); location.assign('/'); };
  return (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-6 border-b border-line bg-surface px-6 pt-2 sm:pt-0">
      <Link to="/plans" className="flex items-center gap-2 font-semibold"><img src="/falcon.svg" alt="" className="size-6" />Falcon</Link>
      <nav aria-label="Main" className="order-last -mx-1 flex w-full items-center gap-5 overflow-x-auto px-1 whitespace-nowrap sm:order-none sm:w-auto sm:flex-1">
        {planId ? (
          <>
            {canAccess(access, 'plan.plans') && <Link to="/plans" className={tab} activeOptions={{ exact: true }}>All plans</Link>}
            <span className="max-w-[28ch] shrink-0 truncate border-l border-line pl-5 font-medium">{plan.data?.name}</span>
            {canAccess(access, 'plan.overview') && <Link to="/plans/$plan/overview" params={{ plan: planId }} className={tab}>Overview</Link>}
            {canAccess(access, 'plan.project') && <Link to="/plans/$plan/project" params={{ plan: planId }} className={tab}>Project plan</Link>}
            {canAccess(access, 'plan.budget') && hasPermission(access, 'view-costs') && <Link to="/plans/$plan/budget" params={{ plan: planId }} className={tab}>Budget</Link>}
            {canAccess(access, 'plan.milestones') && <Link to="/plans/$plan/milestones" params={{ plan: planId }} className={tab}>Milestones</Link>}
            {canAccess(access, 'plan.resourcing') && <Link to="/plans/$plan/resourcing" params={{ plan: planId }} className={tab}>Resourcing</Link>}
            {(canAccess(access, 'plan.teams') || canAccess(access, 'plan.rates')) && <Link to="/plans/$plan/teams" params={{ plan: planId }} className={tab}>Teams and rates</Link>}
            {canAccess(access, 'plan.audit') && <Link to="/plans/$plan/history" params={{ plan: planId }} className={tab}>History</Link>}
          </>
        ) : (
          <>
            {canAccess(access, 'plan.plans') && <Link to="/plans" className={tab}>Plans</Link>}
            {canAccess(access, 'people.directory') && <Link to="/people" className={tab}>People</Link>}
            {canAccess(access, 'people.directory') && canAccess(access, 'plan.resourcing') && <Link to="/workload" className={tab}>Workload</Link>}
            {canAccess(access, 'capacity.leave') && <Link to="/leave" className={tab}>Leave</Link>}
            {capacityPages(access).length > 0 && <Link to="/capacity" className={tab}>Capacity</Link>}
            {access.superAdmin && <Link to="/users" className={tab}>Users</Link>}
            {access.superAdmin && <Link to="/backup" className={tab}>Backup</Link>}
          </>
        )}
      </nav>
      <M.Root>
        <M.Trigger className="rounded-[5px] px-2 py-1 hover:bg-raised">{username}</M.Trigger>
        <M.Portal>
          <M.Content align="end" sideOffset={6} className="z-50 min-w-44 rounded-[6px] border border-line bg-surface p-1 shadow-panel">
            <M.Item className="rounded px-3 py-2 data-highlighted:bg-raised" onSelect={() => setChanging(true)}>Change password</M.Item>
            <M.Item className="rounded px-3 py-2 data-highlighted:bg-raised" onSelect={signOut}>Sign out</M.Item>
          </M.Content>
        </M.Portal>
      </M.Root>
      {changing && (
        <Dialog title="Change password" description="This signs you out everywhere else." onClose={() => setChanging(false)}>
          <Form submit="Change password" onCancel={() => setChanging(false)} action={async (v) => { await api('POST', '/password', v); setChanging(false); notify({ message: 'Password changed' }); }}>
            <Field label="Current password" name="current" type="password" autoComplete="current-password" />
            <Field label="New password" name="next" type="password" autoComplete="new-password" hint="At least 12 characters" />
          </Form>
        </Dialog>
      )}
    </header>
  );
}

function Home() {
  const { access } = useSession();
  if (canAccess(access, 'plan.plans')) return <Plans />;
  if (canAccess(access, 'capacity.leave')) return <Navigate to="/leave" />;
  if (canAccess(access, 'people.directory')) return <Navigate to="/people" />;
  return <main className="px-6"><Empty title="Nothing to show yet">Your account does not have access to any pages that are available. Ask an administrator to add you to a group.</Empty></main>;
}

function CapacityHome() {
  const first = capacityPages(useSession().access)[0];
  return <Navigate to={first?.to ?? '/plans'} replace />;
}

const root = createRootRoute({ component: Shell, notFoundComponent: () => <main className="px-6"><Empty title="This page does not exist"><Link to="/plans" className="text-slate underline">Go to plans</Link></Empty></main> });
/** Ignores a filter in the address that is not valid instead of failing the page. */
const filters = <T extends z.ZodType>(schema: T) => (search: Record<string, unknown>): z.output<T> => { const r = schema.safeParse(search); return r.success ? r.data : schema.parse({}); };
const project = createRoute({
  getParentRoute: () => root, path: '/plans/$plan/project', component: () => <Project />,
  validateSearch: filters(lineFilter),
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
  createRoute({ getParentRoute: () => root, path: '/plans/$plan/teams', component: Teams }),
  createRoute({ getParentRoute: () => root, path: '/plans/$plan/resourcing', component: Resourcing, validateSearch: filters(resourcingFilter) }),
  createRoute({ getParentRoute: () => root, path: '/workload', component: Workload, validateSearch: filters(workloadFilter) }),
  createRoute({ getParentRoute: () => root, path: '/leave', component: Leave, validateSearch: filters(leaveFilter) }),
  createRoute({ getParentRoute: () => root, path: '/capacity', component: CapacityHome }),
  createRoute({ getParentRoute: () => root, path: '/capacity/days', component: Capacity, validateSearch: filters(capacityFilter) }),
  createRoute({ getParentRoute: () => root, path: '/capacity/demand', component: Demand, validateSearch: filters(demandFilter) }),
  createRoute({ getParentRoute: () => root, path: '/capacity/pis', component: Pis }),
  createRoute({ getParentRoute: () => root, path: '/capacity/teams', component: Organisation, validateSearch: filters(organisationFilter) }),
  createRoute({ getParentRoute: () => root, path: '/capacity/settings', component: CapacitySettingsPage }),
  createRoute({ getParentRoute: () => root, path: '/users', component: Users }),
  createRoute({ getParentRoute: () => root, path: '/backup', component: Backup }),
] as const;
const router = createRouter({ routeTree: root.addChildren(routes) });
declare module '@tanstack/react-router' { interface Register { router: typeof router } }

createRoot(document.getElementById('root')!).render(
  <StrictMode><QueryClientProvider client={queryClient}><Notifications><RouterProvider router={router} /></Notifications></QueryClientProvider></StrictMode>,
);
