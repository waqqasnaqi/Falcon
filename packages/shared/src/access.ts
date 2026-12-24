export const LEVELS = ['none', 'read', 'write'] as const;
export type Level = (typeof LEVELS)[number];
export type Capability = 'plan' | 'capacity' | 'people';

/** Every page belongs to one capability. Navigation and API routes both use these keys. */
export const PAGES = {
  'plan.plans': 'plan', 'plan.overview': 'plan', 'plan.project': 'plan', 'plan.milestones': 'plan', 'plan.teams': 'plan',
  'plan.rates': 'plan', 'plan.resourcing': 'plan', 'plan.cost': 'plan', 'plan.budget': 'plan', 'plan.configuration': 'plan', 'plan.audit': 'plan',
  'people.directory': 'people',
  'capacity.leave': 'capacity', 'capacity.team': 'capacity', 'capacity.calendar': 'capacity', 'capacity.pi': 'capacity', 'capacity.allocation': 'capacity',
} as const satisfies Record<string, Capability>;
export type Page = keyof typeof PAGES;

export const PERMISSIONS = [
  'view-costs', 'view-contacts', 'commit-plan', 'delete-plan', 'manage-others-leave', 'manage-pi', 'override-capacity',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export interface RoleGrant {
  capabilities: Partial<Record<Capability, Level>>;
  pages: Partial<Record<Page, Level>>;
  permissions: Permission[];
}
export interface Access { superAdmin: boolean; pages: Record<Page, Level>; permissions: Permission[] }

const rank = (l: Level) => LEVELS.indexOf(l);

/** Within a role a page level replaces the capability level; across roles the highest wins. */
export function resolveAccess(superAdmin: boolean, roles: RoleGrant[]): Access {
  const pages = {} as Record<Page, Level>;
  for (const [page, capability] of Object.entries(PAGES) as [Page, Capability][]) {
    pages[page] = superAdmin ? 'write' : roles.reduce<Level>((best, role) => {
      const level = role.pages[page] ?? role.capabilities[capability] ?? 'none';
      return rank(level) > rank(best) ? level : best;
    }, 'none');
  }
  return { superAdmin, pages, permissions: superAdmin ? [...PERMISSIONS] : [...new Set(roles.flatMap((r) => r.permissions))] };
}
export const canAccess = (a: Access, page: Page, level: Exclude<Level, 'none'> = 'read') => rank(a.pages[page]) >= rank(level);
export const hasPermission = (a: Access, p: Permission) => a.permissions.includes(p);
