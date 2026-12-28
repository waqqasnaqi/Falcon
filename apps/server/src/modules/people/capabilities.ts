import { sql } from 'kysely';
import type { z } from 'zod';
import { capabilityFields, type CapabilityOption, type peopleCapability } from '@falcon/shared';
import { applyChanges, columnsFor, outOfDate, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { namesOf } from './names.ts';

/** What kind of work someone does, such as Development. People and the roles in every plan share this one list. */
export const getCapabilities = (db: Db | Tx): Promise<CapabilityOption[]> => db.selectFrom('capability').select(['id', 'name', 'retired']).orderBy(sql`fold(name)`).execute();
export const getCapabilityUse = async (db: Db | Tx) => new Map((await db.selectFrom('person').select(['capability_id', sql<number>`count(*)`.as('n')]).where('capability_id', 'is not', null).groupBy('capability_id').execute()).map((r) => [r.capability_id!, r.n]));

async function find(tx: Tx, id: string): Promise<CapabilityOption> {
  const capability = (await getCapabilities(tx)).find((c) => c.id === id);
  if (!capability) throw notFound('capability');
  return capability;
}
/** The name of a capability someone or something is about to get. A retired one can stay where it is, but not be given out. */
export async function capabilityToGive(tx: Tx, id: string | null): Promise<string | null> {
  if (!id) return null;
  const { name, retired } = await find(tx, id);
  if (retired) throw invalid(`${name} is retired. Choose another capability.`, { capabilityId: 'Retired' });
  return name;
}
export const capabilityNames = async (db: Db | Tx) => new Map((await getCapabilities(db)).map((c) => [c.id, c.name]));

export const createCapability = (db: Db, actor: Actor, { name }: { name: string }) => db.transaction().execute(async (tx) => {
  const { id } = await tx.insertInto('capability').values({ name }).returning('id').executeTakeFirstOrThrow();
  await audit(tx, actor, { record: 'capability', recordId: id, label: name, action: 'create' });
  return id;
});
export const updateCapability = (db: Db, actor: Actor, id: string, changes: Changes<string>) => db.transaction().execute(async (tx) => {
  const { name, retired } = await find(tx, id);
  const { next, changed, log } = applyChanges(capabilityFields, { name, retired }, changes);
  if (!changed.length) return;
  await tx.updateTable('capability').set(columnsFor({ name: 'name', retired: 'retired' }, changed, next)).where('id', '=', id).execute();
  await audit(tx, actor, { record: 'capability', recordId: id, label: next.name, action: 'change', changes: log });
});
/** `usedElsewhere` names what in the plans still needs it, since this module does not know about plans. */
export const deleteCapability = (db: Db, actor: Actor, id: string, usedElsewhere: (tx: Tx) => Promise<string | undefined>) => db.transaction().execute(async (tx) => {
  const { name } = await find(tx, id), people = (await getCapabilityUse(tx)).get(id) ?? 0;
  if (people) throw invalid(`${people === 1 ? '1 person has' : `${people} people have`} the capability ${name}, including anyone who has left. Retire it instead.`);
  const user = await usedElsewhere(tx);
  if (user) throw invalid(`${name} is used by ${user}, so it cannot be deleted. Retire it instead.`);
  await tx.deleteFrom('capability').where('id', '=', id).execute();
  await audit(tx, actor, { record: 'capability', recordId: id, label: name, action: 'delete' });
});

/** Gives everyone chosen the same capability, or changes nobody. */
export const setCapability = (db: Db, actor: Actor, { people: shown, capabilityId }: z.output<typeof peopleCapability>) => db.transaction().execute(async (tx) => {
  const personIds = [...new Set(shown.map((p) => p.id))], people = await namesOf(tx, personIds), to = await capabilityToGive(tx, capabilityId), names = await capabilityNames(tx);
  const saved = new Map((await tx.selectFrom('person').select(['id', 'capability_id', 'erased']).where('id', 'in', personIds).execute()).map((p) => [p.id, p]));
  if ([...saved.values()].some((p) => p.erased)) throw invalid('Someone chosen had their personal details erased, so their record can no longer be changed');
  const newer = shown.filter((p) => { const now = saved.get(p.id)!.capability_id; return now !== p.capabilityId && now !== capabilityId; });
  if (newer.length) throw outOfDate([`the capability of ${newer.length > 3 ? `${newer.length} people` : newer.map((p) => people.get(p.id)).join(' and ')}`]);
  const changing = personIds.filter((id) => saved.get(id)!.capability_id !== capabilityId);
  if (!changing.length) return;
  await tx.updateTable('person').set({ capability_id: capabilityId }).where('id', 'in', changing).execute();
  await audit(tx, actor, ...changing.map((id) => ({ record: 'person', recordId: id, label: people.get(id)!, action: 'change', changes: { capability: { from: names.get(saved.get(id)!.capability_id ?? '') ?? null, to } } })));
});
