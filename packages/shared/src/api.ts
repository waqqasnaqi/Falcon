import type { Access } from './access.ts';

export type Session = { state: 'setup' } | { state: 'signed-out' } | { state: 'signed-in'; username: string; access: Access };
export interface PlanSummary { id: string; name: string; currency: string; startDate: string; endDate: string; status: string; committed: boolean; revision: number; lineCount: number }
/** Money, in the plan currency. The server removes any `cost`, `costs` or `rates` field unless the user has "view-costs". */
export interface Costs { total: string; months: Record<string, string> }
export interface LineView {
  id: string; name: string; workstream: string; startDate: string; endDate: string; status: string; description: string;
  teams: { id: string; teamId: string; teamName: string; allocation: string }[];
  costs?: Costs;
}
export interface ProjectView { plan: PlanSummary; months: string[]; workstreams: string[]; lines: LineView[]; costs?: Costs }
export interface RateView { id: string; startDate: string; amount: string; currency: string; unit: string }
export interface RoleView { id: string; name: string; grade: number; type: string; rates?: RateView[] }
export interface CatalogueView { plan: PlanSummary; roleTypes: { id: string; name: string }[]; roles: RoleView[]; teams: { id: string; name: string; roles: { roleId: string; roleName: string; quantity: string }[] }[] }
export interface ExplanationRow { month: string; from: string; to: string; team: string; role: string; workingDays: number; dailyRate: string; quantity: string; allocation: string; fx: string; amount: string }
export interface UserView { id: string; username: string; active: boolean; superAdmin: boolean; groupIds: string[] }
export interface UsersView { users: UserView[]; groups: { id: string; name: string; roles: string[] }[] }
export interface ApiError { code: string; message: string; fields?: Record<string, string>; conflicts?: { field: string; yours: string; saved: string }[] }
