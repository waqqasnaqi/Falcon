import type { Db, Tx } from './db.ts';
import { forgetInProblems } from './alerts.ts';
import { invalid } from './errors.ts';
import { loginOf, unlinkPerson } from './modules/access/index.ts';
import { erasures, recordErasure, redact, type Actor } from './modules/audit/index.ts';
import { forgetInCapacity, getLeave, usedInCapacity } from './modules/capacity/index.ts';
import { forgetInKudos, kudosOf } from './modules/kudos/index.ts';
import { deletePerson, findPerson, getPeople, scrubPerson } from './modules/people/index.ts';
import { planNaming } from './modules/plan/index.ts';
import { getAssignments } from './modules/resourcing/index.ts';

// Several modules hold something about a person, so removing one is put together here.

/** For someone added by mistake. Anything that refers to them would lose its meaning, so then they stay. */
export const removePerson = (db: Db, actor: Actor, id: string) => deletePerson(db, actor, id, async (tx) => {
  if ((await getAssignments(tx, { personIds: [id] })).length) return 'assignments in a plan';
  if (await loginOf(tx, id)) return 'a login';
  if ((await kudosOf(tx, id)).length) return 'thank-yous in the Kudos garden';
  return (await usedInCapacity(tx, id)) ?? (await planNaming(tx, id));
});

/** Everything that says who someone was goes. What they did for plans and capacity stays, under a neutral name. */
async function erase(tx: Tx, id: string, name: string, endDate: string | null): Promise<void> {
  const ids = [id, ...(await getAssignments(tx, { personIds: [id] })).map((a) => a.id), ...(await getLeave(tx)).filter((l) => l.personId === id).map((l) => l.id), ...(await kudosOf(tx, id))];
  const { name: before } = await findPerson(tx, id);
  await scrubPerson(tx, id, name, endDate);
  await forgetInCapacity(tx, id);
  await forgetInKudos(tx, id);
  await unlinkPerson(tx, id);
  await forgetInProblems(tx, before);
  await redact(tx, { id, ids, name: before, namesakes: new Set((await getPeople(tx)).filter((p) => p.id !== id).map((p) => p.name.toLowerCase())), to: name });
}
export const erasePerson = (db: Db, actor: Actor, id: string) => db.transaction().execute(async (tx) => {
  const person = await findPerson(tx, id), login = await loginOf(tx, id);
  if (person.erased) throw invalid('Their personal details are already erased');
  if (person.active) throw invalid(`${person.name} is still active. Enter the date they left and make them inactive first.`);
  if (login?.active) throw invalid(`${person.name} can still sign in as ${login.username}. Deactivate that login first.`);
  const name = `Former person ${(await erasures(tx)).length + 1}`;
  await erase(tx, id, name, person.endDate);
  await recordErasure(tx, actor, id, name);
});
/** A backup from before an erasure still has the details. Restoring it must not bring them back. `left` is when each erased person left. */
export async function eraseAgain(tx: Tx, left: Map<string, string | null>): Promise<void> {
  const people = new Map((await getPeople(tx)).map((p) => [p.id, p]));
  for (const { id, name } of await erasures(tx)) if (id && people.get(id)?.erased === false) await erase(tx, id, name, left.get(id) ?? null);
}
