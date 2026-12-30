import { z } from 'zod';
import { LEVELS, PAGES, PERMISSIONS, type Capability, type Page } from './access.ts';

const text = (max: number, label: string) => z.string().trim().min(1, `Enter a ${label}`).max(max, `Keep the ${label} to ${max} characters`);
export const isoDate = z.iso.date('Enter a valid date').refine((d) => d >= '1990-01-01' && d <= '2199-12-31', 'Enter a date between 1990 and 2199');
export const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code');
const positive = (label: string, max: number) => z.coerce.number({ error: `Enter a ${label}` }).positive(`The ${label} must be above 0`).max(max, `The ${label} is too large`);
const money = z.string().trim().regex(/^\d{1,12}(\.\d{1,4})?$/, 'Enter an amount with up to four decimals');
const signedMoney = z.string().trim().regex(/^-?\d{1,12}(\.\d{1,4})?$/, 'Enter an amount with up to four decimals');
const inOrder = (v: { startDate: string; endDate: string }) => v.startDate <= v.endDate;
const orderError = { message: 'The end date must be on or after the start date', path: ['endDate'] };

export const LINE_STATUSES = ['Not Started', 'Planned', 'In Progress', 'At Risk', 'Complete', 'Delayed', 'Cancelled'] as const;
export const RATE_UNITS = ['hour', 'day', 'month', 'year'] as const;

export const username = z.string().trim().min(3, 'Use at least 3 characters').max(60).regex(/^[\p{L}\p{N}._@-]+$/u, 'Use letters, numbers and . _ @ - only');
export const newPassword = z.string().min(12, 'Use at least 12 characters').max(200);
export const credentials = z.object({ username: z.string().trim().min(1, 'Enter your username').max(60), password: z.string().min(1, 'Enter your password').max(200) });
export const setupInput = z.object({ code: z.string().trim().min(1, 'Enter the setup code'), username, password: newPassword });
export const passwordChange = z.object({ current: z.string().min(1, 'Enter your current password').max(200), next: newPassword });
export const newUser = z.object({ username, password: newPassword, groupIds: z.array(z.uuid()).default([]), personId: z.uuid().nullable().default(null) });
export const passwordReset = z.object({ password: newPassword });
/** Many users at once: groups to put them in and groups to take them out of. */
export const usersGroupsChange = z.object({ userIds: z.array(z.uuid()).min(1, 'Choose at least one user').max(500, 'Choose at most 500 users at a time'), add: z.array(z.uuid()).default([]), remove: z.array(z.uuid()).default([]) })
  .refine((v) => v.add.length + v.remove.length > 0, { message: 'Choose a group to add or remove', path: ['add'] })
  .refine((v) => !v.add.some((g) => v.remove.includes(g)), { message: 'A group cannot be both added and removed', path: ['remove'] });

const atMostTenYears = (p: { startDate: string; endDate: string }) => {
  const months = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
  return months(p.endDate) - months(p.startDate) < 120;
};
const lengthError = { message: 'A plan can cover at most 120 months', path: ['endDate'] };
export const newPlan = z.object({ name: text(120, 'name'), currency, startDate: isoDate, endDate: isoDate, copySetupFrom: z.union([z.uuid(), z.literal('').transform(() => undefined)]).optional() })
  .refine(inOrder, orderError).refine(atMostTenYears, lengthError);

const reference = z.union([z.uuid(), z.literal('').transform(() => null), z.null()]);
export const lineFields = z.object({
  name: text(200, 'name'), workstream: text(120, 'workstream'), startDate: isoDate, endDate: isoDate,
  status: z.enum(LINE_STATUSES), description: z.string().trim().max(2000), costGroupId: reference,
});
export const userFields = z.object({ active: z.boolean(), superAdmin: z.boolean(), groupIds: z.array(z.uuid()), personId: reference });
export type LineField = keyof z.infer<typeof lineFields>;
export const newLine = lineFields.extend({ status: z.enum(LINE_STATUSES).default('Not Started'), description: z.string().trim().max(2000).default(''), costGroupId: reference.default(null) }).refine(inOrder, orderError);
/** Changes to several records carry each one as it was shown, so nobody's newer change is overwritten. */
export const bulkChange = z.object({ lines: z.array(z.object({ id: z.uuid(), startDate: isoDate, endDate: isoDate, costGroupId: reference, workstream: z.string().optional(), status: z.string().optional() })).min(1, 'Choose at least one line').max(1000), startDate: isoDate.optional(), endDate: isoDate.optional(), costGroupId: reference.optional(), workstream: text(120, 'workstream').optional(), status: z.enum(LINE_STATUSES).optional(), archived: z.boolean().optional() })
  .refine((v) => v.startDate || v.endDate || v.costGroupId !== undefined || v.workstream || v.status || v.archived !== undefined, 'Choose what to change');

/** Each change carries the value the user was looking at, so only true conflicts are refused. */
const changesTo = <K extends string>(fields: z.ZodType<K, K>) => z.object({
  changes: z.partialRecord(fields as z.ZodEnum<Record<K, K>>, z.object({ from: z.unknown(), to: z.unknown() })).refine((c) => Object.keys(c).length > 0, 'Nothing to change'),
});
export const lineChange = changesTo(lineFields.keyof());
const gapDays = z.coerce.number({ error: 'Enter a number of days' }).int('Use whole days').min(-365, 'At most 365 days').max(365, 'At most 365 days');
/** `lineId` starts after `afterId` ends. A negative gap lets them overlap. */
export const dependencyFields = z.object({ gapDays });
export const newDependency = z.object({ lineId: z.uuid('Choose a line'), afterId: z.uuid('Choose a line'), gapDays: gapDays.default(0) });
export const dependencyChange = changesTo(dependencyFields.keyof());
const dates = z.object({ startDate: isoDate, endDate: isoDate }).refine(inOrder, orderError);
/** Without dates, a line moves just late enough for the work it follows. */
export const lineMovePreview = z.object({ to: dates.optional() });
/** `following`: the later lines to move too, as they were shown. Left out, only the line itself moves. */
export const lineMove = z.object({ from: dates, to: dates, following: z.array(z.object({ id: z.uuid(), to: dates })).max(5000).optional() });
/** Puts a line above another one, or last in the workstream. `from` is the workstream it was in when it was picked up. */
export const linePlace = z.object({ from: lineFields.shape.workstream, workstream: lineFields.shape.workstream, before: z.uuid().nullable() });
export const lineDates = z.object({ lines: z.array(z.object({ id: z.uuid(), from: dates, to: dates })).min(1).max(1000) });
export const userChange = changesTo(userFields.keyof());

export const PLAN_STATUSES = ['Draft', 'Active', 'On Hold', 'Closed'] as const;
const optional = (max: number) => z.string().trim().max(max, `Keep this to ${max} characters`);
export const planFields = z.object({
  name: text(120, 'name'), currency, startDate: isoDate, endDate: isoDate, status: z.enum(PLAN_STATUSES),
  sponsor: optional(120), manager: optional(120), department: optional(120), notes: optional(4000),
});
export const wholePlan = planFields.refine(inOrder, orderError).refine(atMostTenYears, lengthError);
export type PlanField = keyof z.infer<typeof planFields>;
export const planChange = changesTo(planFields.keyof());
export const duplicatePlan = z.object({ name: text(120, 'name') });
/** Set once the user has seen who would go above 100%. */
const confirmed = z.boolean().default(false);
export const commitPlan = z.object({ committed: z.boolean(), confirmed });
export const restorePlan = z.object({ confirmed });
export const archiveLine = z.object({ archived: z.boolean() });
export const newVersion = z.object({ name: text(120, 'name') });

export const MILESTONE_STATUSES = ['Planned', 'At Risk', 'Achieved', 'Missed'] as const;
/** An empty choice in a form means "none". */
export const milestoneFields = z.object({
  name: text(200, 'name'), targetDate: isoDate, status: z.enum(MILESTONE_STATUSES), ownerId: reference, lineId: reference, notes: optional(2000),
});
export type MilestoneField = keyof z.infer<typeof milestoneFields>;
export const newMilestone = milestoneFields.extend({ status: z.enum(MILESTONE_STATUSES).default('Planned'), ownerId: reference.default(null), lineId: reference.default(null), notes: optional(2000).default('') });
export const milestoneChange = changesTo(milestoneFields.keyof());

const optionalDate = z.union([isoDate, z.literal('').transform(() => null), z.null()]);
const optionalText = (max: number) => optional(max).nullable().transform((v) => v || null);
export const personFields = z.object({
  name: text(160, 'name'), typeId: z.uuid('Choose a type'), active: z.boolean(), startDate: optionalDate, endDate: optionalDate,
  employeeId: optionalText(60), employer: optional(120), location: optional(120), countryId: reference, /** What kind of work they do. */ capabilityId: reference,
  email: z.union([z.literal('').transform(() => null), z.null(), z.email('Enter a valid email address').max(200)]), phone: optionalText(60),
});
export type PersonField = keyof z.infer<typeof personFields>;
export const CONTACT_FIELDS: readonly PersonField[] = ['email', 'phone'];
export const newPerson = personFields.partial().required({ name: true, typeId: true }).extend({ confirmed: z.boolean().default(false) });
export const personChange = changesTo(personFields.keyof());

const pageOf = <const T extends readonly [string, ...string[]]>(values: T) => z.enum(values).optional();
const search = z.string().trim().max(100).optional();
/** Several values of one filter widen the results. The address may hold one value or a list. */
const many = <T extends z.ZodType<string>>(one: T) => z.union([z.array(one).min(1).max(100), one.transform((v) => [v])]).optional();
const ids = many(z.uuid());
const idsOrNone = many(z.union([z.uuid(), z.literal('none')]));
const words = (max = 120) => many(z.string().trim().min(1).max(max));
/** Kept in the address by name, so a saved link to "this quarter" moves on with the calendar. The server works out the days. */
export const DATE_PRESETS = ['today', 'this-month', 'last-month', 'next-month', 'this-quarter', 'last-quarter', 'next-quarter', 'this-year', 'sprint', 'pi'] as const;
export type DatePreset = (typeof DATE_PRESETS)[number];
const lastOf = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10);
/** Some pages work in days and others in months. Each accepts both, so dates carry over between them. */
const days = {
  dates: pageOf(DATE_PRESETS),
  from: z.string().transform((v) => (/^\d{4}-\d\d$/.test(v) ? `${v}-01` : v)).pipe(isoDate).optional(),
  to: z.string().transform((v) => (/^\d{4}-\d\d$/.test(v) ? lastOf(v) : v)).pipe(isoDate).optional(),
};
const monthOf = z.string().regex(/^(199\d|20\d\d|21\d\d)-(0[1-9]|1[0-2])$/, 'Choose a month');
const months = { dates: pageOf(DATE_PRESETS), from: z.string().transform((v) => v.slice(0, 7)).pipe(monthOf).optional(), to: z.string().transform((v) => v.slice(0, 7)).pipe(monthOf).optional() };
/** Accepts 8,000,000 as well as 8000000. Something that is not an amount is ignored, so a half-typed one does not clear the other filters. */
const moneyFilter = z.coerce.string().transform((v) => v.replace(/[,\s]/g, '')).pipe(z.string().regex(/^\d{1,12}(\.\d{1,4})?$/)).optional().catch(undefined);
export const planFilter = z.object({ q: search, status: many(z.enum(PLAN_STATUSES)), committed: pageOf(['yes', 'no']), department: words(), sponsor: words(), manager: words(), currency: words(3), ...days, budgetFrom: moneyFilter, budgetTo: moneyFilter });
export const milestoneFilter = z.object({ q: search, status: many(z.enum(MILESTONE_STATUSES)), owner: ids, workstream: words(), line: ids, overdue: pageOf(['yes']), ...days });
export const personFilter = z.object({ q: search, type: ids, status: pageOf(['active', 'inactive']), employer: words(), location: words(), country: idsOrNone, team: ids, capability: idsOrNone, login: pageOf(['yes', 'no']), ...days });
export const historyFilter = z.object({ user: words(), record: words(), action: words(), ...days });
/** `none` stands for changes that belong to no plan, such as people, leave and access. */
export const workspaceHistoryFilter = historyFilter.extend({ plan: idsOrNone });
/** Shows what is not fixed unless asked. */
export const problemFilter = z.object({ show: pageOf(['fixed', 'all']), kind: many(z.enum(['request', 'browser', 'copy', 'disk', 'stop'])), ...days });
export type ProblemFilter = z.infer<typeof problemFilter>;
export const browserError = z.object({ page: z.string().max(200), name: z.string().max(60), message: z.string().max(500), stack: z.string().max(4000) });
export const KUDOS_KINDS = ['thanks', 'kudos', 'shout-out'] as const;
export const kudosFields = z.object({ note: z.string().trim().max(140, 'Keep the note to 140 characters') });
export const newKudos = kudosFields.partial().extend({ toId: z.uuid('Choose who to thank'), kind: z.enum(KUDOS_KINDS), note: kudosFields.shape.note.default('') });
export const kudosChange = changesTo(kudosFields.keyof());
export const kudosFilter = z.object({ q: search, area: ids, thanked: ids, giver: ids, kind: many(z.enum(KUDOS_KINDS)), ...days });
export type KudosFilter = z.infer<typeof kudosFilter>;
export const userFilter = z.object({ q: search, group: ids, role: ids, status: pageOf(['active', 'inactive']), show: pageOf(['never', 'super']), ...days });
const grouping = z.enum(['quarter', 'year']).optional();
const personFacets = { q: search, type: ids, status: pageOf(['active', 'inactive']), employer: words(), location: words(), by: grouping, ...days };
const grades = many(z.coerce.string().max(2));
export const resourcingFilter = z.object({
  ...personFacets, team: ids, role: ids, roleType: ids, grade: grades,
  show: pageOf(['open', 'filled', 'over']), year: z.string().max(9).optional(),
});
export const workloadFilter = z.object({ ...personFacets, show: pageOf(['over', 'free', 'unassigned']), plans: pageOf(['all']) });
export type ResourcingFilter = z.infer<typeof resourcingFilter>;
export type WorkloadFilter = z.infer<typeof workloadFilter>;
export const searchQuery = z.object({ q: z.string().trim().min(1, 'Enter something to search for').max(100, 'Keep the search to 100 characters') });
export type PlanFilter = z.infer<typeof planFilter>;
export type MilestoneFilter = z.infer<typeof milestoneFilter>;
export type PersonFilter = z.infer<typeof personFilter>;
export type HistoryFilter = z.infer<typeof historyFilter>;
export type WorkspaceHistoryFilter = z.infer<typeof workspaceHistoryFilter>;
export type UserFilter = z.infer<typeof userFilter>;

export const lineFilter = z.object({
  q: search, workstream: words(), status: many(z.enum(LINE_STATUSES)), team: ids, ...days, archived: pageOf(['yes']), /** Starts before the work it follows ends. */ early: pageOf(['yes']),
  /** A cost group with everything inside it, or costs in no group. */ group: idsOrNone,
  /** What the line costs in the dates shown. */ costFrom: moneyFilter, costTo: moneyFilter,
});
export type LineFilter = z.infer<typeof lineFilter>;

export const COST_SPLITS = ['group', 'workstream', 'line', 'team', 'role', 'grade', 'type', 'kind'] as const;
export type CostSplit = (typeof COST_SPLITS)[number];
export const costFilter = z.object({
  split: pageOf(COST_SPLITS), by: grouping, ...days, group: idsOrNone, workstream: words(), line: ids, status: many(z.enum(LINE_STATUSES)), team: ids, role: ids, roleType: ids, grade: grades,
  kind: pageOf(['people', 'other']), currency: words(3), /** Total of a row. */ costFrom: moneyFilter, costTo: moneyFilter,
});
export type CostFilter = z.infer<typeof costFilter>;
/** What makes up one amount. Without a row, it is the total. */
/** The line to show every calculation of. */
const detail = z.uuid().optional();
export const costQuestion = costFilter.extend({ row: z.string().max(120).optional(), detail, /** One column of the grid. The filters still apply to the whole range, as they do on the page. */ periodFrom: isoDate.optional(), periodTo: isoDate.optional() });
export const catalogueFilter = z.object({ team: ids, organisationTeam: idsOrNone, role: ids, roleType: ids, capability: idsOrNone, grade: grades, currency: words(3), /** Only the rate that applies on this day. */ on: isoDate.optional(), rateFrom: moneyFilter, rateTo: moneyFilter });
export type CatalogueFilter = z.infer<typeof catalogueFilter>;

export const newLineTeam = z.object({ teamId: z.uuid('Choose a delivery team'), allocation: positive('allocation', 1000) });
export const lineTeamFields = z.object({ allocation: positive('allocation', 1000), costExcluded: z.boolean(), costGroupId: reference });
export const lineTeamChange = changesTo(lineTeamFields.keyof());
const share = positive('allocation', 100).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use at most two decimals');
export const personAssignmentFields = z.object({ startDate: isoDate, endDate: isoDate, allocation: share });
export const wholePersonAssignment = personAssignmentFields.refine(inOrder, orderError);
export type PersonAssignmentField = keyof z.infer<typeof personAssignmentFields>;
export const newPersonAssignment = personAssignmentFields.extend({ personId: z.uuid('Choose a person'), teamId: z.uuid(), roleId: z.uuid(), confirmed }).refine(inOrder, orderError);
export const personAssignmentChange = changesTo(personAssignmentFields.keyof()).extend({ confirmed });
export const transfer = z.object({ place: z.string().regex(/^[0-9a-f-]{36} [0-9a-f-]{36}$/, 'Choose a team and role').transform((v) => { const [teamId, roleId] = v.split(' ') as [string, string]; return { teamId, roleId }; }), startDate: isoDate, allocation: share, confirmed });
export const candidateQuery = z.object({ from: isoDate, to: isoDate, except: z.uuid().optional() });
export const newRate = z.object({ startDate: isoDate, amount: money, currency, unit: z.enum(RATE_UNITS) });
export const roleFields = z.object({ name: text(120, 'name'), grade: z.coerce.number().int().min(5, 'Grades run from 5 to 12').max(12, 'Grades run from 5 to 12'), typeId: z.uuid('Choose a type'), capabilityId: reference });
export const newRole = roleFields.extend({ capabilityId: reference.default(null), rate: newRate.optional() });
export const roleChange = changesTo(roleFields.keyof());
export const roleCapabilities = z.object({ roles: z.array(z.object({ id: z.uuid(), from: reference, to: reference })).min(1).max(500) });
export const rateChange = changesTo(newRate.keyof());
export const newTeam = z.object({
  name: text(120, 'name'), organisationTeamId: reference.default(null),
  roles: z.array(z.object({ roleId: z.uuid('Choose a role'), quantity: positive('quantity', 1000) })).min(1, 'Add at least one role')
    .refine((r) => new Set(r.map((x) => x.roleId)).size === r.length, 'Use each role once'),
});

export const exchangeRate = z.object({ currency, value: z.string().trim().regex(/^\d{1,9}(\.\d{1,8})?$/, 'Enter a number with up to eight decimals').refine((v) => Number(v) > 0, 'Enter a number above 0') });
/** `from` is the value the person was looking at, and null means there was none. */
export const exchangeChange = exchangeRate.extend({ from: z.string().nullable() });
export const teamChange = changesTo(newTeam.keyof());

// Cost groups, other costs, budget and actuals
export const costGroupFields = z.object({ name: text(120, 'name'), parentId: reference });
export type CostGroupField = keyof z.infer<typeof costGroupFields>;
export const costGroupChange = changesTo(costGroupFields.keyof());
export const ITEM_UNITS = ['month', 'year', 'once'] as const;
export const costItemFields = z.object({
  name: text(160, 'name'), amount: money, currency, quantity: positive('quantity', 1_000_000).transform(String), unit: z.enum(ITEM_UNITS),
  yearlyIncrease: z.coerce.number({ error: 'Enter a percentage' }).min(0, 'Enter 0 or more').max(100, 'Enter at most 100').transform(String), costGroupId: reference,
});
export type CostItemField = keyof z.infer<typeof costItemFields>;
export const newCostItem = costItemFields.extend({ yearlyIncrease: costItemFields.shape.yearlyIncrease.default('0'), costGroupId: reference.default(null) });
export const costItemChange = changesTo(costItemFields.keyof());
const budgetValue = z.object({ amount: money.refine((v) => Number(v) > 0, 'Enter an amount above 0'), currency });
export const budgetChange = z.object({ from: budgetValue.nullable(), to: budgetValue.nullable() });
const actualValue = z.object({ amount: signedMoney, currency }).nullable();
const costPlace = z.string().regex(/^(plan|rest|[0-9a-f-]{36}(:rest)?)$/);
/** `from` is the value the person was looking at, and null means nothing recorded. */
export const actualChanges = z.object({
  changes: z.array(z.object({ place: costPlace, month: monthOf, from: actualValue, to: actualValue })).min(1).max(1000, 'Paste at most 1,000 amounts at a time')
    .refine((c) => new Set(c.map((x) => `${x.place} ${x.month}`)).size === c.length, 'The same month appears twice'),
});
export const budgetQuestion = z.object({ place: costPlace, from: isoDate.optional(), to: isoDate.optional(), detail });
export const budgetFilter = z.object({ by: grouping, ...months, group: idsOrNone, show: pageOf(['missing', 'recorded', 'over', 'under']) });
export type BudgetFilter = z.infer<typeof budgetFilter>;
export const overviewFilter = z.object({ by: grouping, ...months });
export type OverviewFilter = z.infer<typeof overviewFilter>;

// Leave and capacity
const percent = (label: string, from = 0) => z.coerce.number({ error: `Enter a ${label}` }).min(from, `The ${label} must be at least ${from}`).max(100, `The ${label} can be at most 100`).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use at most two decimals');
/** An empty box means "not set", which is different from 0. */
const orNothing = <T extends z.ZodType>(schema: T) => z.union([z.null(), z.literal('').transform(() => null), schema]);
const wholeNumber = (label: string, from: number, to: number) => z.coerce.number({ error: `Enter a ${label}` }).int(`The ${label} must be a whole number`).min(from, `Use ${from} to ${to}`).max(to, `Use ${from} to ${to}`);

export const UNIT_KINDS = ['portfolio', 'area', 'team'] as const;
export type UnitKind = (typeof UNIT_KINDS)[number];
export const unitFields = z.object({ name: text(120, 'name'), parentId: reference });
export const newUnit = unitFields.extend({ kind: z.enum(UNIT_KINDS), parentId: reference.default(null) });
export const unitChange = changesTo(unitFields.keyof());
const shares = z.array(z.object({ teamId: z.uuid('Choose a team'), share: percent('share', 0.01) })).max(20)
  .refine((r) => new Set(r.map((x) => x.teamId)).size === r.length, 'Choose each team once')
  .refine((r) => r.reduce((n, x) => n + x.share, 0) <= 100 + 1e-6, 'The shares add up to more than 100%');
const chosen = z.array(z.uuid()).min(1, 'Choose at least one person').max(2000);
/** `teams` beside each person: the ones they were shown in on that date. */
export const placement = z.object({ people: z.array(z.object({ id: z.uuid(), teams: shares })).min(1, 'Choose at least one person').max(2000), startDate: isoDate, teams: shares });
export const inCapacity = z.object({ personIds: chosen, included: z.boolean() });

const weekend = z.array(z.number().int().min(1).max(7)).max(6, 'Leave at least one working day').transform((d) => [...new Set(d)].sort());
export const settingFields = z.object({ weekend, sprintDays: wholeNumber('sprint length', 1, 30), pastLeaveOpen: z.boolean() });
export const settingChange = changesTo(settingFields.keyof());
export const countryFields = z.object({ name: text(60, 'name'), weekend });
/** `copyFrom`: another country, or 'standard'. */
export const newCountry = countryFields.extend({ copyFrom: z.union([z.uuid(), z.literal('standard'), z.literal('')]).default('') });
export const countryChange = changesTo(countryFields.keyof());
export const inCountryFields = z.object({ people: z.array(z.object({ id: z.uuid(), countryId: reference })).min(1, 'Choose at least one person').max(2000), countryId: reference });
export const capabilityFields = z.object({ name: text(60, 'name'), /** No longer offered, but kept where it is used. */ retired: z.boolean() });
export const newCapability = capabilityFields.pick({ name: true });
export const capabilityChange = changesTo(capabilityFields.keyof());
export const peopleCapability = z.object({ people: z.array(z.object({ id: z.uuid(), capabilityId: reference })).min(1, 'Choose at least one person').max(2000), capabilityId: reference });
const lines = z.string().trim().min(1, 'Enter at least one holiday').max(20_000);
export const holidayLines = z.object({ countryId: reference.default(null), lines });
/** `calendar`: the standard one, a country's, or one kept only for this plan. */
export const planSettingFields = z.object({
  hoursPerDay: positive('number of hours', 24).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use at most two decimals').transform(String),
  calendar: z.union([z.enum(['standard', 'own']), z.uuid()]), weekend,
});
export const planSettingChange = changesTo(planSettingFields.keyof());
export const planHolidayLines = z.object({ lines });
export const leaveTypeFields = z.object({ name: text(60, 'name'), maxDays: wholeNumber('maximum', 1, 1100) });
export const leaveTypeChange = changesTo(leaveTypeFields.keyof());

export const leaveFields = z.object({ personId: z.uuid('Choose a person'), typeId: z.uuid('Choose a type'), startDate: isoDate, endDate: isoDate, startHalf: z.boolean(), endHalf: z.boolean(), note: optional(200) });
export const wholeLeave = leaveFields.refine(inOrder, orderError).refine((l) => l.startDate < l.endDate || !(l.startHalf && l.endHalf), { message: 'Choose the morning, the afternoon or the whole day', path: ['startHalf'] });
export type LeaveField = keyof z.infer<typeof leaveFields>;
/** Without a person, the leave is for whoever is signed in. */
export const newLeave = leaveFields.extend({ personId: z.uuid().optional(), startHalf: z.boolean().default(false), endHalf: z.boolean().default(false), note: optional(200).default('') });
export const leaveChange = changesTo(leaveFields.keyof());

export const sprintFields = z.object({ id: z.uuid().nullable().default(null), name: text(80, 'name'), startDate: isoDate, endDate: isoDate, activeCapacity: orNothing(percent('active capacity')) }).refine(inOrder, orderError);
export const piFields = z.object({
  name: text(80, 'name'), description: optional(500), startDate: isoDate, endDate: isoDate, activeCapacity: percent('active capacity'),
  sprints: z.array(sprintFields).max(60, 'A PI can have at most 60 sprints').refine((s) => new Set(s.map((x) => x.name.toLowerCase())).size === s.length, 'Give each sprint a different name'),
});
export const wholePi = piFields.refine(inOrder, orderError).refine((p) => Date.parse(p.endDate) - Date.parse(p.startDate) < 400 * 86_400_000, { message: 'A PI can last at most 400 days', path: ['endDate'] });
export type PiField = keyof z.infer<typeof piFields>;
export const newPi = piFields.omit({ sprints: true }).extend({ description: optional(500).default(''), activeCapacity: percent('active capacity').default(100) });
export const piChange = changesTo(piFields.keyof()).extend({ confirmed });
export const piReset = z.object({ confirmed });
export const PI_STATUSES = ['Draft', 'Active', 'Closed'] as const;
export const piStatus = z.object({ status: z.enum(['Active', 'Closed']) });
export const overrideFields = z.object({
  allocation: orNothing(percent('allocation')),
  adjustment: orNothing(z.coerce.number({ error: 'Enter a number of days' }).min(-60, 'Use -60 to 60 days').max(60, 'Use -60 to 60 days').refine((v) => Number.isInteger(v * 2), 'Use whole or half days')),
});
export const overrideChange = changesTo(overrideFields.keyof()).extend({ reason: text(200, 'reason') });

const unitFacets = { team: ids, area: ids, portfolio: ids };
export const leaveFilter = z.object({
  view: pageOf(['calendar', 'list']), span: pageOf(['quarter', 'year']), on: isoDate.optional(), q: search, ...unitFacets, location: words(), country: idsOrNone, leaveType: ids,
  show: pageOf(['away', 'mine']), when: pageOf(['past', 'all']), ...days,
});
const capacityFacets = { by: pageOf(['day', 'sprint', 'month', 'quarter']), pi: z.uuid().optional(), ...days, ...unitFacets };
/** The page address turns a plain 5 into a number, so both are accepted. */
const amount = z.coerce.string().trim().regex(/^\d{1,6}(\.\d{1,2})?$/).optional().catch(undefined);
export const capacityFilter = z.object({ ...capacityFacets, q: search, type: ids, location: words(), country: idsOrNone, show: pageOf(['away', 'adjusted']), min: amount, max: amount });
export const capacityQuestion = capacityFilter.extend({ from: isoDate, to: isoDate, person: z.uuid().optional(), unit: z.union([z.uuid(), z.literal('none')]).optional() });
export const demandFilter = z.object({ ...capacityFacets, /** An uncommitted plan to try. */ plan: z.uuid().optional(), /** Count only these plans. */ only: ids, deliveryTeam: ids, show: pageOf(['short']) });
export const availabilityFilter = z.object({
  /** Months unless chosen. Sprints are left to Team capacity and Demand. */ by: pageOf(['day', 'week', 'quarter']), ...days, ...unitFacets, /** What the rows are. Capabilities unless chosen. */ split: pageOf(['area', 'team']), view: pageOf(['coming', 'places']), capability: idsOrNone, q: search, type: ids, location: words(), country: idsOrNone,
  /** An uncommitted plan to try. */ plan: z.uuid().optional(), /** Only people and places in these plans. */ only: ids,
});
/** A row of the page, such as `area:<id>/capability:none`. */
export const availabilityQuestion = availabilityFilter.extend({ from: isoDate, to: isoDate, /** All the dates on the page. They decide who is in the chosen plans. */ shownFrom: isoDate.optional(), shownTo: isoDate.optional(), row: z.string().regex(/^(capability|area|team):([0-9a-f-]{36}|none)(\/(capability|team):([0-9a-f-]{36}|none))?$/).optional() });
export const organisationFilter = z.object({ q: search, team: idsOrNone, type: ids, location: words(), country: idsOrNone });
export type LeaveFilter = z.infer<typeof leaveFilter>;
export type CapacityFilter = z.infer<typeof capacityFilter>;
export type CapacityQuestion = z.infer<typeof capacityQuestion>;
export type AvailabilityFilter = z.infer<typeof availabilityFilter>;
export type AvailabilityQuestion = z.infer<typeof availabilityQuestion>;
export type DemandFilter = z.infer<typeof demandFilter>;
export type OrganisationFilter = z.infer<typeof organisationFilter>;

// Access and workspace settings
const level = z.enum(LEVELS);
export const accessRoleFields = z.object({
  name: text(60, 'name'), capabilities: z.partialRecord(z.enum(['plan', 'capacity', 'people'] satisfies Capability[]), level),
  /** Only where a page differs from its capability. */ pages: z.partialRecord(z.enum(Object.keys(PAGES) as [Page, ...Page[]]), level), permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length),
  /** Whose islands in the Kudos garden: `all`, `own` or the id of an area. */ areas: z.record(z.union([z.literal('all'), z.literal('own'), z.uuid()]), level).default({}),
});
/** What one user gets in one area. Null follows their roles. */
export const userAreaChange = z.object({ areaId: z.uuid(), from: level.nullable(), to: level.nullable() });
export const accessRoleChange = changesTo(accessRoleFields.keyof());
export const accessGroupFields = z.object({ name: text(60, 'name'), roleIds: z.array(z.uuid()).max(50) });
export const accessGroupChange = changesTo(accessGroupFields.keyof());
const knownZone = (v: string) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } };
export const workspaceFields = z.object({ timeZone: z.string().trim().min(1, 'Choose a time zone').max(60).refine(knownZone, 'Choose a time zone from the list'), startMonth: wholeNumber('month', 1, 12) });
export const workspaceChange = changesTo(workspaceFields.keyof());
export const workerTypeFields = z.object({ name: text(60, 'name') });
export const workerTypeChange = changesTo(workerTypeFields.keyof());
