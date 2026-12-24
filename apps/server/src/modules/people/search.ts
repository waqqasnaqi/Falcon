import { sql } from 'kysely';
import type { Tx } from '../../db.ts';
import { MOST, wordsOf, type Found } from '../../search.ts';

const none = sql<null>`null`;
/** By name or employee ID. Contact details are never searched, or a match would confirm them. */
export const findPeople = (tx: Tx, q: string): Promise<Found[]> => {
  const words = wordsOf(q), name = sql<string>`person.name`;
  return tx.selectFrom('person').innerJoin('worker_type', 'worker_type.id', 'person.type_id')
    .select(['person.id', 'person.name', sql<string>`worker_type.name || case when employer = '' then '' else ', ' || employer end`.as('detail'), sql<string | null>`case when active then null else 'Inactive' end`.as('status'), none.as('date'), none.as('planId'), none.as('planName')])
    .where(words.where(sql`person.name || ' ' || coalesce(employee_id, '')`)).orderBy('active', 'desc').orderBy(words.rank(name)).orderBy(sql`fold(person.name)`).limit(MOST + 1).execute();
};
export const findOrganisationTeams = (tx: Tx, q: string): Promise<Found[]> => {
  const words = wordsOf(q), name = sql<string>`organisation_unit.name`;
  return tx.selectFrom('organisation_unit').select(['id', 'name', sql<string>`''`.as('detail'), none.as('status'), none.as('date'), none.as('planId'), none.as('planName')])
    .where('kind', '=', 'team').where(words.where(name)).orderBy(words.rank(name)).orderBy(sql`fold(name)`).limit(MOST + 1).execute();
};
