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
export const newUser = z.object({ username, password: newPassword, groupIds: z.array(z.uuid()).default([]) });
export const userChange = z.object({ active: z.boolean(), superAdmin: z.boolean(), groupIds: z.array(z.uuid()) }).partial();

export const newPlan = z.object({ name: text(120, 'name'), currency, startDate: isoDate, endDate: isoDate })
  .refine(inOrder, orderError)
  .refine((p) => {
    const months = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
    return months(p.endDate) - months(p.startDate) < 120;
  }, { message: 'A plan can cover at most 120 months', path: ['endDate'] });

export const lineFields = z.object({
  name: text(200, 'name'), workstream: text(120, 'workstream'), startDate: isoDate, endDate: isoDate,
  status: z.enum(LINE_STATUSES), description: z.string().trim().max(2000),
});
export type LineField = keyof z.infer<typeof lineFields>;
export const newLine = lineFields.extend({ status: z.enum(LINE_STATUSES).default('Not Started'), description: z.string().trim().max(2000).default('') }).refine(inOrder, orderError);
/** Each change carries the value the user was looking at, so only true conflicts are refused. */
export const lineChange = z.object({
  changes: z.partialRecord(lineFields.keyof(), z.object({ from: z.string(), to: z.string() })).refine((c) => Object.keys(c).length > 0, 'Nothing to change'),
});

export const lineFilter = z.object({
  q: z.string().trim().max(100).optional(), workstream: z.string().max(120).optional(), status: z.enum(LINE_STATUSES).optional(),
  from: isoDate.optional(), to: isoDate.optional(),
});
export type LineFilter = z.infer<typeof lineFilter>;

export const newLineTeam = z.object({ teamId: z.uuid('Choose a delivery team'), allocation: positive('allocation', 1000) });
export const newRate = z.object({ startDate: isoDate, amount: money, currency, unit: z.enum(RATE_UNITS) });
export const newRole = z.object({ name: text(120, 'name'), grade: z.coerce.number().int().min(5, 'Grades run from 5 to 12').max(12, 'Grades run from 5 to 12'), typeId: z.uuid('Choose a type'), rate: newRate.optional() });
export const newTeam = z.object({
  name: text(120, 'name'),
  roles: z.array(z.object({ roleId: z.uuid('Choose a role'), quantity: positive('quantity', 1000) })).min(1, 'Add at least one role')
    .refine((r) => new Set(r.map((x) => x.roleId)).size === r.length, 'Use each role once'),
});
