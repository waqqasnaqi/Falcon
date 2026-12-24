import type { Tx } from '../../db.ts';
import { notFound } from '../../errors.ts';

/** Everyone's name by id, after checking that the people asked for exist. */
export async function namesOf(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  const all = new Map((await tx.selectFrom('person').select(['id', 'name']).execute()).map((p) => [p.id, p.name]));
  if (ids.some((id) => !all.has(id))) throw notFound('person');
  return all;
}
