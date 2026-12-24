import { z } from 'zod';

const text = (max: number, label: string) => z.string().trim().min(1, `Enter a ${label}`).max(max, `Keep the ${label} to ${max} characters`);
export const isoDate = z.iso.date('Enter a valid date').refine((d) => d >= '1990-01-01' && d <= '2199-12-31', 'Enter a date between 1990 and 2199');
export const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code');
const positive = (label: string, max: number) => z.coerce.number({ error: `Enter a ${label}` }).positive(`The ${label} must be above 0`).max(max, `The ${label} is too large`);
const money = z.string().trim().regex(/^\d{1,12}(\.\d{1,4})?$/, 'Enter an amount with up to four decimals');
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
export const userChange = z.object({ active: z.boolean(), superAdmin: z.boolean(), groupIds: z.array(z.uuid()), personId: z.uuid().nullable() }).partial();

const atMostTenYears = (p: { startDate: string; endDate: string }) => {
  const months = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
  return months(p.endDate) - months(p.startDate) < 120;
};
const lengthError = { message: 'A plan can cover at most 120 months', path: ['endDate'] };
export const newPlan = z.object({ name: text(120, 'name'), currency, startDate: isoDate, endDate: isoDate, copySetupFrom: z.union([z.uuid(), z.literal('').transform(() => undefined)]).optional() })
  .refine(inOrder, orderError).refine(atMostTenYears, lengthError);

export const lineFields = z.object({
  name: text(200, 'name'), workstream: text(120, 'workstream'), startDate: isoDate, endDate: isoDate,
  status: z.enum(LINE_STATUSES), description: z.string().trim().max(2000),
});
export type LineField = keyof z.infer<typeof lineFields>;
export const newLine = lineFields.extend({ status: z.enum(LINE_STATUSES).default('Not Started'), description: z.string().trim().max(2000).default('') }).refine(inOrder, orderError);
export const bulkDates = z.object({ ids: z.array(z.uuid()).min(1, 'Choose at least one line').max(1000), startDate: isoDate.optional(), endDate: isoDate.optional() })
  .refine((v) => v.startDate || v.endDate, 'Enter a start date, an end date or both');

/** Each change carries the value the user was looking at, so only true conflicts are refused. */
const changesTo = <K extends string>(fields: z.ZodType<K, K>) => z.object({
  changes: z.partialRecord(fields as z.ZodEnum<Record<K, K>>, z.object({ from: z.unknown(), to: z.unknown() })).refine((c) => Object.keys(c).length > 0, 'Nothing to change'),
});
export const lineChange = changesTo(lineFields.keyof());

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
const reference = z.union([z.uuid(), z.literal('').transform(() => null), z.null()]);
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
  employeeId: optionalText(60), employer: optional(120), location: optional(120),
  email: z.union([z.literal('').transform(() => null), z.null(), z.email('Enter a valid email address').max(200)]), phone: optionalText(60),
});
export type PersonField = keyof z.infer<typeof personFields>;
export const CONTACT_FIELDS: readonly PersonField[] = ['email', 'phone'];
export const newPerson = personFields.partial().required({ name: true, typeId: true }).extend({ confirmed: z.boolean().default(false) });
export const personChange = changesTo(personFields.keyof());

const pageOf = <T extends readonly [string, ...string[]]>(values: T) => z.enum(values).optional();
const search = z.string().trim().max(100).optional();
export const planFilter = z.object({ q: search, status: pageOf(PLAN_STATUSES), committed: pageOf(['yes', 'no']), department: search, currency: z.string().max(3).optional(), from: isoDate.optional(), to: isoDate.optional() });
export const milestoneFilter = z.object({ q: search, status: pageOf(MILESTONE_STATUSES), owner: z.uuid().optional(), workstream: search, line: z.uuid().optional(), overdue: pageOf(['yes']), from: isoDate.optional(), to: isoDate.optional() });
export const personFilter = z.object({ q: search, type: z.uuid().optional(), status: pageOf(['active', 'inactive']), employer: search, location: search, login: pageOf(['yes', 'no']), from: isoDate.optional(), to: isoDate.optional() });
export const historyFilter = z.object({ user: search, record: search, from: isoDate.optional(), to: isoDate.optional() });
const grouping = z.enum(['quarter', 'year']).optional();
const personFacets = { q: search, type: z.uuid().optional(), status: pageOf(['active', 'inactive']), employer: search, location: search, by: grouping, from: isoDate.optional(), to: isoDate.optional() };
export const resourcingFilter = z.object({
  ...personFacets, team: z.uuid().optional(), role: z.uuid().optional(), roleType: z.uuid().optional(), grade: z.coerce.string().max(2).optional(),
  show: pageOf(['open', 'filled', 'over']), year: z.string().max(9).optional(),
});
export const workloadFilter = z.object({ ...personFacets, show: pageOf(['over', 'free', 'unassigned']), plans: pageOf(['all']) });
export type ResourcingFilter = z.infer<typeof resourcingFilter>;
export type WorkloadFilter = z.infer<typeof workloadFilter>;
export type PlanFilter = z.infer<typeof planFilter>;
export type MilestoneFilter = z.infer<typeof milestoneFilter>;
export type PersonFilter = z.infer<typeof personFilter>;
export type HistoryFilter = z.infer<typeof historyFilter>;

export const lineFilter = z.object({
  q: z.string().trim().max(100).optional(), workstream: z.string().max(120).optional(), status: z.enum(LINE_STATUSES).optional(),
  from: isoDate.optional(), to: isoDate.optional(), archived: z.enum(['yes']).optional(),
});
export type LineFilter = z.infer<typeof lineFilter>;

export const newLineTeam = z.object({ teamId: z.uuid('Choose a delivery team'), allocation: positive('allocation', 1000) });
export const lineTeamChange = z.object({ allocation: positive('allocation', 1000), costExcluded: z.boolean() }).partial();
const share = positive('allocation', 100).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Use at most two decimals');
export const personAssignmentFields = z.object({ startDate: isoDate, endDate: isoDate, allocation: share });
export const wholePersonAssignment = personAssignmentFields.refine(inOrder, orderError);
export type PersonAssignmentField = keyof z.infer<typeof personAssignmentFields>;
export const newPersonAssignment = personAssignmentFields.extend({ personId: z.uuid('Choose a person'), teamId: z.uuid(), roleId: z.uuid(), confirmed }).refine(inOrder, orderError);
export const personAssignmentChange = changesTo(personAssignmentFields.keyof()).extend({ confirmed });
export const transfer = z.object({ place: z.string().regex(/^[0-9a-f-]{36} [0-9a-f-]{36}$/, 'Choose a team and role').transform((v) => { const [teamId, roleId] = v.split(' ') as [string, string]; return { teamId, roleId }; }), startDate: isoDate, allocation: share, confirmed });
export const candidateQuery = z.object({ from: isoDate, to: isoDate, except: z.uuid().optional() });
export const newRate = z.object({ startDate: isoDate, amount: money, currency, unit: z.enum(RATE_UNITS) });
export const roleFields = z.object({ name: text(120, 'name'), grade: z.coerce.number().int().min(5, 'Grades run from 5 to 12').max(12, 'Grades run from 5 to 12'), typeId: z.uuid('Choose a type') });
export const newRole = roleFields.extend({ rate: newRate.optional() });
export const roleChange = changesTo(roleFields.keyof());
export const rateChange = changesTo(newRate.keyof());
export const newTeam = z.object({
  name: text(120, 'name'),
  roles: z.array(z.object({ roleId: z.uuid('Choose a role'), quantity: positive('quantity', 1000) })).min(1, 'Add at least one role')
    .refine((r) => new Set(r.map((x) => x.roleId)).size === r.length, 'Use each role once'),
});
export const teamChange = changesTo(newTeam.keyof());
export const exchangeRate = z.object({ currency, value: z.string().trim().regex(/^\d{1,9}(\.\d{1,8})?$/, 'Enter a number with up to eight decimals').refine((v) => Number(v) > 0, 'Enter a number above 0') });
