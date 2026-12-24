import type { Access } from './access.ts';

export type Session = { state: 'setup' } | { state: 'signed-out' } | { state: 'signed-in'; username: string; access: Access };
export interface PlanSummary { id: string; name: string; currency: string; startDate: string; endDate: string; status: string; committed: boolean; revision: number; lineCount: number; sponsor: string; manager: string; department: string; notes: string }
/** Money, in the plan currency. The server removes any `cost`, `costs` or `rates` field unless the user has "view-costs". */
export interface Costs { total: string; months: Record<string, string> }
export interface LineView {
  id: string; name: string; workstream: string; startDate: string; endDate: string; status: string; description: string;
  teams: { id: string; teamId: string; teamName: string; allocation: string; costExcluded: boolean }[];
  milestones: { id: string; name: string; targetDate: string; status: string }[];
  archived: boolean;
  costs?: Costs;
}
export interface ProjectView { plan: PlanSummary; months: string[]; workstreams: string[]; archivedCount: number; lines: LineView[]; costs?: Costs }
export interface RateView { id: string; startDate: string; amount: string; currency: string; unit: string }
export interface RoleView { id: string; name: string; grade: number; typeId: string; type: string; rates?: RateView[] }
export interface CatalogueView { plan: PlanSummary; roleTypes: { id: string; name: string }[]; roles: RoleView[]; teams: { id: string; name: string; roles: { roleId: string; roleName: string; quantity: string }[] }[]; exchange: { currency: string; value: string }[] }
export interface MilestoneView { id: string; name: string; targetDate: string; status: string; ownerId: string | null; ownerName: string | null; lineId: string | null; lineName: string | null; workstream: string | null; notes: string; overdue: boolean }
export interface MilestonesView { plan: PlanSummary; milestones: MilestoneView[]; total: number; lines: { id: string; name: string; workstream: string }[]; owners: { id: string; name: string }[] }
/** The server removes `contact` unless the user has "view-contacts". */
export interface PersonView { id: string; name: string; typeId: string; type: string; active: boolean; startDate: string | null; endDate: string | null; employeeId: string | null; employer: string; location: string; hasLogin: boolean; contact?: { email: string | null; phone: string | null } }
export interface PeopleView { people: PersonView[]; total: number; types: { id: string; name: string }[]; employers: string[]; locations: string[] }
export interface PersonName { id: string; name: string; active: boolean }
export interface VersionView { id: string; name: string; createdAt: string; createdBy: string; lineCount: number }
/** Entries about rates carry their detail in `costs`, so it is hidden with all other money. */
export interface HistoryEntry { id: string; at: string; username: string; record: string; label: string; action: string; changes?: Record<string, unknown>; costs?: Record<string, unknown> }
export interface HistoryView { plan: PlanSummary; versions: VersionView[]; entries: HistoryEntry[]; users: string[]; records: string[] }
export interface ExplanationRow { month: string; from: string; to: string; team: string; role: string; workingDays: number; dailyRate: string; quantity: string; allocation: string; fx: string; amount: string }
export interface UserView { id: string; username: string; active: boolean; superAdmin: boolean; groupIds: string[]; personId: string | null; personName: string | null }
export interface UsersView { users: UserView[]; groups: { id: string; name: string; roles: string[] }[] }
export interface ApiError { code: string; message: string; fields?: Record<string, string>; conflicts?: { field: string; yours: unknown; saved: unknown }[] }
