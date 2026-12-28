import type { Access, Level, Page, Permission, RoleGrant } from './access.ts';
import type { CostSplit, DatePreset, KUDOS_KINDS } from './schemas.ts';

export type Session = { state: 'setup' } | { state: 'signed-out' } | { state: 'signed-in'; username: string; access: Access; /** For themselves, or for others if they manage leave. */ canBookLeave: boolean };
export interface PlanSummary { id: string; name: string; currency: string; startDate: string; endDate: string; status: string; committed: boolean; revision: number; lineCount: number; sponsor: string; manager: string; department: string; notes: string }
/** `costs.budget` is in the plan's own currency. */
export interface PlansView { plans: (PlanSummary & { costs?: { budget: string | null } })[]; total: number; departments: string[]; sponsors: string[]; managers: string[]; currencies: string[] }
/** Money, in the plan currency. The server removes any `cost`, `costs` or `rates` field unless the user has "view-costs". */
export interface Costs { total: string; months: Record<string, string> }
export interface LineView {
  id: string; name: string; workstream: string; startDate: string; endDate: string; status: string; description: string;
  costGroupId: string | null;
  teams: { id: string; teamId: string; teamName: string; allocation: string; costExcluded: boolean; /** Null follows the line. */ costGroupId: string | null }[];
  milestones: { id: string; name: string; targetDate: string; status: string }[];
  /** What it starts after, and what starts after it. */
  after: DependencyView[]; before: DependencyView[];
  archived: boolean;
  costs?: Costs;
  /** Costs other than people. Hidden like `costs`. */
  costItems?: CostItemView[];
}
/** `lineId` is the line at the other end. `early`: the later line starts before the earlier one ends. */
export interface DependencyView { id: string; lineId: string; name: string; archived: boolean; gapDays: number; early: boolean }
export interface MovedLine { id: string; name: string; from: { startDate: string; endDate: string }; to: { startDate: string; endDate: string } }
/** What moving a line would do. `blocked`: why the later lines cannot move with it. `costs` are plan totals. */
export interface MovePreview { line: MovedLine; following: MovedLine[]; blocked?: string; costs?: { now: string; alone: string; together: string } }
export interface CostItemView { id: string; name: string; amount: string; currency: string; quantity: string; unit: 'month' | 'year' | 'once'; yearlyIncrease: string; costGroupId: string | null; total: string }
export interface CostGroupView { id: string; name: string; parentId: string | null }
export interface MoneyValue { amount: string; currency: string }
export interface ProjectView { plan: PlanSummary; costGroups: CostGroupView[]; months: string[]; /** The month the financial year starts in. */ startMonth: number; workstreams: string[]; teams: Choice[]; archivedCount: number; lines: LineView[]; /** Every current line, whatever the filters, to choose from. */ choices: (Choice & { workstream: string })[]; costs?: Costs }
export interface RateView { id: string; startDate: string; amount: string; currency: string; unit: string }
export interface RoleView { id: string; name: string; grade: number; typeId: string; type: string; capabilityId: string | null; capability: string; rates?: RateView[] }
export interface CatalogueView { plan: PlanSummary; roleTypes: { id: string; name: string }[]; capabilities: CapabilityOption[]; roles: RoleView[]; teams: { id: string; name: string; organisationTeamId: string | null; roles: { roleId: string; roleName: string; quantity: string }[] }[]; /** Empty for people who cannot open Capacity. */ organisationTeams: { id: string; name: string }[]; exchange: { currency: string; value: string }[]; /** Ids of what the filters leave. */ shown: { teams: string[]; roles: string[] } }
export interface MilestoneView { id: string; name: string; targetDate: string; status: string; ownerId: string | null; ownerName: string | null; lineId: string | null; lineName: string | null; workstream: string | null; notes: string; overdue: boolean }
export interface MilestonesView { plan: PlanSummary; milestones: MilestoneView[]; total: number; lines: { id: string; name: string; workstream: string }[]; owners: { id: string; name: string }[] }
/** The server removes `contact` unless the user has "view-contacts". */
export interface PersonView { id: string; name: string; typeId: string; type: string; active: boolean; startDate: string | null; endDate: string | null; employeeId: string | null; employer: string; location: string; countryId: string | null; country: string; capabilityId: string | null; capability: string; teams: string; hasLogin: boolean; /** Personal details were erased on request. */ erased: boolean; contact?: { email: string | null; phone: string | null } }
export interface PeopleView { people: PersonView[]; total: number; types: { id: string; name: string }[]; employers: string[]; locations: string[]; teams: { id: string; name: string }[]; countries: Choice[]; capabilities: CapabilityOption[] }
export interface PersonName { id: string; name: string; active: boolean }
export interface VersionView { id: string; name: string; createdAt: string; createdBy: string; lineCount: number }
/** Entries about rates carry their detail in `costs`, so it is hidden with all other money. */
export interface HistoryEntry { id: string; at: string; username: string; record: string; label: string; action: string; changes?: Record<string, unknown>; costs?: Record<string, unknown>; /** The plan it belongs to, where the page covers more than one. */ plan?: string }
export interface HistoryView { plan: PlanSummary; versions: VersionView[]; entries: HistoryEntry[]; users: string[]; records: string[]; actions: string[] }
/** Every change in the workspace, including those that belong to no plan. */
export interface WorkspaceHistoryView { entries: HistoryEntry[]; total: number; users: string[]; records: string[]; actions: string[]; plans: Choice[] }
export interface ExplanationRow { month: string; from: string; to: string; team: string; role: string; workingDays: number; dailyRate: string; quantity: string; allocation: string; fx: string; amount: string }
export interface Explanation { people: ExplanationRow[]; peopleTotal: string; other: { month: string; name: string; /** 0 unless it is charged by the month. */ days: number; daysInMonth: number; amount: string }[]; otherTotal: string }
export interface UserView { id: string; username: string; active: boolean; superAdmin: boolean; groupIds: string[]; personId: string | null; personName: string | null; lastSignIn: string | null; /** The Kudos garden, area by area. `set` is what was chosen for this user; null follows their roles. */ areas: Record<string, { roles: Level; set: Level | null }> }
export interface AccessRoleView extends RoleGrant { id: string; name: string; /** Groups that include it. */ groups: string[] }
export interface AccessGroupView { id: string; name: string; roleIds: string[]; members: number }
export interface UsersView { users: UserView[]; total: number; groups: AccessGroupView[]; roles: AccessRoleView[]; areas: Choice[] }
/** What the reader may do, and which of their groups allows it. */
export interface OwnAccessView { username: string; person: string | null; superAdmin: boolean; groups: { name: string; roles: string[] }[]; pages: { page: Page; level: Level; from: string[] }[]; permissions: { permission: Permission; from: string[] }[]; /** Islands in the Kudos garden. */ areas: { name: string; thank: boolean }[] }
export type KudosKind = (typeof KUDOS_KINDS)[number];
export interface KudosView { id: string; toId: string; to: string; fromId: string; from: string; areaId: string | null; area: string; kind: KudosKind; note: string; at: string; /** Every tenth thank-you to someone in a month. */ golden: boolean; canEdit: boolean; canRemove: boolean }
/** Only what is on islands the reader can see. */
export interface GardenView { areas: (Choice & { thank: boolean })[]; people: (Choice & { areaId: string; /** When they were first thanked. Their plot stays from then on. */ since: string | null })[]; /** The person who is signed in. */ me: string | null; /** Still in bloom. */ kudos: KudosView[]; shoutOutsLeft: number; /** People in no area, who have no island. Only for whoever can change that. */ homeless: number }
export interface KudosListView { kudos: KudosView[]; total: number; areas: Choice[]; people: Choice[]; givers: Choice[] }
export interface WorkspaceView { timeZone: string; startMonth: number; timeZones: string[]; /** Plans with a yearly rate, whose costs follow the financial year. */ yearlyPlans: number; types: (Choice & { people: number; plans: number })[] }
/** What a named date range means today. */
export interface DateRangeView { key: DatePreset; from: string; to: string }
export interface DatesView { ranges: DateRangeView[]; startMonth: number }
export interface PlanSettingsView { plan: PlanSummary; hoursPerDay: string; /** 'standard', 'own' or the id of a country. */ calendar: string; weekend: number[]; holidays: { date: string; name: string }[]; calendars: (Choice & { weekend: number[]; holidays: number })[] }
export interface SafetyCopy { name: string; at: string; reason: string; size: number }
export interface BackupView { copies: SafetyCopy[]; folder: string }
export type ProblemKind = 'request' | 'browser' | 'copy' | 'disk' | 'stop';
export interface ProblemView { id: number; kind: ProblemKind; title: string; detail: string; times: number; firstAt: string; lastAt: string; fixedAt: string | null }
/** `alerts.to` is only the host: the full address works like a password. */
export interface ProblemsView { problems: ProblemView[]; open: number; alerts: { to: string | null; lastAt: string | null; error: string | null } }
export interface RestoreReport { from: string; notes: string[]; tables: { name: string; now: number; then: number }[]; historyAdded: number; missingLogins: string[] }
export interface ApiError { code: string; message: string; fields?: Record<string, string>; conflicts?: { field: string; yours: unknown; saved: unknown }[] }

export interface PeriodView { key: string; from: string; to: string; label: string; group: string; partial: boolean; sprint?: { id: string; piId: string; closed: boolean } }
export interface StaffingFigures { needed: number; filled: number; open: number }
/** Values in arrays line up with the view's periods. */
export interface AssignedPerson {
  id: string; planId: string; planName: string; teamId: string; teamName: string; roleId: string; roleName: string;
  personId: string; personName: string; startDate: string; endDate: string; allocation: number;
  /** The person's highest total in each period, when it is above 100%; otherwise 0. */
  over: number[];
  /** Something that stops this assignment filling its place, such as the person leaving. */
  problem: string | null;
}
export interface PlaceView { roleId: string; name: string; grade: number; type: string; quantity: number; figures: StaffingFigures[]; openFrom: string | null; openTo: string | null; openNow: number; people: AssignedPerson[] }
export interface Overload { personId: string; name: string; from: string; to: string; total: number; plans: string[] }
export interface PersonFacets { types: { id: string; name: string }[]; employers: string[]; locations: string[] }
export interface ResourcingView {
  plan: PlanSummary; periods: PeriodView[]; years: string[]; facets: PersonFacets;
  teams: { id: string; name: string; load: number[]; places: PlaceView[] }[];
  catalogue: { id: string; name: string; roles: { id: string; name: string; grade: number; type: string }[] }[];
  totals: StaffingFigures[]; overall: StaffingFigures; assigned: number; overloads: Overload[];
}
export interface Candidate { id: string; name: string; typeId: string; type: string; free: number; problem: string | null }
export interface WorkloadView { periods: PeriodView[]; facets: PersonFacets; total: number; people: { id: string; name: string; type: string; /** Null while the person does not work here. */ load: (number | null)[]; assignments: AssignedPerson[] }[] }

// Leave and capacity
export interface UnitView { id: string; kind: 'portfolio' | 'area' | 'team'; name: string; parentId: string | null }
/** Without a country, it belongs to the standard calendar. */
export interface Holiday { id: string; countryId: string | null; date: string; name: string }
export interface Choice { id: string; name: string }
/** What kind of work someone does, such as Development. Access uses the same word for a group of pages; see access.ts. */
export interface CapabilityOption extends Choice { retired: boolean }
export interface CapabilityView extends CapabilityOption { people: number; /** Plans with a role that has it. */ plans: number }
export interface CountryView extends Choice { weekend: number[]; people: number }
export interface PlacementSet { startDate: string; teams: { teamId: string; name: string; share: number }[] }
export interface MemberView { id: string; name: string; type: string; included: boolean; country: string; countryId: string | null; current: PlacementSet['teams']; sets: PlacementSet[] }
export interface OrganisationView { units: (UnitView & { people: number })[]; people: MemberView[]; total: number; types: Choice[]; countries: Choice[]; locations: string[] }
export interface LeaveTypeView { id: string; name: string; maxDays: number }
/** `weekend` is the standard calendar's: for sprints, and for everyone without a country. */
export interface CapacitySettings extends CalendarSettings { capabilities: CapabilityView[]; /** Plans that follow each calendar, by country id or 'standard'. */ followers: Record<string, number> }
export interface CalendarSettings { weekend: number[]; countries: CountryView[]; /** People who follow the standard calendar. */ withoutCountry: number; sprintDays: number; pastLeaveOpen: boolean; holidays: Holiday[]; types: LeaveTypeView[] }
export interface HolidayReport { added: number; skipped: { line: string; reason: string }[] }
/** `detail` is present only on a person's own leave and for people who manage others' leave. */
export interface LeaveView { id: string; startDate: string; endDate: string; startHalf: boolean; endHalf: boolean; days: number; canEdit: boolean; detail?: { typeId: string; type: string; note: string } }
export interface LeavePage {
  me: { id: string; name: string; countryId: string | null } | null; canBook: boolean; canManage: boolean; pastLeaveOpen: boolean; today: string; from: string; to: string; awayToday: number; awayThisWeek: number;
  weekend: number[]; countries: { id: string; name: string; weekend: number[] }[]; holidays: Holiday[]; sprints: { id: string; name: string; startDate: string; endDate: string }[]; types: LeaveTypeView[]; units: UnitView[]; locations: string[];
  /** Everyone leave can be booked for. Empty unless the reader manages others' leave. */
  everyone: { id: string; name: string; countryId: string | null }[];
  people: { id: string; name: string; countryId: string | null; teams: string; mine: boolean; leave: LeaveView[] }[];
}
export interface SprintView { id: string; name: string; startDate: string; endDate: string; activeCapacity: number | null; workingDays: number; overrides: number }
export interface PiView { id: string; name: string; description: string; startDate: string; endDate: string; status: string; activeCapacity: number; sprints: SprintView[]; /** No longer the standard sprints for these dates. */ customised: boolean }
export interface PisView { pis: PiView[]; sprintDays: number }
export interface CapacityRow { key: string; id: string | null; kind: 'portfolio' | 'area' | 'team' | 'person' | 'none'; name: string; people: number; available: number[]; total: number; /** Periods in which someone changed this person's allocation or days. */ adjusted?: boolean[]; children: CapacityRow[] }
interface PeriodRange { periods: PeriodView[]; by: 'day' | 'sprint' | 'month' | 'quarter'; from: string; to: string; /** Set when the range was too long to show in full. */ shortened: string | null; pis: { id: string; name: string; status: string }[]; units: UnitView[] }
export interface CapacityView extends PeriodRange { rows: CapacityRow[]; available: number[]; lost: number[]; people: number; total: { available: number; leave: number; holidays: number }; facets: PersonFacets; countries: Choice[] }
export interface CapacitySegment { from: string; to: string; working: number; holidays: number; leave: number; active: number; adjustment: number; allocation: number; teams: { name: string; share: number }[]; available: number }
export interface CapacityAnswer { people: { id: string; name: string; working: number; holidays: number; leave: number; available: number; segments: CapacitySegment[] }[]; override: { allocation: number | null; adjustment: number | null; reason: string } | null }
export interface DemandRow { id: string; name: string; area: string; available: number[]; demand: number[]; total: { available: number; demand: number }; sources: { planId: string; plan: string; team: string; demand: number[]; total: number }[] }
export interface DemandView extends PeriodRange { teams: DemandRow[]; available: number[]; demand: number[]; unlinked: { planId: string; plan: string; team: string; days: number }[]; /** Uncommitted plans that could be tried. */ plans: Choice[]; counted: number; /** Plans that count, before `only` narrows them. */ included: Choice[]; deliveryTeams: Choice[] }
/** Working days. `available` is always `allocated` and `free` together; `over` is what is booked beyond someone's time, and `needed` is places nobody fills. */
export interface AvailabilityFigures { available: number; allocated: number; free: number; over: number; needed: number }
export interface AvailabilityRow { /** Says which people and places are in it. See `availabilityQuestion`. */ key: string; name: string; detail: string; people: number; figures: AvailabilityFigures[]; total: AvailabilityFigures; children: AvailabilityRow[] }
export interface BookingView { planId: string; plan: string; team: string; role: string; startDate: string; endDate: string; allocation: number }
/** Someone whose work in a plan ends. `share` is the part of their time that is free from `date`. */
export interface ComingFree { personId: string; name: string; capability: string; teams: string; date: string; share: number; ending: BookingView[]; next: BookingView | null }
export interface UnfilledPlace { planId: string; plan: string; team: string; role: string; grade: number; capability: string; organisationTeam: string; from: string; to: string; /** The most that are open on one day. */ places: number; days: number }
export interface AvailabilityMember extends AvailabilityFigures { id: string; name: string; capability: string; teams: string; bookings: BookingView[] }
export interface AvailabilityView extends Omit<PeriodRange, 'by' | 'pis'> {
  by: 'day' | 'week' | 'month' | 'quarter';
  rows: AvailabilityRow[]; figures: AvailabilityFigures[]; total: AvailabilityFigures; people: number; overbooked: number; coming: ComingFree[]; /** Later than `to` when nobody chose dates. */ comingUntil: string; places: UnfilledPlace[]; /** False while people are filtered, because places have no person to match. */ countsPlaces: boolean;
  /** What still has no capability. */ unset: { people: number; roles: number; plans: Choice[] }; capabilities: CapabilityOption[]; facets: PersonFacets; countries: Choice[];
  /** Uncommitted plans that could be tried. */ plans: Choice[]; counted: number; included: Choice[]; /** Only in exports. */ members?: AvailabilityMember[];
}
export interface AvailabilityAnswer { people: AvailabilityMember[]; places: UnfilledPlace[]; total: AvailabilityFigures }

/** Money in the plan currency. `state` says how far actuals cover the forecast; `above` means one was recorded for a larger group. */
export interface BudgetCell { forecast: string; actual: string | null; variance: string | null; state: 'none' | 'partly' | 'complete' | 'above'; /** A past month with cost and no actual. */ missing: boolean; /** Recorded exactly here, as it was typed. Months only. */ entry?: MoneyValue }
export interface BudgetRow { place: string; groupId: string | null; name: string; depth: number; kind: 'plan' | 'group' | 'rest'; total: BudgetCell & { estimate: string | null }; cells: BudgetCell[] }
export interface BudgetView {
  plan: PlanSummary; calculatedAt: string; currencies: string[]; costGroups: CostGroupView[]; months: string[]; by: 'month' | 'quarter' | 'year';
  /** For the whole plan, whatever the filters. `inPlan` is the budget in the plan currency. */
  whole: { budget: (MoneyValue & { inPlan: string }) | null; forecast: string; actual: string | null; open: string; estimate: string; left: string | null };
  periods: PeriodView[]; rows: BudgetRow[]; filtered: boolean;
}

/** One thing to look into, with the page and filters that show it. */
export interface Attention { kind: string; tone: 'bad' | 'warn'; title: string; detail: string; page: 'project' | 'milestones' | 'resourcing' | 'budget'; search: Record<string, string | string[]> }
/** Only the steps the reader can do something about. `left` counts what is missing, where that can be counted. */
export interface SetupStep { key: 'roles' | 'teams' | 'lines' | 'work' | 'people' | 'budget'; done: boolean; left: number }
export interface StreamView { name: string; from: string | null; to: string | null; lines: number; delayed: number; atRisk: number; complete: number; milestones: { id: string; name: string; targetDate: string; status: string; overdue: boolean }[] }
/** Values in arrays line up with the periods. */
export interface OverviewFigures {
  by: 'month' | 'quarter' | 'year'; periods: PeriodView[];
  costs?: { forecast: string[]; /** Null for people who cannot open the budget. */ actual: (string | null)[] | null };
  /** People needed and assigned, as full-time equivalents. */ staffing: StaffingFigures[] | null;
}
/** A part is null, or has no `costs`, when the reader cannot open the page it comes from. */
export interface OverviewView extends OverviewFigures {
  plan: PlanSummary; months: string[]; steps: SetupStep[]; attention: Attention[];
  streams: StreamView[] | null; /** Milestones that belong to no line. */ planMilestones: StreamView['milestones'];
  nextMilestones: StreamView['milestones'] | null; moreMilestones: number;
  /** The whole plan, whatever the filters. */ outlook: { costs?: BudgetView['whole'] };
  /** The other two groupings, for the Excel file. */ also?: OverviewFigures[];
}

export type SearchKind = 'plan' | 'line' | 'milestone' | 'team' | 'person' | 'organisation-team';
export interface SearchResult { id: string; name: string; detail: string; status: string | null; date: string | null; planId: string | null; planName: string | null }
/** Only kinds with something found, best match first. `more` means there are others that are not listed. */
export interface SearchView { groups: { kind: SearchKind; results: SearchResult[]; more: boolean }[] }

export interface CostRow { key: string; name: string; detail: string; total: string; cells: string[] }
/** Values in arrays line up with the periods. */
export interface CostView {
  plan: PlanSummary; split: CostSplit; by: 'month' | 'quarter' | 'year'; periods: PeriodView[]; from: string; to: string; costs: { rows: CostRow[]; total: string; cells: string[] };
  facets: { groups: CostGroupView[]; workstreams: string[]; lines: Choice[]; teams: Choice[]; roles: Choice[]; types: Choice[]; grades: string[]; currencies: string[] };
}
/** The lines behind one amount, biggest first. The working is there only when one line is asked for. */
export interface Breakdown { costs: { total: string; lines: { id: string; name: string; workstream: string; total: string }[]; working?: Explanation; actuals?: { place: string; month: string; amount: string; currency: string; inPlan: string }[] } }
