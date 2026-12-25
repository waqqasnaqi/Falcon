import type { z } from 'zod';
import { AppError, parse } from './errors.ts';

export type Changes<K extends string> = Partial<Record<K, { from: unknown; to: unknown }>>;
/** Compares values as the browser sends them: empty text and null both mean "nothing". */
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');

/**
 * Applies only the fields sent. A field someone else changed since it was loaded is a conflict; other fields are not.
 * Returns the validated record and which fields really changed.
 */
export function applyChanges<S extends z.ZodType<Record<string, unknown>>>(schema: S, saved: Record<string, unknown>, changes: Changes<string>) {
  const wanted = Object.entries(changes) as [string, { from: unknown; to: unknown }][];
  const conflicts = wanted.filter(([f, c]) => !same(saved[f], c.from) && !same(saved[f], c.to)).map(([field, c]) => ({ field, yours: c.to, saved: saved[field] }));
  if (conflicts.length) throw new AppError(409, { code: 'conflict', message: 'Someone else changed this while you were editing', conflicts });
  const next = parse(schema, { ...saved, ...Object.fromEntries(wanted.map(([f, c]) => [f, c.to])) });
  const changed = wanted.map(([f]) => f).filter((f) => !same(next[f], saved[f]));
  return { next, changed, log: Object.fromEntries(changed.map((f) => [f, { from: saved[f], to: next[f] }])) };
}
/** The browser may list the same choices in another order, which is not a change. */
export const sortedList = (changes: Changes<string>, field: string): Changes<string> => {
  const sorted = (v: unknown) => (Array.isArray(v) ? [...new Set(v)].sort() : v), c = changes[field];
  return c ? { ...changes, [field]: { from: sorted(c.from), to: sorted(c.to) } } : changes;
};
/** For a change to several records at once, or to something that is not a list of fields. `what` names what no longer is as it was shown. */
export const outOfDate = (what: string[]) => new AppError(409, { code: 'conflict', message: `Someone else changed ${what.length > 3 ? `${what.slice(0, 3).join(', ')} and ${what.length - 3} more` : what.join(' and ')} while you were editing, so nothing was saved.` });
/** Picks the database columns for the fields that changed. */
export const columnsFor = (columns: Record<string, string>, changed: string[], next: Record<string, unknown>) =>
  Object.fromEntries(changed.map((f) => [columns[f]!, next[f]]));
