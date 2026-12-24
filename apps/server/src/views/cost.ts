import { Decimal, charges, exchanger, fromPlace, isItem, monthsBetween, periodsIn, withInside, type CostSegment, type DateRange, type ItemCharge, type OnlyGroups } from '@falcon/engine';
import type { Breakdown, CostFilter, CostRow, CostSplit, CostView, Explanation, LineFilter } from '@falcon/shared';
import type { z } from 'zod';
import type { budgetQuestion, costQuestion } from '@falcon/shared';
import type { Db, Tx } from '../db.ts';
import { getActuals, getCostItems, groupsFor, loadCostModel } from '../modules/cost/index.ts';
import { getCatalogue, getCostGroups, getLines, getPlan } from '../modules/plan/index.ts';

type Charge = CostSegment | ItemCharge;
const byId = <T extends { id: string }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
const sum = (rows: { amount: Decimal }[]) => rows.reduce((n, r) => n.add(r.amount), new Decimal(0));

/** The plan, its costs, and the names behind every charge, read together so they agree. */
async function load(tx: Tx, planId: string) {
  const [plan, model, catalogue, groups, all, archived, itemsByLine] = [await getPlan(tx, planId), await loadCostModel(tx, planId), await getCatalogue(tx, planId), await getCostGroups(tx, planId), await getLines(tx, planId), await getLines(tx, planId, { archived: 'yes' }), await getCostItems(tx, planId)];
  return { plan, model, catalogue, groups, all, lines: byId([...all, ...archived]), teams: byId(catalogue.teams), roles: byId(catalogue.roles), items: byId([...itemsByLine.values()].flat()) };
}
type Loaded = Awaited<ReturnType<typeof load>>;

const OTHER = 'other';
/** Which row a charge belongs to. Costs other than people have no team or role, so they share one row there. */
function rowOf({ lines, groups, teams, roles }: Loaded, split: CostSplit): (c: Charge) => { key: string; name: string; detail?: string } {
  const groupNames = byId(groups);
  const other = { key: OTHER, name: 'Other costs' };
  const role = (c: CostSegment) => roles.get(c.roleId)!;
  switch (split) {
    case 'group': return (c) => { const g = groupNames.get(c.costGroupId ?? ''); return g ? { key: g.id, name: g.name, detail: groupNames.get(g.parentId ?? '')?.name ?? '' } : { key: 'none', name: 'Not in a cost group' }; };
    case 'workstream': return (c) => { const { workstream } = lines.get(c.lineId)!; return { key: workstream, name: workstream }; };
    case 'line': return (c) => { const l = lines.get(c.lineId)!; return { key: l.id, name: l.name, detail: l.workstream }; };
    case 'team': return (c) => (isItem(c) ? other : { key: c.teamId, name: teams.get(c.teamId)!.name });
    case 'role': return (c) => (isItem(c) ? other : { key: c.roleId, name: role(c).name, detail: `Grade ${role(c).grade}, ${role(c).type}` });
    case 'grade': return (c) => (isItem(c) ? other : { key: String(role(c).grade), name: `Grade ${role(c).grade}` });
    case 'type': return (c) => (isItem(c) ? other : { key: role(c).typeId, name: role(c).type });
    case 'kind': return (c) => (isItem(c) ? other : { key: 'people', name: 'People' });
  }
}

/** Filters on teams, roles, types and grades leave out other costs, which have none. */
function matcher({ lines, roles, items }: Loaded, f: CostFilter, groups: OnlyGroups | undefined) {
  const aboutPeople = f.team || f.role || f.roleType || f.grade;
  return (c: Charge) => {
    const line = lines.get(c.lineId)!;
    if ((groups && !groups.has(c.costGroupId)) || (f.workstream && !f.workstream.includes(line.workstream)) || (f.line && !f.line.includes(line.id)) || (f.status && !(f.status as string[]).includes(line.status))) return false;
    if (isItem(c)) return !aboutPeople && f.kind !== 'people' && (!f.currency || f.currency.includes(items.get(c.itemId)!.currency));
    const role = roles.get(c.roleId)!;
    return f.kind !== 'other' && (!f.team || f.team.includes(c.teamId)) && (!f.role || f.role.includes(c.roleId)) && (!f.roleType || f.roleType.includes(role.typeId)) && (!f.grade || f.grade.includes(String(role.grade))) && (!f.currency || f.currency.includes(c.rate.currency));
  };
}

/** Rows with their charges, after every filter including the one on a row's own total. */
async function split(tx: Tx, planId: string, data: Loaded, f: CostFilter, range: DateRange) {
  const place = rowOf(data, f.split ?? 'group'), matches = matcher(data, f, await groupsFor(tx, planId, f.group));
  const rows = new Map<string, { name: string; detail: string; total: Decimal; charges: Charge[] }>();
  for (const c of charges(data.model, range)) {
    if (!matches(c)) continue;
    const { key, name, detail = '' } = place(c);
    const row = rows.get(key) ?? { name, detail, total: new Decimal(0), charges: [] };
    row.total = row.total.add(c.amount); row.charges.push(c);
    rows.set(key, row);
  }
  for (const [key, { total }] of rows) if ((f.costFrom !== undefined && total.lt(f.costFrom)) || (f.costTo !== undefined && total.gt(f.costTo))) rows.delete(key);
  return rows;
}
const within = (plan: { startDate: string; endDate: string }, f: DateRange) => ({ from: f.from && f.from > plan.startDate ? f.from : plan.startDate, to: f.to && f.to < plan.endDate ? f.to : plan.endDate });

export const costView = (db: Db, planId: string, f: CostFilter, startMonth: number): Promise<CostView> => db.transaction().execute(async (tx) => {
  const data = await load(tx, planId), { plan, model, catalogue, groups, all } = data;
  const by = f.by ?? 'month', range = within(plan, f), periods = range.from > range.to ? [] : periodsIn(range.from, range.to, by, startMonth);
  const column = new Map(periods.flatMap((p, i) => monthsBetween(p.from, p.to).map((m) => [m, i] as const)));
  const rows: CostRow[] = [], total = periods.map(() => new Decimal(0));
  const found = periods.length ? [...await split(tx, planId, data, f, range)].sort(([, a], [, b]) => b.total.cmp(a.total) || a.name.localeCompare(b.name)) : [];
  for (const [key, row] of found) {
    const cells = periods.map(() => new Decimal(0));
    for (const c of row.charges) { const i = column.get(c.month)!; cells[i] = cells[i]!.add(c.amount); }
    cells.forEach((v, i) => { total[i] = total[i]!.add(v); });
    rows.push({ key, name: row.name, detail: row.detail, total: row.total.toFixed(2), cells: cells.map((v) => v.toFixed(2)) });
  }
  const unique = (values: string[]) => [...new Set(values)].sort();
  return {
    plan, split: f.split ?? 'group', by, periods, ...range,
    costs: { rows, total: total.reduce((n, v) => n.add(v), new Decimal(0)).toFixed(2), cells: total.map((v) => v.toFixed(2)) },
    facets: {
      groups, workstreams: unique(all.map((l) => l.workstream)), lines: all.map(({ id, name }) => ({ id, name })), teams: catalogue.teams.map(({ id, name }) => ({ id, name })), roles: catalogue.roles.map(({ id, name }) => ({ id, name })),
      types: catalogue.roleTypes.filter((t) => catalogue.roles.some((r) => r.typeId === t.id)), grades: unique(catalogue.roles.map((r) => String(r.grade))), currencies: Object.keys(model.fx).sort(),
    },
  };
});

/** The calculations themselves, in the words the page uses. */
function working({ teams, roles, items }: Loaded, list: Charge[]): Explanation {
  const people = list.filter((c): c is CostSegment => !isItem(c)), other = list.filter(isItem);
  return {
    peopleTotal: sum(people).toFixed(2), otherTotal: sum(other).toFixed(2),
    people: people.sort((a, b) => a.from.localeCompare(b.from)).map((s) => ({
      month: s.month, from: s.from, to: s.to, team: teams.get(s.teamId)!.name, role: roles.get(s.roleId)!.name, workingDays: s.workingDays,
      dailyRate: s.dailyRate.mul(s.fx).toFixed(2), quantity: s.quantity, allocation: s.allocation, fx: s.fx.toString(), amount: s.amount.toFixed(2),
    })),
    other: other.map((c) => ({ month: c.month, name: items.get(c.itemId)!.name, days: c.days, daysInMonth: c.daysInMonth, amount: c.amount.toFixed(2) })),
  };
}
function breakdown(data: Loaded, list: Charge[], detail: string | undefined): Breakdown {
  const lines = [...Map.groupBy(list, (c) => c.lineId)].map(([id, mine]) => ({ id, name: data.lines.get(id)!.name, workstream: data.lines.get(id)!.workstream, amount: sum(mine) }));
  return { costs: {
    total: sum(list).toFixed(2), lines: lines.filter((l) => !l.amount.isZero()).sort((a, b) => b.amount.cmp(a.amount)).map(({ amount, ...l }) => ({ ...l, total: amount.toFixed(2) })),
    ...(detail && { working: working(data, list.filter((c) => c.lineId === detail)) }),
  } };
}

/** What makes up one amount on the Cost page. */
export const costBreakdown = (db: Db, planId: string, { row, detail, periodFrom = '', periodTo = '9999-12-31', ...f }: z.output<typeof costQuestion>): Promise<Breakdown> => db.transaction().execute(async (tx) => {
  const data = await load(tx, planId), rows = await split(tx, planId, data, f, within(data.plan, f));
  const list = row === undefined ? [...rows.values()].flatMap((r) => r.charges) : rows.get(row)?.charges ?? [];
  return breakdown(data, list.filter((c) => c.month >= periodFrom.slice(0, 7) && c.month <= periodTo.slice(0, 7)), detail);
});

/** What makes up one amount on the Budget page: the forecast behind it, and the actuals recorded there or inside it. */
export const budgetBreakdown = (db: Db, planId: string, { place, detail, ...f }: z.output<typeof budgetQuestion>): Promise<Breakdown> => db.transaction().execute(async (tx) => {
  const data = await load(tx, planId), range = within(data.plan, f), { groupId, rest } = fromPlace(place);
  const groups: OnlyGroups | undefined = place === 'plan' ? undefined : rest ? new Set([groupId]) : withInside(data.groups, groupId!);
  const result = breakdown(data, [...charges(data.model, range)].filter((c) => !groups || groups.has(c.costGroupId)), detail);
  const worth = exchanger(data.model), months = new Set(monthsBetween(range.from, range.to));
  const here = (p: string) => { const at = fromPlace(p); return p === place || !groups || (!rest && !!at.groupId && groups.has(at.groupId)); };
  result.costs.actuals = (await getActuals(tx, planId)).filter((a) => months.has(a.month) && here(a.place)).map((a) => ({ ...a, inPlan: worth(a.currency).mul(a.amount).toFixed(2) })).sort((a, b) => a.month.localeCompare(b.month));
  return result;
});

/** How the cost of one line is worked out, for its own panel. */
export async function explanation(db: Db, planId: string, lineId: string, f: LineFilter): Promise<{ costs: Explanation }> {
  return db.transaction().execute(async (tx) => {
    const [data, only] = [await load(tx, planId), await groupsFor(tx, planId, f.group)];
    return { costs: working(data, [...charges(data.model, f, lineId)].filter((c) => !only || only.has(c.costGroupId))) };
  });
}
