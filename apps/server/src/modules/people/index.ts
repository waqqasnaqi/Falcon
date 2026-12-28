import { sql } from 'kysely';
import type { z } from 'zod';
import { CONTACT_FIELDS, personFields, type PeopleView, type PersonField, type PersonFilter, type PersonName, type newPerson } from '@falcon/shared';
import { applyChanges, columnsFor, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { AppError, invalid, notFound } from '../../errors.ts';
import { audit, type Actor } from '../audit/index.ts';
import { capabilityNames, capabilityToGive, getCapabilities } from './capabilities.ts';
import { countryChoices, getCountries } from './countries.ts';
import { getWorkerTypes } from './types.ts';
import { getPlacements, getUnits, teamsOn } from './organisation.ts';

export * from './capabilities.ts';
export * from './countries.ts';
export * from './organisation.ts';
export * from './search.ts';
export * from './types.ts';

export const getPersonNames = (db: Db | Tx): Promise<PersonName[]> => db.selectFrom('person').select(['id', 'name', 'active']).orderBy(sql`fold(name)`).execute();

export interface PersonDetails { id: string; name: string; active: boolean; startDate: string | null; endDate: string | null; typeId: string; type: string; employer: string; location: string; inCapacity: boolean; countryId: string | null; capabilityId: string | null; erased: boolean }
/** Never includes contact details. */
export const getPeople = (db: Db | Tx): Promise<PersonDetails[]> => db.selectFrom('person').innerJoin('worker_type', 'worker_type.id', 'person.type_id')
  .select(['person.id', 'person.name', 'active', 'start_date as startDate', 'end_date as endDate', 'type_id as typeId', 'worker_type.name as type', 'employer', 'location', 'in_capacity as inCapacity', 'country_id as countryId', 'capability_id as capabilityId', 'erased']).orderBy(sql`fold(person.name)`).execute();

/** `withLogin` comes from the access module: this module does not know about accounts. */
export async function listPeople(db: Db, filter: PersonFilter, withLogin: string[], today: string): Promise<PeopleView> {
  let query = db.selectFrom('person').innerJoin('worker_type', 'worker_type.id', 'person.type_id').select([
    'person.id', 'person.name', 'type_id as typeId', 'worker_type.name as type', 'active', 'start_date as startDate', 'end_date as endDate',
    'employee_id as employeeId', 'employer', 'location', 'country_id as countryId', 'capability_id as capabilityId', 'erased', 'email', 'phone']);
  if (filter.q) query = query.where(sql<boolean>`instr(fold(person.name || ' ' || coalesce(employee_id, '')), fold(${filter.q})) > 0`);
  if (filter.type) query = query.where('type_id', 'in', filter.type);
  if (filter.status) query = query.where('active', '=', filter.status === 'active');
  if (filter.employer) query = query.where('employer', 'in', filter.employer);
  if (filter.location) query = query.where('location', 'in', filter.location);
  if (filter.country) query = query.where(sql`coalesce(country_id, 'none')`, 'in', filter.country);
  if (filter.capability) query = query.where(sql`coalesce(capability_id, 'none')`, 'in', filter.capability);
  if (filter.from) query = query.where((eb) => eb.or([eb('end_date', 'is', null), eb('end_date', '>=', filter.from!)]));
  if (filter.to) query = query.where((eb) => eb.or([eb('start_date', 'is', null), eb('start_date', '<=', filter.to!)]));
  if (filter.login) query = query.where('person.id', filter.login === 'yes' ? 'in' : 'not in', withLogin);
  const distinct = async (column: 'employer' | 'location') => (await db.selectFrom('person').select(column).distinct().where(column, '!=', '').orderBy(column).execute()).map((r) => r[column]!);
  const [rows, { total }, types, employers, locations, units, placements, countries, capabilities] = await Promise.all([
    query.orderBy(sql`fold(person.name)`).execute(),
    db.selectFrom('person').select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow(),
    getWorkerTypes(db), distinct('employer'), distinct('location'), getUnits(db), getPlacements(db), countryChoices(db), getCapabilities(db),
  ]);
  const logins = new Set(withLogin), countryNames = new Map(countries.map((c) => [c.id, c.name])), work = new Map(capabilities.map((c) => [c.id, c.name]));
  const teams = units.filter((u) => u.kind === 'team'), names = new Map(teams.map((t) => [t.id, t.name]));
  const current = new Map(rows.map((p) => [p.id, teamsOn(placements.get(p.id), today)]));
  return {
    people: rows.filter((p) => !filter.team || current.get(p.id)!.some((t) => t.teamId && filter.team!.includes(t.teamId))).map(({ email, phone, ...p }) => ({ ...p, country: countryNames.get(p.countryId ?? '') ?? '', capability: work.get(p.capabilityId ?? '') ?? '', teams: current.get(p.id)!.flatMap((t) => (t.teamId ? [names.get(t.teamId)!] : [])).join(', '), hasLogin: logins.has(p.id), contact: { email, phone } })),
    total, types, employers, locations, teams: teams.map(({ id, name }) => ({ id, name })), countries, capabilities,
  };
}

const COLUMN: Record<PersonField, string> = { name: 'name', typeId: 'type_id', active: 'active', startDate: 'start_date', endDate: 'end_date', employeeId: 'employee_id', employer: 'employer', location: 'location', countryId: 'country_id', capabilityId: 'capability_id', email: 'email', phone: 'phone' };
/** History cannot be edited, so contact details would outlive a request to erase them. It records only that they changed. */
const withoutContacts = (changes: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(changes).map(([f, v]) => [f, (CONTACT_FIELDS as readonly string[]).includes(f) && v ? 'changed' : v]));
function datesInOrder(p: { startDate?: string | null; endDate?: string | null; active?: boolean }) {
  // Without an end date their places would look filled for ever.
  if (p.active === false && !p.endDate) throw invalid('Enter the date they left, so their places show as open from then', { endDate: 'Needed for someone inactive' });
  if (p.startDate && p.endDate && p.endDate < p.startDate) throw invalid('The end date must be on or after the start date', { endDate: 'Before the start date' });
}

/** History shows the country and capability by name, because an id means nothing to a reader. */
async function withNames(tx: Tx, changes: Record<string, unknown>) {
  const { countryId, capabilityId, ...rest } = changes;
  const named = (value: unknown, names: Map<string, string>) => { const name = (id: unknown) => names.get(id as string) ?? null; return typeof value === 'object' ? { from: name((value as { from: unknown }).from), to: name((value as { to: unknown }).to) } : name(value); };
  return { ...rest, ...(countryId ? { country: named(countryId, new Map((await getCountries(tx)).map((c) => [c.id, c.name]))) } : {}), ...(capabilityId ? { capability: named(capabilityId, await capabilityNames(tx)) } : {}) };
}

export const createPerson = (db: Db, actor: Actor, { confirmed, ...input }: z.output<typeof newPerson>) => db.transaction().execute(async (tx) => {
  datesInOrder(input);
  // The directory exists to hold each person once, so a matching name needs a second look.
  const twin = await tx.selectFrom('person').select(['employer', 'location']).where(sql`fold(name)`, '=', input.name.toLowerCase()).executeTakeFirst();
  if (twin && !confirmed) {
    const detail = [twin.employer, twin.location].filter(Boolean).join(', ');
    throw new AppError(409, { code: 'similar', message: `${input.name} is already in the directory${detail ? ` (${detail})` : ''}. Add another person with the same name?` });
  }
  await capabilityToGive(tx, input.capabilityId ?? null);
  const { id } = await tx.insertInto('person').values({
    name: input.name, type_id: input.typeId, start_date: input.startDate ?? null, end_date: input.endDate ?? null, active: input.active ?? true,
    employee_id: input.employeeId ?? null, employer: input.employer ?? '', location: input.location ?? '', country_id: input.countryId ?? null, capability_id: input.capabilityId ?? null, email: input.email ?? null, phone: input.phone ?? null,
  }).returning('id').executeTakeFirstOrThrow();
  await audit(tx, actor, { record: 'person', recordId: id, label: input.name, action: 'create', changes: await withNames(tx, withoutContacts(input)) });
  return id;
});

export const updatePerson = (db: Db, actor: Actor, id: string, changes: Changes<PersonField>) => db.transaction().execute(async (tx) => {
  const row = await tx.selectFrom('person').selectAll().where('id', '=', id).executeTakeFirst();
  if (!row) throw notFound('person');
  if (row.erased) throw invalid('Their personal details were erased, so this record can no longer be changed');
  const saved = Object.fromEntries(Object.entries(COLUMN).map(([f, c]) => [f, row[c as keyof typeof row]]));
  const { next, changed, log } = applyChanges(personFields, saved, changes);
  datesInOrder(next);
  if (!changed.length) return;
  if (changed.includes('capabilityId')) await capabilityToGive(tx, next.capabilityId);
  await tx.updateTable('person').set(columnsFor(COLUMN, changed, next)).where('id', '=', id).execute();
  await audit(tx, actor, { record: 'person', recordId: id, label: next.name, action: 'change', changes: await withNames(tx, withoutContacts(log)) });
});

export async function findPerson(tx: Tx, id: string): Promise<PersonDetails> {
  const person = (await getPeople(tx)).find((p) => p.id === id);
  if (!person) throw notFound('person');
  return person;
}
/** `usedBy` lets other modules object, since this one does not know about plans, leave or logins. */
export const deletePerson = (db: Db, actor: Actor, id: string, usedBy: (tx: Tx) => Promise<string | undefined>) => db.transaction().execute(async (tx) => {
  const { name } = await findPerson(tx, id), use = await usedBy(tx);
  if (use) throw invalid(`${name} has ${use}, so they cannot be deleted. If they have left, make them inactive instead.`);
  await tx.deleteFrom('team_allocation').where('person_id', '=', id).execute();
  await tx.deleteFrom('person').where('id', '=', id).execute();
  await audit(tx, actor, { record: 'person', recordId: id, label: name, action: 'delete' });
});
/** Dates, type, country and teams stay, because past figures are worked out from them. */
export const scrubPerson = (tx: Tx, id: string, name: string, endDate: string | null) => tx.updateTable('person')
  .set({ name, erased: true, active: false, employee_id: null, email: null, phone: null, employer: '', location: '', ...(endDate && { end_date: endDate }) }).where('id', '=', id).execute();
