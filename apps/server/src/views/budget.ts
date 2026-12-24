import { Decimal, WHOLE_PLAN, budgetFigures, calculateCosts, exchanger, fromPlace, monthsBetween, periodsIn, placeOf, withInside, type BudgetFigures } from '@falcon/engine';
import type { BudgetCell, BudgetFilter, BudgetRow, BudgetView } from '@falcon/shared';
import type { Db } from '../db.ts';
import { getActuals, getBudget, loadCostModel } from '../modules/cost/index.ts';
import { getCostGroups, getPlan } from '../modules/plan/index.ts';

const text = (v: Decimal | null) => (v ? v.toFixed(2) : null);

/** Budget, actuals and the live forecast, by cost group and period. */
export const budgetView = (db: Db, planId: string, filter: BudgetFilter, { today, startMonth }: { today: string; startMonth: number }): Promise<BudgetView> =>
  db.transaction().execute(async (tx) => {
    const [plan, model, groups, budget, recorded] = [await getPlan(tx, planId), await loadCostModel(tx, planId), await getCostGroups(tx, planId), await getBudget(tx, planId), await getActuals(tx, planId)];
    const worth = exchanger(model);
    const forecast = new Map([...calculateCosts(model).groups].map(([group, t]) => [placeOf(group, true), t.months]));
    const actuals = recorded.map((a) => ({ ...a, amount: worth(a.currency).mul(a.amount) }));
    const months = monthsBetween(plan.startDate, plan.endDate);
    const by = filter.by ?? 'month';

    // Actuals are whole months, so periods are too, cut to the plan's own dates.
    const shown = months.filter((m) => (!filter.from || m >= filter.from) && (!filter.to || m <= filter.to));
    const lastDay = (m: string) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)), 0)).toISOString().slice(0, 10);
    const [from, to] = shown.length ? [`${shown[0]}-01`, lastDay(shown.at(-1)!)] : ['', ''];
    const periods = shown.length ? periodsIn(from < plan.startDate ? plan.startDate : from, to > plan.endDate ? plan.endDate : to, by, startMonth) : [];
    const monthsOf = periods.map((p) => monthsBetween(p.from, p.to));

    const figures = budgetFigures(groups, forecast, actuals, monthsOf);
    const whole = budgetFigures(groups, forecast, actuals, [months]).get(WHOLE_PLAN)!.total;
    const past = budgetFigures(groups, forecast, actuals, monthsOf.map((list) => list.filter((m) => m < today.slice(0, 7))));
    const entries = new Map(recorded.map((a) => [`${a.place} ${a.month}`, { amount: a.amount, currency: a.currency }]));
    const missing = (f: BudgetFigures) => f.state !== 'above' && !f.open.isZero();
    const cell = (f: BudgetFigures, late: BudgetFigures): BudgetCell => ({ forecast: f.forecast.toFixed(2), actual: text(f.actual), variance: text(f.variance), state: f.state, missing: missing(late) });

    const row = (place: string, name: string, depth: number, kind: BudgetRow['kind']): BudgetRow => {
      const [f, late] = [figures.get(place)!, past.get(place)!];
      return {
        place, name, depth, kind, groupId: fromPlace(place).groupId, total: { ...cell(f.total, late.total), estimate: text(f.total.estimate) },
        cells: f.periods.map((p, i) => { const entry = by === 'month' ? entries.get(`${place} ${monthsOf[i]![0]}`) : undefined; return { ...cell(p, late.periods[i]!), ...(entry && { entry }) }; }),
      };
    };
    // Costs directly in a group get their own row only where the group also has others inside it.
    const parents = new Set(groups.map((g) => g.parentId));
    const direct = (place: string) => (forecast.get(place)?.size ?? 0) > 0 || recorded.some((a) => a.place === place);
    const list = (parent: string | null, depth: number): BudgetRow[] => groups.filter((g) => g.parentId === parent).flatMap((g) => [
      row(g.id, g.name, depth, 'group'), ...list(g.id, depth + 1),
      ...(direct(`${g.id}:rest`) && (parents.has(g.id) || recorded.some((a) => a.place === `${g.id}:rest`)) ? [row(`${g.id}:rest`, 'Not in a subgroup', depth + 1, 'rest')] : []),
    ]);
    const rows = [row(WHOLE_PLAN, 'Whole plan', 0, 'plan'), ...list(null, 1), ...(groups.length && direct('rest') ? [row('rest', 'Not in a cost group', 1, 'rest')] : [])];

    const matches = ({ total: t }: BudgetRow) => {
      const gap = t.estimate === null ? 0 : Number(t.estimate) - Number(t.forecast);
      return !filter.show || (filter.show === 'missing' ? t.missing : filter.show === 'recorded' ? t.actual !== null : filter.show === 'over' ? gap > 0 : gap < 0);
    };
    const inside = filter.group ? withInside(groups, filter.group) : undefined;
    const kept = rows.filter((r) => (!inside || (r.groupId && inside.has(r.groupId))) && matches(r));
    const top = Math.min(...kept.map((r) => r.depth));
    const inPlan = budget && worth(budget.currency).mul(budget.amount);
    return {
      plan, calculatedAt: new Date().toISOString(), currencies: Object.keys(model.fx).sort(), costGroups: groups, months, by, periods, filtered: !!(filter.from || filter.to || filter.group || filter.show),
      whole: { budget: budget && { ...budget, inPlan: inPlan!.toFixed(2) }, forecast: whole.forecast.toFixed(2), actual: text(whole.actual), open: whole.open.toFixed(2), estimate: whole.estimate!.toFixed(2), left: inPlan ? inPlan.sub(whole.estimate!).toFixed(2) : null },
      rows: kept.map((r) => ({ ...r, depth: r.depth - top })),
    };
  });
