export const LEVELS = ['none', 'read', 'write'] as const;
export type Level = (typeof LEVELS)[number];
export type Capability = 'plan' | 'capacity' | 'people';

/** Every page belongs to one capability. Navigation and API routes both use these keys. */
export const PAGES = {
  'plan.plans': 'plan', 'plan.overview': 'plan', 'plan.project': 'plan', 'plan.milestones': 'plan', 'plan.teams': 'plan',
  'plan.rates': 'plan', 'plan.resourcing': 'plan', 'plan.cost': 'plan', 'plan.budget': 'plan', 'plan.configuration': 'plan', 'plan.audit': 'plan',
  'people.directory': 'people',
  'capacity.leave': 'capacity', 'capacity.days': 'capacity', 'capacity.pi': 'capacity', 'capacity.setup': 'capacity',
} as const satisfies Record<string, Capability>;
export type Page = keyof typeof PAGES;
export const CAPABILITY_NAMES: Record<Capability, string> = { plan: 'Plans', capacity: 'Capacity and leave', people: 'People' };
export const PAGE_NAMES: Record<Page, string> = {
  'plan.plans': 'List of plans', 'plan.overview': 'Overview', 'plan.project': 'Project plan', 'plan.milestones': 'Milestones', 'plan.teams': 'Delivery teams',
  'plan.rates': 'Roles and rates', 'plan.resourcing': 'Resourcing', 'plan.cost': 'Cost', 'plan.budget': 'Budget', 'plan.configuration': 'Plan settings', 'plan.audit': 'History and versions',
  'people.directory': 'People directory',
  'capacity.leave': 'Leave', 'capacity.days': 'Available days', 'capacity.pi': 'PIs and sprints', 'capacity.setup': 'Teams and capacity settings',
};

export const PERMISSIONS = [
  'view-costs', 'view-contacts', 'commit-plan', 'delete-plan', 'manage-others-leave', 'manage-pi', 'override-capacity',
] as const;
export type Permission = (typeof PERMISSIONS)[number];
export const PERMISSION_NAMES: Record<Permission, string> = {
  'view-costs': 'See rates and costs', 'view-contacts': 'See contact details', 'commit-plan': 'Commit plans', 'delete-plan': 'Delete plans and restore versions',
  'manage-others-leave': "Manage other people's leave", 'manage-pi': 'Activate, close and reopen PIs', 'override-capacity': "Change a person's capacity for a sprint",
};

export interface RoleGrant {
  capabilities: Partial<Record<Capability, Level>>;
  pages: Partial<Record<Page, Level>>;
  permissions: Permission[];
  areas: AreaLevels;
}
/** The Kudos garden, by area: `all`, `own` (the area of whoever is signed in) or the id of an area. Write means they can thank people there. */
export type AreaLevels = Partial<Record<string, Level>>;
/** `areas` holds only the areas whose island this user can see. */
export interface Access { superAdmin: boolean; pages: Record<Page, Level>; permissions: Permission[]; areas: Record<string, 'read' | 'write'> }

const rank = (l: Level) => LEVELS.indexOf(l);

/** Within a role a page level replaces the capability level; across roles the highest wins. */
export function resolveAccess(superAdmin: boolean, roles: RoleGrant[], areas: Access['areas'] = {}): Access {
  const pages = {} as Record<Page, Level>;
  for (const [page, capability] of Object.entries(PAGES) as [Page, Capability][]) {
    pages[page] = superAdmin ? 'write' : roles.reduce<Level>((best, role) => {
      const level = role.pages[page] ?? role.capabilities[capability] ?? 'none';
      return rank(level) > rank(best) ? level : best;
    }, 'none');
  }
  return { superAdmin, pages, permissions: superAdmin ? [...PERMISSIONS] : [...new Set(roles.flatMap((r) => r.permissions))], areas };
}
/** Within a role one area replaces `own`, and `own` replaces `all`; across roles the highest wins. */
export const areaLevel = (roles: Pick<RoleGrant, 'areas'>[], area: string, own: string | null): Level => roles.reduce<Level>((best, { areas }) => {
  const level = areas[area] ?? (area === own ? areas.own : undefined) ?? areas.all ?? 'none';
  return rank(level) > rank(best) ? level : best;
}, 'none');
export const canAccess = (a: Access, page: Page, level: Exclude<Level, 'none'> = 'read') => rank(a.pages[page]) >= rank(level);
export const seesGarden = (a: Access) => a.superAdmin || Object.keys(a.areas).length > 0;
export const hasPermission = (a: Access, p: Permission) => a.permissions.includes(p);
