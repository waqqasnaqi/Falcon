import { useEffect } from 'react';
import { canAccess, hasPermission, type Access } from '@falcon/shared';

/* Every page people can go to, and who may. The top bar, search and recent pages all read these lists. */
export const PLAN_PAGES = [
  { to: '/plans/$plan/overview', label: 'Overview', may: (a: Access) => canAccess(a, 'plan.overview') },
  { to: '/plans/$plan/project', label: 'Project plan', may: (a: Access) => canAccess(a, 'plan.project') },
  { to: '/plans/$plan/budget', label: 'Budget', may: (a: Access) => canAccess(a, 'plan.budget') && hasPermission(a, 'view-costs') },
  { to: '/plans/$plan/milestones', label: 'Milestones', may: (a: Access) => canAccess(a, 'plan.milestones') },
  { to: '/plans/$plan/resourcing', label: 'Resourcing', may: (a: Access) => canAccess(a, 'plan.resourcing') },
  { to: '/plans/$plan/teams', label: 'Teams and rates', may: (a: Access) => canAccess(a, 'plan.teams') || canAccess(a, 'plan.rates') },
  { to: '/plans/$plan/history', label: 'History', may: (a: Access) => canAccess(a, 'plan.audit') },
] as const;
export const CAPACITY_PAGES = [
  { to: '/capacity/days', label: 'Available days', may: (a: Access) => canAccess(a, 'capacity.days') },
  { to: '/capacity/demand', label: 'Demand', may: (a: Access) => canAccess(a, 'capacity.days') && canAccess(a, 'plan.project') },
  { to: '/capacity/pis', label: 'PIs and sprints', may: (a: Access) => canAccess(a, 'capacity.pi') },
  { to: '/capacity/teams', label: 'Teams', may: (a: Access) => canAccess(a, 'capacity.setup') },
  { to: '/capacity/settings', label: 'Settings', may: (a: Access) => canAccess(a, 'capacity.setup') },
] as const;
export const MAIN_PAGES = [
  { to: '/plans', label: 'Plans', may: (a: Access) => canAccess(a, 'plan.plans') },
  { to: '/people', label: 'People', may: (a: Access) => canAccess(a, 'people.directory') },
  { to: '/workload', label: 'Workload', may: (a: Access) => canAccess(a, 'people.directory') && canAccess(a, 'plan.resourcing') },
  { to: '/leave', label: 'Leave', may: (a: Access) => canAccess(a, 'capacity.leave') },
  { to: '/capacity', label: 'Capacity', may: (a: Access) => CAPACITY_PAGES.some((p) => p.may(a)) },
  { to: '/users', label: 'Users', may: (a: Access) => a.superAdmin },
  { to: '/backup', label: 'Backup', may: (a: Access) => a.superAdmin },
] as const;
/** Where opening a plan leads: its first page this person may see. */
export const planHome = (a: Access) => (PLAN_PAGES.find((p) => p.may(a)) ?? PLAN_PAGES[0]).to;

export interface Place { to: (typeof PLAN_PAGES | typeof CAPACITY_PAGES | typeof MAIN_PAGES)[number]['to']; label: string; group: string; planId?: string }
/** The page at an address, if this person may open it. */
export function placeAt(path: string, access: Access): Place | undefined {
  const [, planId, name] = /^\/plans\/([^/]+)\/(\w+)$/.exec(path) ?? [];
  if (planId) { const page = PLAN_PAGES.find((p) => p.to.endsWith(`/${name}`)); return page?.may(access) ? { to: page.to, label: page.label, group: '', planId } : undefined; }
  const inside = CAPACITY_PAGES.find((p) => p.to === path), page = inside ?? MAIN_PAGES.find((p) => p.to === path);
  return page?.may(access) ? { to: page.to, label: page.label, group: inside ? 'Capacity' : '' } : undefined;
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
