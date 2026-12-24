import { canAccess, type Access, type Page, type SearchKind, type SearchView } from '@falcon/shared';
import type { Db, Tx } from '../db.ts';
import { findOrganisationTeams, findPeople } from '../modules/people/index.ts';
import { findLines, findMilestones, findPlans, findTeams } from '../modules/plan/index.ts';
import { MOST, type Found } from '../search.ts';
import { snapshot } from './resourcing.ts';

/** Each kind of record, and the page someone must be able to open to find it. In the order they are shown. */
const KINDS: [SearchKind, Page, (tx: Tx, q: string) => Promise<Found[]>][] = [
  ['plan', 'plan.plans', findPlans], ['line', 'plan.project', findLines], ['milestone', 'plan.milestones', findMilestones],
  ['team', 'plan.teams', findTeams], ['person', 'people.directory', findPeople], ['organisation-team', 'capacity.setup', findOrganisationTeams],
];

export const searchView = (db: Db, q: string, access: Access): Promise<SearchView> => snapshot(db, async (tx) => {
  const groups: SearchView['groups'] = [];
  for (const [kind, page, find] of KINDS) {
    if (!canAccess(access, page)) continue;
    const found = await find(tx, q);
    if (found.length) groups.push({ kind, results: found.slice(0, MOST), more: found.length > MOST });
  }
  return { groups };
});
