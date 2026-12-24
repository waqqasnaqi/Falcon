import { calculateCosts, explainLine } from '@falcon/engine';
import type { CatalogueView, ExplanationRow, HistoryFilter, HistoryView, LineFilter, ProjectView } from '@falcon/shared';
import type { Db } from '../db.ts';
import { planHistory } from '../modules/audit/index.ts';
import { getExchange, getRates, loadCostModel, toCosts } from '../modules/cost/index.ts';
import { getUnits } from '../modules/people/index.ts';
import { countArchived, getCatalogue, getLineMilestones, getLines, getPlan, getWorkstreams, listVersions } from '../modules/plan/index.ts';

function monthsBetween(from: string, to: string): string[] {
  const months: string[] = [];
  for (let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7)); ; m === 12 ? (y++, (m = 1)) : m++) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    if (key > to.slice(0, 7)) return months;
    months.push(key);
  }
}

/** One consistent picture of the plan, even while others are saving. */
export const projectView = (db: Db, planId: string, filter: LineFilter, withCosts: boolean): Promise<ProjectView> =>
  db.transaction().execute(async (tx) => {
    const plan = await getPlan(tx, planId);
    const [lines, workstreams, archivedCount, milestones] = await Promise.all([getLines(tx, planId, filter), getWorkstreams(tx, planId), countArchived(tx, planId), getLineMilestones(tx, planId)]);
    const byLine = Map.groupBy(milestones, (m) => m.lineId);
    const costs = withCosts ? calculateCosts(await loadCostModel(tx, planId, filter), filter) : undefined;
    const from = filter.from && filter.from > plan.startDate ? filter.from : plan.startDate;
    const to = filter.to && filter.to < plan.endDate ? filter.to : plan.endDate;
    return {
      plan, workstreams, archivedCount, months: monthsBetween(from, to),
      lines: lines.map((line) => ({
        ...line, milestones: (byLine.get(line.id) ?? []).map(({ lineId: _, ...m }) => m),
        ...(costs && { costs: toCosts(costs.lines.get(line.id)!) }),
      })),
      ...(costs && { costs: toCosts(costs) }),
    };
  });

export async function explanation(db: Db, planId: string, lineId: string, filter: LineFilter): Promise<{ costs: ExplanationRow[] }> {
  const [model, catalogue] = await Promise.all([loadCostModel(db, planId), getCatalogue(db, planId)]);
  const teams = new Map(catalogue.teams.map((t) => [t.id, t.name]));
  const roles = new Map(catalogue.roles.map((r) => [r.id, r.name]));
  return {
    costs: explainLine(model, lineId, filter).sort((a, b) => a.from.localeCompare(b.from)).map((s) => ({
      month: s.month, from: s.from, to: s.to, team: teams.get(s.teamId)!, role: roles.get(s.roleId)!, workingDays: s.workingDays,
      dailyRate: s.dailyRate.mul(s.fx).toFixed(2), quantity: s.quantity, allocation: s.allocation, fx: s.fx.toString(), amount: s.amount.toFixed(2),
    })),
  };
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
