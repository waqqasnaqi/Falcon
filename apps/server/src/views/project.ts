import { calculateCosts, explainLine } from '@falcon/engine';
import type { CatalogueView, ExplanationRow, LineFilter, ProjectView } from '@falcon/shared';
import type { Db } from '../db.ts';
import { getRates, loadCostModel, toCosts } from '../modules/cost/index.ts';
import { getCatalogue, getLines, getPlan, getWorkstreams } from '../modules/plan/index.ts';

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
  db.transaction().setIsolationLevel('repeatable read').execute(async (tx) => {
    const plan = await getPlan(tx, planId);
    const [lines, workstreams] = await Promise.all([getLines(tx, planId, filter), getWorkstreams(tx, planId)]);
    const costs = withCosts ? calculateCosts(await loadCostModel(tx, planId, filter), filter) : undefined;
    const from = filter.from && filter.from > plan.startDate ? filter.from : plan.startDate;
    const to = filter.to && filter.to < plan.endDate ? filter.to : plan.endDate;
    return {
      plan, workstreams, months: monthsBetween(from, to),
      lines: lines.map(({ archived: _, teams, ...line }) => ({
        ...line, teams: teams.map(({ id, teamId, teamName, allocation }) => ({ id, teamId, teamName, allocation })),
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

export async function catalogueView(db: Db, planId: string): Promise<CatalogueView> {
  const [plan, catalogue, rates] = await Promise.all([getPlan(db, planId), getCatalogue(db, planId), getRates(db, planId)]);
  return { plan, ...catalogue, roles: catalogue.roles.map((r) => ({ ...r, rates: rates.get(r.id) ?? [] })) };
}
