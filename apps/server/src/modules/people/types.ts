import { sql } from 'kysely';
import type { z } from 'zod';
import { workerTypeFields } from '@falcon/shared';
import { applyChanges, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';

/** Worker types such as FTE and Contract. People and the roles in every plan share this one list. */
export const getWorkerTypes = (db: Db | Tx) => db.selectFrom('worker_type').select(['id', 'name']).orderBy('name').execute();
export const getTypeUse = async (db: Db | Tx) => new Map((await db.selectFrom('person').select(['type_id', sql<number>`count(*)`.as('n')]).groupBy('type_id').execute()).map((r) => [r.type_id, r.n]));

async function mustBeNew(tx: Tx, name: string, except?: string): Promise<void> {
  if ((await getWorkerTypes(tx)).some((t) => t.id !== except && t.name.toLowerCase() === name.toLowerCase())) throw invalid('That name is already in use', { name: 'Already in use' });
}
const find = async (tx: Tx, id: string) => { const type = (await getWorkerTypes(tx)).find((t) => t.id === id); if (!type) throw notFound('type'); return type; };

export const createWorkerType = (db: Db, actor: Actor, { name }: z.output<typeof workerTypeFields>) => db.transaction().execute(async (tx) => {
  await mustBeNew(tx, name);
  const { id } = await tx.insertInto('worker_type').values({ name }).returning('id').executeTakeFirstOrThrow();
  await audit(tx, actor, { record: 'worker type', recordId: id, label: name, action: 'create' });
  return id;
});
export const updateWorkerType = (db: Db, actor: Actor, id: string, changes: Changes<string>) => db.transaction().execute(async (tx) => {
  const type = await find(tx, id);
  const { next, changed, log } = applyChanges(workerTypeFields, { name: type.name }, changes);
  if (!changed.length) return;
  await mustBeNew(tx, next.name, id);
  await tx.updateTable('worker_type').set({ name: next.name }).where('id', '=', id).execute();
  await audit(tx, actor, { record: 'worker type', recordId: id, label: next.name, action: 'change', changes: log });
});
/** `usedElsewhere` names what in the plans still needs this type, since this module does not know about plans. */
export const deleteWorkerType = (db: Db, actor: Actor, id: string, usedElsewhere: (tx: Tx) => Promise<string | undefined>) => db.transaction().execute(async (tx) => {
  const type = await find(tx, id), people = (await getTypeUse(tx)).get(id) ?? 0;
  if (people) throw invalid(`${people === 1 ? '1 person has' : `${people} people have`} the type ${type.name}, including anyone who has left. Give them another type first.`);
  const user = await usedElsewhere(tx);
  if (user) throw invalid(`${type.name} is used by ${user}, so it cannot be deleted. You can rename it.`);
  if ((await getWorkerTypes(tx)).length === 1) throw invalid('Keep at least one type, or nobody can be added');
  await tx.deleteFrom('worker_type').where('id', '=', id).execute();
  await audit(tx, actor, { record: 'worker type', recordId: id, label: type.name, action: 'delete' });
});
