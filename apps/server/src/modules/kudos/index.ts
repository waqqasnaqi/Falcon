import { sql, type Selectable } from 'kysely';
import type { z } from 'zod';
import { canAccess, type Access, type GardenView, type KudosFilter, type KudosListView, type KudosView, type newKudos } from '@falcon/shared';
import { kudosFields } from '@falcon/shared';
import { applyChanges, type Changes } from '../../changes.ts';
import type { Db, Schema, Tx } from '../../db.ts';
import { AppError, invalid, notFound } from '../../errors.ts';
import { audit, startOfDay, type Actor } from '../audit/index.ts';
import { getHomes, getPeople, getUnits, type PersonDetails } from '../people/index.ts';
import { getWorkspace } from '../workspace/index.ts';

/** Someone signed in, and the areas they can see and thank in. Everything here is limited to those. */
export interface Visitor extends Actor { personId: string | null; access: Access }

const DAY = 86_400_000, IN_BLOOM = 60 * DAY, SHOUT_OUTS = 2, A_DAY = 20;
type Row = Selectable<Schema['kudos']>;

/** Who lives where now. Leaving someone's area takes their island along, so it is worked out rather than stored. */
async function directory(tx: Tx) {
  const { today, timeZone } = await getWorkspace(tx);
  const [people, homes, units] = [await getPeople(tx), await getHomes(tx, today), await getUnits(tx)];
  const here = (p: PersonDetails) => p.active && !p.erased && (!p.endDate || p.endDate >= today);
  return { today, timeZone, people, homes, areas: units.filter((u) => u.kind === 'area').map(({ id, name }) => ({ id, name })), here };
}
type Directory = Awaited<ReturnType<typeof directory>>;

/** Rows as people see them, oldest first in and newest first out. Needs every row of a month to know its tenth. */
function views(rows: Row[], { people, homes, areas, timeZone }: Directory, visitor: Visitor): KudosView[] {
  const names = new Map(people.map((p) => [p.id, p.name])), areaNames = new Map(areas.map((a) => [a.id, a.name])), counts = new Map<string, number>();
  const month = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }), { superAdmin, areas: levels } = visitor.access;
  return rows.map((r): KudosView => {
    const areaId = homes.get(r.to_id) ?? null, key = `${r.to_id} ${month.format(r.at)}`, nth = (counts.get(key) ?? 0) + 1, given = r.from_id === visitor.personId;
    counts.set(key, nth);
    return {
      id: r.id, toId: r.to_id, to: names.get(r.to_id)!, fromId: r.from_id, from: names.get(r.from_id)!, areaId, area: areaNames.get(areaId ?? '') ?? '', kind: r.kind, note: r.note, at: r.at.toISOString(),
      golden: nth % 10 === 0, canEdit: given && levels[areaId ?? ''] === 'write', canRemove: superAdmin || given || r.to_id === visitor.personId,
    };
  }).filter((k) => (k.areaId ? levels[k.areaId] : superAdmin)).reverse();
}
const inOrder = (tx: Tx) => tx.selectFrom('kudos').selectAll().orderBy('at').orderBy('id');

/** Monday, in the workspace's own time. */
function startOfWeek(today: string, timeZone: string): Date {
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return startOfDay(day.toISOString().slice(0, 10), timeZone);
}
const countSince = async (tx: Tx, personId: string, since: Date, kind?: 'shout-out') => (await tx.selectFrom('kudos').select(sql<number>`count(*)`.as('n')).where('from_id', '=', personId).where('at', '>=', since).$if(!!kind, (q) => q.where('kind', '=', kind!)).executeTakeFirstOrThrow()).n;

export const gardenView = (db: Db, visitor: Visitor): Promise<GardenView> => db.transaction().execute(async (tx) => {
  const who = await directory(tx), { areas: levels } = visitor.access, from = Date.now() - IN_BLOOM;
  const first = new Map((await tx.selectFrom('kudos').select(['to_id', sql<string>`min(at)`.as('at')]).groupBy('to_id').execute()).map((r) => [r.to_id, r.at]));
  const living = who.people.filter(who.here), people = living.flatMap((p) => { const areaId = who.homes.get(p.id); return areaId && levels[areaId] ? [{ id: p.id, name: p.name, areaId, since: first.get(p.id) ?? null }] : []; });
  const shown = new Set(people.map((p) => p.id));
  // Reads a month more than it shows, so the tenth of a month is still the tenth.
  const rows = await inOrder(tx).where('at', '>=', new Date(from - 32 * DAY)).execute();
  return {
    areas: who.areas.filter((a) => levels[a.id]).map((a) => ({ ...a, thank: levels[a.id] === 'write' })), people, me: visitor.personId,
    kudos: views(rows, who, visitor).filter((k) => shown.has(k.toId) && Date.parse(k.at) >= from),
    shoutOutsLeft: visitor.personId ? Math.max(0, SHOUT_OUTS - await countSince(tx, visitor.personId, startOfWeek(who.today, who.timeZone), 'shout-out')) : 0,
    homeless: canAccess(visitor.access, 'capacity.setup', 'write') ? living.filter((p) => !who.homes.has(p.id)).length : 0,
  };
});

export const listKudos = (db: Db, visitor: Visitor, filter: KudosFilter, limit = 300): Promise<KudosListView> => db.transaction().execute(async (tx) => {
  const who = await directory(tx), all = views(await inOrder(tx).execute(), who, visitor), q = filter.q?.toLowerCase();
  const [from, to] = [filter.from && startOfDay(filter.from, who.timeZone).toISOString(), filter.to && startOfDay(filter.to, who.timeZone, 1).toISOString()];
  const matching = all.filter((k) => (!q || `${k.to}\n${k.from}\n${k.note}`.toLowerCase().includes(q)) && (!filter.area || filter.area.includes(k.areaId ?? '')) && (!filter.thanked || filter.thanked.includes(k.toId))
    && (!filter.giver || filter.giver.includes(k.fromId)) && (!filter.kind || filter.kind.includes(k.kind)) && (!from || k.at >= from) && (!to || k.at < to));
  const choices = (pick: (k: KudosView) => [string, string]) => [...new Map(all.map(pick))].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  return { kudos: matching.slice(0, limit), total: matching.length, areas: who.areas.filter((a) => visitor.access.areas[a.id]), people: choices((k) => [k.toId, k.to]), givers: choices((k) => [k.fromId, k.from]) };
});

export const giveKudos = (db: Db, visitor: Visitor, { toId, kind, note }: z.output<typeof newKudos>) => db.transaction().execute(async (tx) => {
  const { personId } = visitor;
  if (!personId) throw invalid('Your login is not linked to a person yet, so a thank-you would have no name on it. Ask a SuperAdmin to set your person in the directory.');
  if (toId === personId) throw invalid('You cannot thank yourself', { toId: 'Choose someone else' });
  const who = await directory(tx), person = who.people.find((p) => p.id === toId), area = who.homes.get(toId), level = visitor.access.areas[area ?? ''];
  if (!person || !who.here(person) || !level) throw notFound('person');
  if (level !== 'write') throw new AppError(403, { code: 'forbidden', message: `You can see ${who.areas.find((a) => a.id === area)!.name}, but not thank people there` });
  if (kind === 'shout-out' && await countSince(tx, personId, startOfWeek(who.today, who.timeZone), 'shout-out') >= SHOUT_OUTS) throw invalid('You have given both of your shout-outs this week. You get two more on Monday.', { kind: 'None left this week' });
  if (await countSince(tx, personId, startOfDay(who.today, who.timeZone)) >= A_DAY) throw invalid(`You have thanked people ${A_DAY} times today. Come back tomorrow for more.`);
  const { id } = await tx.insertInto('kudos').values({ from_id: personId, to_id: toId, kind, note }).returning('id').executeTakeFirstOrThrow();
  await audit(tx, visitor, { record: 'thank-you', recordId: id, label: person.name, action: 'create', changes: { person: who.people.find((p) => p.id === personId)!.name, kind } });
  return id;
});

/** One thank-you, if this person can see it. */
async function find(tx: Tx, visitor: Visitor, id: string): Promise<KudosView> {
  const rows = await tx.selectFrom('kudos').selectAll().where('id', '=', id).execute(), [kudos] = views(rows, await directory(tx), visitor);
  if (!kudos) throw notFound('thank-you');
  return kudos;
}
// The words are between the two of them, so history records that a note changed and not what it said.
export const changeKudos = (db: Db, visitor: Visitor, id: string, changes: Changes<'note'>) => db.transaction().execute(async (tx) => {
  const kudos = await find(tx, visitor, id);
  if (!kudos.canEdit) throw new AppError(403, { code: 'forbidden', message: 'Only the person who gave this can change its note' });
  const { next, changed } = applyChanges(kudosFields, { note: kudos.note }, changes);
  if (!changed.length) return;
  await tx.updateTable('kudos').set({ note: next.note }).where('id', '=', id).execute();
  await audit(tx, visitor, { record: 'thank-you', recordId: id, label: kudos.to, action: 'change note' });
});
export const removeKudos = (db: Db, visitor: Visitor, id: string) => db.transaction().execute(async (tx) => {
  const kudos = await find(tx, visitor, id);
  if (!kudos.canRemove) throw new AppError(403, { code: 'forbidden', message: 'Only the person who gave this, the person who received it or a SuperAdmin can remove it' });
  await tx.deleteFrom('kudos').where('id', '=', id).execute();
  await audit(tx, visitor, { record: 'thank-you', recordId: id, label: kudos.to, action: 'delete', changes: { person: kudos.from, kind: kudos.kind } });
});

/** Every thank-you someone gave or received. */
export const kudosOf = async (tx: Tx, personId: string) => (await tx.selectFrom('kudos').select('id').where((w) => w.or([w('from_id', '=', personId), w('to_id', '=', personId)])).execute()).map((k) => k.id);
/** What was written to or by someone may say who they are. That they were thanked stays. */
export const forgetInKudos = async (tx: Tx, personId: string) => { await tx.updateTable('kudos').set({ note: '' }).where((w) => w.or([w('from_id', '=', personId), w('to_id', '=', personId)])).execute(); };
