import { Decimal, monthsBetween, periodsIn } from '@falcon/engine';
import { canAccess, hasPermission, type Access, type Attention, type DependencyView, type OverviewFigures, type OverviewFilter, type OverviewView, type PlanFilter, type PlansView, type SetupStep, type StreamView } from '@falcon/shared';
import type { Db, Tx } from '../db.ts';
import { getBudgets, getCostItems, getRates } from '../modules/cost/index.ts';
import { getCatalogue, getDependencies, getLines, getPlan, listMilestones, listPlans } from '../modules/plan/index.ts';
import { getAssignments } from '../modules/resourcing/index.ts';
import { monthRange, readBudget } from './budget.ts';
import { readResourcing, snapshot } from './resourcing.ts';

const seesMoney = (access: Access) => hasPermission(access, 'view-costs');
const seesBudget = (access: Access) => seesMoney(access) && canAccess(access, 'plan.budget');

/** The list of plans, with budgets for people who may see them. Anyone else's budget filter is ignored, or it would reveal the amounts. */
export const plansView = (db: Db, filter: PlanFilter, access: Access): Promise<PlansView> => snapshot(db, async (tx) => {
  const view = await listPlans(tx, filter);
  if (!seesBudget(access)) return view;
  const budgets = await getBudgets(tx, view.plans);
  const within = (budget: Decimal | undefined) => (!filter.budgetFrom && !filter.budgetTo) || (!!budget && (!filter.budgetFrom || budget.gte(filter.budgetFrom)) && (!filter.budgetTo || budget.lte(filter.budgetTo)));
  return { ...view, plans: view.plans.filter((p) => within(budgets.get(p.id))).map((p) => ({ ...p, costs: { budget: budgets.get(p.id)?.toFixed(2) ?? null } })) };
});

type Line = Awaited<ReturnType<typeof getLines>>[number];
type Milestone = StreamView['milestones'][number];
const FINISHED = ['Complete', 'Cancelled'];
const list = (names: string[], most = 3) => (names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', '));
const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Where a plan stands. Every figure comes from the page that owns it, so the overview cannot disagree with the rest. */
export const overviewView = (db: Db, planId: string, filter: OverviewFilter, workspace: { today: string; startMonth: number }, access: Access, everything: boolean): Promise<OverviewView> => snapshot(db, async (tx) => {
  const { today } = workspace;
  const plan = await getPlan(tx, planId);
  const [sees, may] = [(page: Parameters<typeof canAccess>[1]) => canAccess(access, page), (page: Parameters<typeof canAccess>[1]) => canAccess(access, page, 'write')];
  const [work, staff, money, budget] = [sees('plan.project'), sees('plan.resourcing'), seesMoney(access), seesBudget(access)];

  const lines = (await getLines(tx, planId)).filter((l) => l.status !== 'Cancelled');
  const milestones = work || sees('plan.milestones') ? (await listMilestones(tx, planId, {}, today)).milestones.filter((m) => sees('plan.milestones') || m.lineId) : [];
  const whole = money ? await readBudget(tx, planId, {}, workspace) : undefined;

  const figures = async (by: OverviewFigures['by']): Promise<OverviewFigures> => {
    const range = monthRange(plan, filter);
    const wanted = { from: filter.from, to: filter.to, by: by === 'month' ? undefined : by };
    const cells = money && range ? (await readBudget(tx, planId, wanted, workspace)).rows[0]!.cells : [];
    return {
      by, periods: range ? periodsIn(range.from, range.to, by, workspace.startMonth) : [],
      ...(money && { costs: { forecast: cells.map((c) => c.forecast), actual: budget ? cells.map((c) => c.actual) : null } }),
      staffing: staff ? (range ? (await readResourcing(tx, planId, { ...wanted, ...range }, false)).totals : []) : null,
    };
  };
  const by = filter.by ?? 'month';
  const main = await figures(by);
  const [first, last] = [main.periods[0]?.from ?? '', main.periods.at(-1)?.to ?? ''];

  const short = ({ id, name, targetDate, status, overdue }: Milestone): Milestone => ({ id, name, targetDate, status, overdue });
  const shown = milestones.filter((m) => m.targetDate >= first && m.targetDate <= last);
  const listed = new Set(lines.map((l) => l.id));
  const upcoming = milestones.filter((m) => m.targetDate >= today && ['Planned', 'At Risk'].includes(m.status));
  return {
    plan, months: monthsBetween(plan.startDate, plan.endDate), ...main,
    steps: await setup(tx, planId, lines, may, money, !!whole?.whole.budget),
    attention: [
      ...(work ? aboutLines(lines, today, (await getDependencies(tx, planId)).after) : []), ...(sees('plan.milestones') ? aboutMilestones(milestones) : []),
      ...(staff && today <= plan.endDate ? await aboutPeople(tx, planId, today < plan.startDate ? plan.startDate : today) : []), ...(budget ? aboutActuals(whole!) : []),
    ].sort((a, b) => Number(a.tone === 'warn') - Number(b.tone === 'warn')),
    streams: work ? [...Map.groupBy(lines, (l) => l.workstream)].map(([name, all]) => stream(name, all.filter((l) => l.endDate >= first && l.startDate <= last), shown.filter((m) => m.lineId && all.some((l) => l.id === m.lineId)).map(short)))
      .filter((s) => s.lines || s.milestones.length).sort((a, b) => (a.from ?? '').localeCompare(b.from ?? '')) : null,
    planMilestones: shown.filter((m) => !m.lineId || !listed.has(m.lineId)).map(short),
    nextMilestones: sees('plan.milestones') || work ? upcoming.slice(0, 4).map(short) : null, moreMilestones: Math.max(0, upcoming.length - 4),
    outlook: whole ? { costs: budget ? whole.whole : { ...whole.whole, budget: null, actual: null, open: whole.whole.forecast, estimate: whole.whole.forecast, left: null } } : {},
    ...(everything && { also: [await figures(by === 'month' ? 'quarter' : 'month'), await figures(by === 'year' ? 'quarter' : 'year')] }),
  };
});

function stream(name: string, lines: Line[], milestones: Milestone[]): StreamView {
  const having = (status: string) => lines.filter((l) => l.status === status).length;
  return {
    name, milestones, lines: lines.length, delayed: having('Delayed'), atRisk: having('At Risk'), complete: having('Complete'),
    from: lines.length ? lines.map((l) => l.startDate).sort()[0]! : null, to: lines.length ? lines.map((l) => l.endDate).sort().at(-1)! : null,
  };
}

/** What a new plan needs before its figures mean anything, limited to what this person can change. */
async function setup(tx: Tx, planId: string, lines: Line[], may: (page: 'plan.rates' | 'plan.teams' | 'plan.project' | 'plan.resourcing' | 'plan.budget') => boolean, money: boolean, hasBudget: boolean): Promise<SetupStep[]> {
  const [catalogue, rates, items] = [await getCatalogue(tx, planId), await getRates(tx, planId), await getCostItems(tx, planId)];
  const unpriced = money ? catalogue.roles.filter((r) => !rates.get(r.id)?.length).length : 0;
  const idle = lines.filter((l) => !l.teams.length && !items.get(l.id)?.length).length;
  const steps: (SetupStep | false)[] = [
    may('plan.rates') && { key: 'roles', done: catalogue.roles.length > 0 && !unpriced, left: unpriced },
    may('plan.teams') && { key: 'teams', done: catalogue.teams.some((t) => t.roles.length), left: 0 },
    may('plan.project') && { key: 'lines', done: lines.length > 0, left: 0 },
    may('plan.project') && { key: 'work', done: lines.length > 0 && !idle, left: idle },
    may('plan.resourcing') && { key: 'people', done: (await getAssignments(tx, { planIds: [planId] })).length > 0, left: 0 },
    may('plan.budget') && money && { key: 'budget', done: hasBudget, left: 0 },
  ];
  return steps.filter((x) => x !== false);
}

function aboutLines(lines: Line[], today: string, after: Map<string, DependencyView[]>): Attention[] {
  const about = (kind: string, tone: Attention['tone'], found: Line[], title: string, search: Record<string, string> = {}): Attention[] => (found.length ? [{ kind, tone, title, detail: list(found.map((l) => l.name)), page: 'project', search }] : []);
  const having = (status: string) => lines.filter((l) => l.status === status);
  const [delayed, risky] = [having('Delayed'), having('At Risk')];
  // Delayed and at-risk lines are already listed, so these are the ones whose status has fallen behind the calendar.
  const quiet = lines.filter((l) => !FINISHED.includes(l.status) && l.status !== 'Delayed' && l.status !== 'At Risk');
  const over = quiet.filter((l) => l.endDate < today), unstarted = quiet.filter((l) => l.endDate >= today && l.startDate < today && l.status !== 'In Progress');
  const early = lines.filter((l) => after.get(l.id)?.some((d) => d.early));
  return [
    ...about('delayed', 'bad', delayed, `${count(delayed.length, 'line is', 'lines are')} delayed`, { status: 'Delayed' }),
    ...about('ended', 'bad', over, `${count(over.length, 'line has', 'lines have')} ended but ${over.length === 1 ? 'is' : 'are'} not marked complete`),
    ...about('unstarted', 'warn', unstarted, `${count(unstarted.length, 'line', 'lines')} should have started`),
    ...about('at-risk', 'warn', risky, `${count(risky.length, 'line is', 'lines are')} at risk`, { status: 'At Risk' }),
    ...about('early', 'warn', early, `${count(early.length, 'line starts', 'lines start')} before the work ${early.length === 1 ? 'it follows' : 'they follow'} has ended`, { early: 'yes' }),
  ];
}
function aboutMilestones(milestones: Milestone[]): Attention[] {
  const overdue = milestones.filter((m) => m.overdue), risky = milestones.filter((m) => m.status === 'At Risk' && !m.overdue);
  return [
    ...(overdue.length ? [{ kind: 'overdue', tone: 'bad' as const, title: `${count(overdue.length, 'milestone is', 'milestones are')} overdue`, detail: list(overdue.map((m) => m.name)), page: 'milestones' as const, search: { overdue: 'yes' } }] : []),
    ...(risky.length ? [{ kind: 'milestones-at-risk', tone: 'warn' as const, title: `${count(risky.length, 'milestone is', 'milestones are')} at risk`, detail: list(risky.map((m) => m.name)), page: 'milestones' as const, search: { status: 'At Risk' } }] : []),
  ];
}
/** From today on: past gaps can no longer be filled. */
async function aboutPeople(tx: Tx, planId: string, from: string): Promise<Attention[]> {
  const { teams, overloads } = await readResourcing(tx, planId, { from }, false);
  const open = teams.flatMap((t) => t.places.filter((p) => p.openFrom).map((p) => `${p.name} in ${t.name}`));
  const people = [...new Set(overloads.map((o) => o.name))];
  return [
    ...(people.length ? [{ kind: 'overloaded', tone: 'bad' as const, title: `${count(people.length, 'person is', 'people are')} over 100%`, detail: list(people), page: 'resourcing' as const, search: { show: 'over' } }] : []),
    ...(open.length ? [{ kind: 'open-places', tone: 'warn' as const, title: `${count(open.length, 'role still has', 'roles still have')} places to fill`, detail: list(open), page: 'resourcing' as const, search: { show: 'open' } }] : []),
  ];
}
function aboutActuals({ rows, periods }: Awaited<ReturnType<typeof readBudget>>): Attention[] {
  const missing = periods.filter((_, i) => rows[0]!.cells[i]!.missing);
  return missing.length ? [{ kind: 'missing-actuals', tone: 'warn', title: `Actuals are missing for ${count(missing.length, 'month', 'months')}`, detail: list(missing.map((p) => monthName(p.key))), page: 'budget', search: { show: 'missing' } }] : [];
}
