import { sql } from 'kysely';
import type { z } from 'zod';
import { countryFields, type CountryView } from '@falcon/shared';
import { applyChanges, columnsFor, outOfDate, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { namesOf } from './names.ts';

export const getCountries = (db: Db | Tx): Promise<CountryView[]> => db.selectFrom('country')
  .select(['id', 'name', 'weekend', sql<number>`(select count(*) from person where country_id = country.id)`.as('people')]).orderBy(sql`fold(name)`).execute();
/** What a page needs to offer countries as a choice. */
export const countryChoices = async (db: Db | Tx) => (await getCountries(db)).map(({ id, name }) => ({ id, name }));
async function find(tx: Tx, id: string): Promise<CountryView> {
  const country = (await getCountries(tx)).find((c) => c.id === id);
  if (!country) throw notFound('country');
  return country;
}

/** `prepare` lets the capacity module copy holidays, since this one does not know about them. */
export const createCountry = (db: Db, actor: Actor, input: z.output<typeof countryFields>, prepare: (tx: Tx, id: string) => Promise<void>) => db.transaction().execute(async (tx) => {
  const { id } = await tx.insertInto('country').values({ name: input.name, weekend: input.weekend }).returning('id').executeTakeFirstOrThrow();
  await audit(tx, actor, { record: 'country', recordId: id, label: input.name, action: 'create', changes: { weekend: input.weekend } });
  await prepare(tx, id);
  return id;
});
export const updateCountry = (db: Db, actor: Actor, id: string, changes: Changes<string>, calendarChanged: (tx: Tx, countryId: string, what: string) => Promise<void>) => db.transaction().execute(async (tx) => {
  const { name, weekend } = await find(tx, id);
  const { next, changed, log } = applyChanges(countryFields, { name, weekend }, changes);
  if (!changed.length) return;
  await tx.updateTable('country').set(columnsFor({ name: 'name', weekend: 'weekend' }, changed, next)).where('id', '=', id).execute();
  await audit(tx, actor, { record: 'country', recordId: id, label: next.name, action: 'change', changes: log });
  if (changed.includes('weekend')) await calendarChanged(tx, id, 'Weekend changed');
});
/** Its holidays go with it. People do not: they would quietly move to another calendar. */
export const deleteCountry = (db: Db, actor: Actor, id: string, usedElsewhere: (tx: Tx) => Promise<string | undefined>) => db.transaction().execute(async (tx) => {
  const country = await find(tx, id);
  if (country.people) throw invalid(`${country.people === 1 ? '1 person is' : `${country.people} people are`} in ${country.name}, including anyone who has left. Give them another country first.`);
  const user = await usedElsewhere(tx);
  if (user) throw invalid(`${user[0]!.toUpperCase()}${user.slice(1)} follows the calendar of ${country.name}. Choose another calendar for it first.`);
  await tx.deleteFrom('country').where('id', '=', id).execute();
  await audit(tx, actor, { record: 'country', recordId: id, label: country.name, action: 'delete' });
});

export const setCountry = (db: Db, actor: Actor, shown: { id: string; countryId: string | null }[], countryId: string | null) => db.transaction().execute(async (tx) => {
  const personIds = [...new Set(shown.map((p) => p.id))];
  const people = await namesOf(tx, personIds);
  const to = countryId ? (await find(tx, countryId)).name : null;
  const saved = new Map((await tx.selectFrom('person').select(['id', 'country_id']).where('id', 'in', personIds).execute()).map((p) => [p.id, p.country_id]));
  const newer = shown.filter((p) => saved.get(p.id) !== p.countryId && saved.get(p.id) !== countryId);
  if (newer.length) throw outOfDate([`the country of ${newer.length > 3 ? `${newer.length} people` : newer.map((p) => people.get(p.id)).join(' and ')}`]);
  await tx.updateTable('person').set({ country_id: countryId }).where('id', 'in', personIds).execute();
  await audit(tx, actor, ...personIds.map((id) => ({ record: 'person', recordId: id, label: people.get(id)!, action: 'change', changes: { country: to } })));
});
