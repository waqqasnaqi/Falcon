import { calculateCosts, explainItems, explainLine, monthsBetween } from '@falcon/engine';
import type { CatalogueView, Explanation, HistoryFilter, HistoryView, LineFilter, ProjectView } from '@falcon/shared';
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
    const [all, workstreams, archivedCount, milestones] = await Promise.all([getLines(tx, planId, filter), getWorkstreams(tx, planId), countArchived(tx, planId), getLineMilestones(tx, planId)]);
    // A line belongs in a group when it, one of its teams or one of its other costs does. Only those costs are then counted.
    const lines = only ? all.filter((l) => [...l.teams, ...(items.get(l.id) ?? [])].some((x) => only.has(x.costGroupId ?? l.costGroupId)) || only.has(l.costGroupId)) : all;
    const byLine = Map.groupBy(milestones, (m) => m.lineId);
    const costs = withCosts ? calculateCosts(await loadCostModel(tx, planId, filter), filter, only) : undefined;
    const from = filter.from && filter.from > plan.startDate ? filter.from : plan.startDate;
    const to = filter.to && filter.to < plan.endDate ? filter.to : plan.endDate;
    return {
      plan, costGroups, workstreams, archivedCount, months: monthsBetween(from, to),
      lines: lines.map((line) => ({
        ...line, milestones: (byLine.get(line.id) ?? []).map(({ lineId: _, ...m }) => m),
        ...(costs && { costs: toCosts(costs.lines.get(line.id)!), costItems: (items.get(line.id) ?? []).map((i) => ({ ...i, total: costs.items.get(i.id)!.total.toFixed(2) })) }),
      })),
      ...(costs && { costs: toCosts(costs) }),
    };
  });

export async function explanation(db: Db, planId: string, lineId: string, filter: LineFilter): Promise<{ costs: Explanation }> {
  const [model, catalogue, items, only] = await Promise.all([loadCostModel(db, planId), getCatalogue(db, planId), getCostItems(db, planId), groupsFor(db, planId, filter.group)]);
  const teams = new Map(catalogue.teams.map((t) => [t.id, t.name]));
  const roles = new Map(catalogue.roles.map((r) => [r.id, r.name]));
  const names = new Map((items.get(lineId) ?? []).map((i) => [i.id, i.name]));
  const [people, other] = [explainLine(model, lineId, filter, only), explainItems(model, lineId, filter, only)];
  const sum = (rows: { amount: (typeof people)[number]['amount'] }[]) => rows.reduce<number | (typeof people)[number]['amount']>((n, r) => r.amount.add(n), 0);
  return { costs: {
    peopleTotal: sum(people).toFixed(2), otherTotal: sum(other).toFixed(2),
    people: people.sort((a, b) => a.from.localeCompare(b.from)).map((s) => ({
      month: s.month, from: s.from, to: s.to, team: teams.get(s.teamId)!, role: roles.get(s.roleId)!, workingDays: s.workingDays,
      dailyRate: s.dailyRate.mul(s.fx).toFixed(2), quantity: s.quantity, allocation: s.allocation, fx: s.fx.toString(), amount: s.amount.toFixed(2),
    })),
    other: other.map((c) => ({ month: c.month, name: names.get(c.itemId)!, days: c.days, daysInMonth: c.daysInMonth, amount: c.amount.toFixed(2) })),
  } };
}

/** The links to organisation teams belong to Capacity, so they are shown only to people who can open it. */
export async function catalogueView(db: Db, planId: string, organisation: boolean): Promise<CatalogueView> {
  const [plan, catalogue, rates, exchange] = await Promise.all([getPlan(db, planId), getCatalogue(db, planId), getRates(db, planId), getExchange(db, planId)]);
  const organisationTeams = organisation ? (await getUnits(db)).filter((u) => u.kind === 'team').map(({ id, name }) => ({ id, name })) : [];
  return { plan, ...catalogue, organisationTeams, teams: organisation ? catalogue.teams : catalogue.teams.map((t) => ({ ...t, organisationTeamId: null })), exchange, roles: catalogue.roles.map((r) => ({ ...r, rates: rates.get(r.id) ?? [] })) };
}

export async function historyView(db: Db, planId: string, filter: HistoryFilter, timeZone: string, limit?: number): Promise<HistoryView> {
  const [plan, versions, history] = await Promise.all([getPlan(db, planId), listVersions(db, planId), planHistory(db, planId, filter, timeZone, limit)]);
  return { plan, versions, ...history };
}
