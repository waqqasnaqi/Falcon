import { useEffect, useRef } from 'react';
import { canAccess, hasPermission, seesGarden, type Access } from '@falcon/shared';

/* Filters that mean the same thing on several pages go along when someone moves between them. */
const DATES = ['dates', 'from', 'to'], ROLES = ['role', 'roleType', 'grade'], UNITS = ['team', 'area', 'portfolio'], PERSON = ['type', 'location', 'country'], WORK = ['capability'];

/* Every page people can go to, who may, and the filters it shares. The top bar, search and recent pages all read these lists.
   `startsSetup` marks where the pages for daily work end and those for setting up begin. */
export const PLAN_PAGES = [
  { to: '/plans/$plan/overview', label: 'Overview', carries: [...DATES, 'by'], may: (a: Access) => canAccess(a, 'plan.overview') },
  { to: '/plans/$plan/project', label: 'Project plan', carries: [...DATES, 'group', 'workstream', 'status', 'team'], may: (a: Access) => canAccess(a, 'plan.project') },
  { to: '/plans/$plan/cost', label: 'Cost', carries: [...DATES, 'by', 'group', 'workstream', 'status', 'team', ...ROLES], may: (a: Access) => canAccess(a, 'plan.cost') && hasPermission(a, 'view-costs') },
  { to: '/plans/$plan/budget', label: 'Budget', carries: [...DATES, 'by', 'group'], may: (a: Access) => canAccess(a, 'plan.budget') && hasPermission(a, 'view-costs') },
  { to: '/plans/$plan/milestones', label: 'Milestones', carries: [...DATES, 'workstream'], may: (a: Access) => canAccess(a, 'plan.milestones') },
  { to: '/plans/$plan/resourcing', label: 'Resourcing', carries: [...DATES, 'by', 'team', ...ROLES], may: (a: Access) => canAccess(a, 'plan.resourcing') },
  { to: '/plans/$plan/teams', label: 'Teams and rates', startsSetup: true, carries: ['team', ...ROLES], may: (a: Access) => canAccess(a, 'plan.teams') || canAccess(a, 'plan.rates') },
  { to: '/plans/$plan/history', label: 'History', carries: [], may: (a: Access) => canAccess(a, 'plan.audit') },
  { to: '/plans/$plan/settings', label: 'Settings', carries: [], may: (a: Access) => canAccess(a, 'plan.configuration') },
] as const;
export const CAPACITY_PAGES = [
  { to: '/capacity/days', label: 'Team capacity', carries: [...DATES, 'by', 'pi', ...UNITS, ...PERSON], may: (a: Access) => canAccess(a, 'capacity.days') },
  { to: '/capacity/availability', label: 'Availability', carries: [...DATES, 'by', ...UNITS, ...PERSON, ...WORK], may: (a: Access) => canAccess(a, 'capacity.days') && canAccess(a, 'plan.resourcing') },
  { to: '/capacity/workload', label: 'Workload', carries: [...DATES, 'by', 'employer', 'status', 'type', 'location'], may: (a: Access) => canAccess(a, 'people.directory') && canAccess(a, 'plan.resourcing') },
  { to: '/capacity/demand', label: 'Demand', carries: [...DATES, 'by', 'pi', ...UNITS], may: (a: Access) => canAccess(a, 'capacity.days') && canAccess(a, 'plan.project') },
  { to: '/capacity/pis', label: 'PIs and sprints', startsSetup: true, carries: [], may: (a: Access) => canAccess(a, 'capacity.pi') },
  { to: '/capacity/teams', label: 'Teams', carries: ['team', ...PERSON], may: (a: Access) => canAccess(a, 'capacity.setup') },
  { to: '/capacity/settings', label: 'Settings', carries: [], may: (a: Access) => canAccess(a, 'capacity.setup') },
] as const;
export const ADMIN_PAGES = [
  { to: '/users', label: 'Users and access', carries: [], may: (a: Access) => a.superAdmin },
  { to: '/history', label: 'History', carries: [], may: (a: Access) => a.superAdmin },
  { to: '/settings', label: 'Settings', carries: [], may: (a: Access) => a.superAdmin },
  { to: '/problems', label: 'Problems', carries: [], may: (a: Access) => a.superAdmin },
  { to: '/backup', label: 'Backup', carries: [], may: (a: Access) => a.superAdmin },
] as const;
export const MAIN_PAGES = [
  { to: '/plans', label: 'Plans', carries: [], may: (a: Access) => canAccess(a, 'plan.plans') },
  { to: '/people', label: 'People', carries: ['employer', 'status', 'team', ...PERSON, ...WORK], may: (a: Access) => canAccess(a, 'people.directory') },
  { to: '/leave', label: 'Leave', carries: [...UNITS, 'location', 'country'], may: (a: Access) => canAccess(a, 'capacity.leave') },
  { to: '/capacity', label: 'Capacity', carries: [], may: (a: Access) => CAPACITY_PAGES.some((p) => p.may(a)) },
  { to: '/kudos', label: 'Kudos', carries: [], may: seesGarden },
  { to: '/admin', label: 'Admin', carries: [], may: (a: Access) => a.superAdmin },
] as const;
/** Where opening a plan leads: its first page this person may see. */
export const planHome = (a: Access) => (PLAN_PAGES.find((p) => p.may(a)) ?? PLAN_PAGES[0]).to;

export interface Place { to: (typeof PLAN_PAGES | typeof CAPACITY_PAGES | typeof ADMIN_PAGES | typeof MAIN_PAGES)[number]['to']; label: string; group: string; planId?: string }
/** The page at an address, if this person may open it. */
export function placeAt(path: string, access: Access): Place | undefined {
  const [, planId, name] = /^\/plans\/([^/]+)\/(\w+)$/.exec(path) ?? [];
  if (planId) { const page = PLAN_PAGES.find((p) => p.to.endsWith(`/${name}`)); return page?.may(access) ? { to: page.to, label: page.label, group: '', planId } : undefined; }
  const inside = CAPACITY_PAGES.find((p) => p.to === path), admin = ADMIN_PAGES.find((p) => p.to === path), page = inside ?? admin ?? MAIN_PAGES.find((p) => p.to === path && p.to !== '/capacity' && p.to !== '/admin'); // Those two only lead to a page inside them.
  return page?.may(access) ? { to: page.to, label: page.label, group: inside ? 'Capacity' : admin ? 'Admin' : '' } : undefined;
}

/* Recent pages stay in this browser as addresses only. Names are looked up when shown, so nothing here says what a plan is called. */
const key = (username: string) => `falcon.recent.${username}`;
export function recentPaths(username: string): string[] {
  try { const saved: unknown = JSON.parse(localStorage.getItem(key(username)) ?? '[]'); return Array.isArray(saved) ? saved.filter((x) => typeof x === 'string') : []; } catch { return []; }
}
export function useRememberPage(username: string, path: string, access: Access) {
  useEffect(() => {
    if (path === '/plans' || !placeAt(path, access)) return; // The list of plans is always one click away.
    try { localStorage.setItem(key(username), JSON.stringify([path, ...recentPaths(username).filter((p) => p !== path)].slice(0, 12))); } catch { /* Storage is off or full. Recent pages are a convenience. */ }
  }, [username, path]);
}

type Search = Record<string, string | string[] | undefined>;
/** Remembers the shared filters of the pages someone has been on, and says which of them a page takes. Another plan starts afresh. */
export function useCarried(path: string, search: Search): (page: { to: string; carries: readonly string[] }) => Search {
  const scope = /^\/plans\/([^/]+)\//.exec(path)?.[1] ?? '';
  const memory = useRef({ scope, values: {} as Search });
  if (memory.current.scope !== scope) memory.current = { scope, values: {} };
  const here = [...PLAN_PAGES, ...CAPACITY_PAGES, ...MAIN_PAGES].find((p) => (scope ? p.to.replace('$plan', scope) : p.to) === path);
  const { values } = memory.current;
  for (const key of here?.carries ?? []) if (search[key]) values[key] = search[key]; else delete values[key];
  // A plan's teams and statuses are its own, so nothing goes from a plan to the pages outside it.
  return ({ to, carries }) => (to.includes('$plan') === !!scope ? Object.fromEntries(carries.filter((k) => values[k]).map((k) => [k, values[k]])) : {});
}
