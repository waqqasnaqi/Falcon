import type { ApiError } from '@falcon/shared';
import type { z } from 'zod';

export class AppError extends Error {
  constructor(readonly status: number, readonly body: ApiError, readonly headers: Record<string, string> = {}) { super(body.message); }
}
export const notFound = (what: string) => new AppError(404, { code: 'not-found', message: `This ${what} no longer exists` });
export const invalid = (message: string, fields?: Record<string, string>) => new AppError(422, { code: 'invalid', message, ...(fields && { fields }) });

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join('.')] ??= issue.message;
  throw invalid(result.error.issues[0]!.message, fields);
}

/** Turns a database constraint failure into something a person can act on. */
export function fromDatabase(error: unknown): AppError | undefined {
  const { errcode, message = '' } = error as { errcode?: number; message?: string };
  // SQLite names the index or the columns, for example: UNIQUE constraint failed: rate.role_id, rate.start_date
  const about = (what: string) => message.includes(what);
  if (errcode === 2067 || errcode === 1555) {
    if (about('user_account_username')) return invalid('That username is already taken', { username: 'Already taken' });
    if (about('user_account.person_id')) return invalid('That person already has a login', { personId: 'Already has a login' });
    if (about('person_employee_id')) return invalid('Someone in the directory already has that employee ID', { employeeId: 'Already in use' });
    if (about('person_email')) return invalid('Someone in the directory already has that email address', { email: 'Already in use' });
    if (about('rate.role_id')) return invalid('This role already has a rate starting on that date', { startDate: 'Already has a rate' });
    if (about('pi_one_active')) return invalid('Another PI is already active. Close it first.');
    if (about('organisation_unit') || about('leave_type') || about('country_name') || about('cost_group_name') || about('pi_name')) return invalid('That name is already in use', { name: 'Already in use' });
    return invalid('That name is already in use', { name: 'Already in use' });
  }
  if (errcode === 787) return invalid('This refers to something that no longer exists, or is still in use elsewhere');
  return undefined;
}
