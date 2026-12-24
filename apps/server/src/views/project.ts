import { calculateCosts, monthsBetween } from '@falcon/engine';
import type { CatalogueFilter, CatalogueView, HistoryFilter, HistoryView, LineFilter, ProjectView, RateView } from '@falcon/shared';
import type { Db } from '../db.ts';
import { planHistory } from '../modules/audit/index.ts';
import { getCostItems, getExchange, getRates, groupsFor, loadCostModel, toCosts } from '../modules/cost/index.ts';
import { getUnits } from '../modules/people/index.ts';
import { countArchived, getCatalogue, getCostGroups, getLineMilestones, getLines, getPlan, getWorkstreams, listVersions } from '../modules/plan/index.ts';

/** One consistent picture of the plan, even while others are saving. */
export const projectView = (db: Db, planId: string, filter: LineFilter, withCosts: boolean): Promise<ProjectView> =>
  db.transaction().execute(async (tx) => {
    const plan = await getPlan(tx, planId);
    const [only, items, costGroups] = [await groupsFor(tx, planId, filter.group), await getCostItems(tx, planId), await getCostGroups(tx, planId)];
    const [{ teams }, all, workstreams, archivedCount, milestones] = await Promise.all([getCatalogue(tx, planId), getLines(tx, planId, filter), getWorkstreams(tx, planId), countArchived(tx, planId), getLineMilestones(tx, planId)]);
    // A line belongs in a group when it, one of its teams or one of its other costs does. Only those costs are then counted.
    const inGroups = only ? all.filter((l) => [...l.teams, ...(items.get(l.id) ?? [])].some((x) => only.has(x.costGroupId ?? l.costGroupId)) || only.has(l.costGroupId)) : all;
    const byLine = Map.groupBy(milestones, (m) => m.lineId);
    const model = withCosts ? await loadCostModel(tx, planId, filter) : undefined;
    let costs = model && calculateCosts(model, filter, only), lines = inGroups;
    // A range of costs would tell someone who may not see them what they are, so it is ignored without permission.
    if (costs && (filter.costFrom !== undefined || filter.costTo !== undefined)) {
      const { lines: totals } = costs;
      lines = inGroups.filter((l) => { const { total } = totals.get(l.id)!; return (filter.costFrom === undefined || total.gte(filter.costFrom)) && (filter.costTo === undefined || total.lte(filter.costTo)); });
      costs = calculateCosts({ ...model!, lines: model!.lines.filter((l) => lines.some((x) => x.id === l.id)) }, filter, only);
    }
    const from = filter.from && filter.from > plan.startDate ? filter.from : plan.startDate;
    const to = filter.to && filter.to < plan.endDate ? filter.to : plan.endDate;
    return {
      plan, costGroups, workstreams, teams: teams.map(({ id, name }) => ({ id, name })), archivedCount, months: monthsBetween(from, to),
      lines: lines.map((line) => ({
        ...line, milestones: (byLine.get(line.id) ?? []).map(({ lineId: _, ...m }) => m),
        ...(costs && { costs: toCosts(costs.lines.get(line.id)!), costItems: (items.get(line.id) ?? []).map((i) => ({ ...i, total: costs.items.get(i.id)!.total.toFixed(2) })) }),
      })),
      ...(costs && { costs: toCosts(costs) }),
    };
  });

/** The links to organisation teams belong to Capacity, so they are shown only to people who can open it. */
export async function catalogueView(db: Db, planId: string, filter: CatalogueFilter, organisation: boolean, withCosts: boolean): Promise<CatalogueView> {
  const [plan, catalogue, rates, exchange] = await Promise.all([getPlan(db, planId), getCatalogue(db, planId), getRates(db, planId), getExchange(db, planId)]);
  const organisationTeams = organisation ? (await getUnits(db)).filter((u) => u.kind === 'team').map(({ id, name }) => ({ id, name })) : [];
  const applies = (all: RateView[]) => (filter.on ? [all.findLast((r) => r.startDate <= filter.on!) ?? all[0]].filter((r) => r !== undefined) : all);
  const roles = catalogue.roles.map((r) => ({ ...r, rates: applies(rates.get(r.id) ?? []) }));
  const teams = organisation ? catalogue.teams : catalogue.teams.map((t) => ({ ...t, organisationTeamId: null }));
  // Filtering by an amount would tell someone who may not see rates what they are.
  const byRate = withCosts && (filter.currency || filter.rateFrom !== undefined || filter.rateTo !== undefined);
  const rateFits = (r: RateView) => (!filter.currency || filter.currency.includes(r.currency)) && (filter.rateFrom === undefined || Number(r.amount) >= Number(filter.rateFrom)) && (filter.rateTo === undefined || Number(r.amount) <= Number(filter.rateTo));
  const wanted = new Set(roles.filter((r) => (!filter.role || filter.role.includes(r.id)) && (!filter.roleType || filter.roleType.includes(r.typeId)) && (!filter.grade || filter.grade.includes(String(r.grade))) && (!byRate || r.rates.some(rateFits))).map((r) => r.id));
  const aboutRoles = filter.role || filter.roleType || filter.grade || byRate, aboutTeams = filter.team || (organisation && filter.organisationTeam);
  const shownTeams = teams.filter((t) => (!filter.team || filter.team.includes(t.id)) && (!organisation || !filter.organisationTeam || filter.organisationTeam.includes(t.organisationTeamId ?? 'none')) && (!aboutRoles || t.roles.some((r) => wanted.has(r.roleId))));
  const inTeams = new Set(shownTeams.flatMap((t) => t.roles.map((r) => r.roleId)));
  // Every role and team is sent, because dialogs offer them all. `shown` says which ones the filters leave.
  return { plan, ...catalogue, organisationTeams, teams, exchange, roles, shown: { teams: shownTeams.map((t) => t.id), roles: [...wanted].filter((id) => !aboutTeams || inTeams.has(id)) } };
}

export async function historyView(db: Db, planId: string, filter: HistoryFilter, timeZone: string, limit?: number): Promise<HistoryView> {
  const [plan, versions, history] = await Promise.all([getPlan(db, planId), listVersions(db, planId), planHistory(db, planId, filter, timeZone, limit)]);
  return { plan, versions, ...history };
}
