import { sql } from 'kysely';
import type { Tx } from '../../db.ts';
import { MOST, wordsOf, type Found } from '../../search.ts';

const none = sql<null>`null`, planName = sql<string>`p.name`;
const closedLast = sql`p.status = 'Closed'`;

export const findPlans = (tx: Tx, q: string): Promise<Found[]> => {
  const words = wordsOf(q);
  return tx.selectFrom('plan as p').select(['p.id', 'p.name', 'p.department as detail', 'p.status', none.as('date'), none.as('planId'), none.as('planName')])
    .where(words.where(sql`p.name || ' ' || p.department || ' ' || p.manager`)).orderBy(words.rank(planName)).orderBy(closedLast).orderBy(sql`fold(p.name)`).limit(MOST + 1).execute();
};
/** Archived lines are left out, as they are on the project plan. */
export const findLines = (tx: Tx, q: string): Promise<Found[]> => {
  const words = wordsOf(q), name = sql<string>`l.name`;
  return tx.selectFrom('project_line as l').innerJoin('plan as p', 'p.id', 'l.plan_id').select(['l.id', 'l.name', 'l.workstream as detail', 'l.status', none.as('date'), 'p.id as planId', 'p.name as planName'])
    .where('l.archived', '=', false).where(words.where(sql`l.name || ' ' || l.workstream`, planName)).orderBy(words.rank(name)).orderBy(closedLast).orderBy(sql`fold(l.name)`).orderBy(sql`fold(p.name)`).limit(MOST + 1).execute();
};
export const findMilestones = (tx: Tx, q: string): Promise<Found[]> => {
  const words = wordsOf(q), name = sql<string>`m.name`;
  return tx.selectFrom('milestone as m').innerJoin('plan as p', 'p.id', 'm.plan_id').select(['m.id', 'm.name', sql<string>`''`.as('detail'), 'm.status', 'm.target_date as date', 'p.id as planId', 'p.name as planName'])
    .where(words.where(name, planName)).orderBy(words.rank(name)).orderBy(closedLast).orderBy('m.target_date').orderBy(sql`fold(m.name)`).limit(MOST + 1).execute();
};
export const findTeams = (tx: Tx, q: string): Promise<Found[]> => {
  const words = wordsOf(q), name = sql<string>`t.name`;
  return tx.selectFrom('delivery_team as t').innerJoin('plan as p', 'p.id', 't.plan_id').select(['t.id', 't.name', sql<string>`''`.as('detail'), none.as('status'), none.as('date'), 'p.id as planId', 'p.name as planName'])
    .where(words.where(name, planName)).orderBy(words.rank(name)).orderBy(closedLast).orderBy(sql`fold(t.name)`).orderBy(sql`fold(p.name)`).limit(MOST + 1).execute();
};
