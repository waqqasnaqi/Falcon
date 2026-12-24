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
  const { code, constraint = '' } = error as { code?: string; constraint?: string };
  if (code === '23505') {
    if (constraint === 'user_account_username') return invalid('That username is already taken', { username: 'Already taken' });
    if (constraint === 'user_account_person') return invalid('That person already has a login', { personId: 'Already has a login' });
    if (constraint === 'person_employee_id') return invalid('Someone in the directory already has that employee ID', { employeeId: 'Already in use' });
    if (constraint === 'person_email') return invalid('Someone in the directory already has that email address', { email: 'Already in use' });
    if (constraint.startsWith('rate_')) return invalid('This role already has a rate starting on that date', { startDate: 'Already has a rate' });
    return invalid('That name is already in use', { name: 'Already in use' });
  }
  if (code === '23503') return invalid('This refers to something that no longer exists, or is still in use elsewhere');
  if (code === '22P02') return new AppError(404, { code: 'not-found', message: 'Not found' });
  return undefined;
}
