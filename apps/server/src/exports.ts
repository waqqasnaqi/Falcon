import { periodsIn } from '@falcon/engine';
import { CAPABILITY_NAMES, PAGES, PAGE_NAMES, PERMISSIONS, PERMISSION_NAMES, type Capability, type Page } from '@falcon/shared';
import type { AvailabilityFigures, AvailabilityRow, AvailabilityView, KudosKind, KudosListView, ProblemsView, CostView, PlanSettingsView, WorkspaceHistoryView, WorkspaceView, BudgetView, CapacityRow, CapacitySettings, CapacityView, CatalogueView, DemandView, HistoryView, LeavePage, OrganisationView, PisView, MilestonesView, OverviewFigures, OverviewView, PeopleView, PeriodView, PlanSummary, PlansView, ProjectView, ResourcingView, StaffingFigures, UsersView, WorkloadView } from '@falcon/shared';
import type { Cell, Column, Sheet, Table, Value } from './excel.ts';

/** Page data has already had hidden fields removed, so a sheet must cope with costs and contacts being absent. */
export interface ExportContext { filters: Record<string, string | string[] | undefined>; timeZone: string; startMonth: number; now: Date; username: string }

const FILTER: Record<string, string> = { q: 'Search', by: 'Shown by', group: 'Cost group', none: 'Not in a cost group', from: 'From', to: 'To', roleType: 'Role type', leaveType: 'Leave type', on: 'Around', min: 'At least (days)', max: 'At most (days)', pi: 'PI', plan: 'Including plan', only: 'Only plans', when: 'Dates', show: 'Showing', hidden: 'Archived', dates: 'Dates', split: 'Split by', costFrom: 'Cost from', costTo: 'Cost to', rateFrom: 'Rate from', rateTo: 'Rate to', capability: 'Capability' };
const CHOICE: Record<string, string> = { none: 'None', yes: 'Yes', no: 'No', 'this-year': 'This financial year', sprint: 'Current sprint', pi: 'Current PI' };
const sentence = (s: string) => { const words = s.replaceAll('_', ' ').replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`); return words.charAt(0).toUpperCase() + words.slice(1); };
const text = (...headers: string[]): Column[] => headers.map((header) => ({ header }));
const local = (iso: string | Date, timeZone: string) => new Date(iso).toLocaleString('sv-SE', { timeZone }).replace(' ', 'T').slice(0, 16);
const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const periodName = (p: PeriodView) => (p.label.startsWith('week ') ? `Week of ${day(p.from)}` : /^\d{4}-\d\d-\d\d$/.test(p.label) ? day(p.label) : p.group && !/^\d{4}$/.test(p.group) && !p.label.startsWith('Q') ? `${p.label}, ${p.group}` : /^\d{4}-\d\d$/.test(p.label) ? monthName(p.label) : p.label.startsWith('Q') ? `${p.label} ${p.group}` : p.label) + (p.partial ? ' (part)' : '');
const tally = (title: string, header: string, values: (string | null | undefined)[]): Table => ({
  title, columns: [{ header }, { header: 'Count', kind: 'whole', total: true }],
  rows: [...Map.groupBy(values, (v) => v || 'Not set')].map(([k, v]) => [k, v.length] as const).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, n]),
});
const facts = (title: string, rows: Cell[][]): Table => ({ title, columns: [{ header: 'Item' }, { header: 'Value', right: true }], rows });
const planFacts = (p: PlanSummary) => facts('Plan', [['Name', p.name], ['Status', p.status], ['Committed', p.committed ? 'Yes' : 'No'], ['Starts', { value: p.startDate, kind: 'date' }], ['Ends', { value: p.endDate, kind: 'date' }], ['Currency', p.currency], ...([['Manager', p.manager], ['Sponsor', p.sponsor], ['Department', p.department]].filter(([, v]) => v))]);

/** Filters hold ids; people need the names, which the page data already contains. */
function filterNotes(data: unknown, filters: ExportContext['filters']): string {
  const names = new Map<string, string>();
  const look = (v: unknown): void => { if (Array.isArray(v)) v.forEach(look); else if (v && typeof v === 'object') { const o = v as Record<string, unknown>; if (typeof o.id === 'string' && typeof o.name === 'string') names.set(o.id, o.name); Object.values(o).forEach(look); } };
  look(data);
  const used = Object.entries(filters).filter(([, v]) => v).map(([k, v]) => `${FILTER[k] ?? sentence(k)}: ${[v!].flat().map((x) => (/^\d{4}-\d\d-\d\d$/.test(x) ? day(x) : names.get(x) ?? CHOICE[x] ?? (k === 'dates' ? sentence(x.replace('-', ' ')) : x))).join(', ')}`);
  return used.length ? `Filters: ${used.join('; ')}` : 'No filters, so everything is included';
}
const summary = (title: string, data: unknown, c: ExportContext, tables: (Table | false | undefined)[]): Sheet => ({
  name: 'Summary', title, notes: [`Exported ${local(c.now, c.timeZone).replace('T', ' ')} (${c.timeZone}) by ${c.username}`, filterNotes(data, c.filters)], tables: tables.filter((t) => !!t),
});

export function plansSheets(plans: PlansView['plans'], c: ExportContext): Sheet[] {
  const budgets = plans.some((p) => p.costs);
  return [
    summary('Plans', plans, c, [tally('By status', 'Status', plans.map((p) => p.status)), tally('Committed', 'Committed', plans.map((p) => (p.committed ? 'Yes' : 'No'))), tally('By department', 'Department', plans.map((p) => p.department))]),
    { name: 'Plans', tables: [{ columns: [...text('Plan', 'Status', 'Committed'), { header: 'Starts', kind: 'date' }, { header: 'Ends', kind: 'date' }, { header: 'Lines', kind: 'whole', total: true }, ...text('Currency'), ...(budgets ? [{ header: 'Budget (plan currency)', kind: 'money' as const }] : []), ...text('Manager', 'Sponsor', 'Department', 'Notes')],
      rows: plans.map((p) => [p.name, p.status, p.committed ? 'Yes' : 'No', p.startDate, p.endDate, p.lineCount, p.currency, ...(budgets ? [p.costs?.budget ? Number(p.costs.budget) : null] : []), p.manager, p.sponsor, p.department, p.notes]) }] },
  ];
}

const GROUPED = { month: 'month', quarter: 'quarter', year: 'financial year' };
export function overviewSheets(v: OverviewView, c: ExportContext): Sheet[] {
  const { plan } = v, w = v.outlook.costs, all: OverviewFigures[] = [v, ...(v.also ?? [])].sort((a, b) => Object.keys(GROUPED).indexOf(a.by) - Object.keys(GROUPED).indexOf(b.by));
  const money = (header: string, total = true): Column => ({ header: `${header} (${plan.currency})`, kind: 'money', total });
  const header = (f: OverviewFigures) => (f.by === 'year' ? 'Financial year' : sentence(f.by));
  return [
    summary(`${plan.name}: overview`, v, c, [
      planFacts(plan),
      !!w && facts(`Expected cost of the whole plan (${plan.currency})`, [
        ...(w.budget ? [['Budget', { value: Number(w.budget.inPlan), kind: 'money' as const }]] : []), ...(v.costs?.actual ? [['Actuals recorded', { value: Number(w.actual ?? 0), kind: 'money' as const }]] : []), ['Expected total', { value: Number(w.estimate), kind: 'money' }],
        ...(w.left !== null ? [[Number(w.left) < 0 ? 'Over budget by' : 'Left in the budget', { value: Math.abs(Number(w.left)), kind: 'money' as const, tone: Number(w.left) < 0 ? 'bad' as const : 'good' as const }]] : [])]),
      v.attention.length > 0 && { title: 'Needs attention', columns: [{ header: 'What', width: 44 }, { header: 'Which', width: 60 }], rows: v.attention.map((a) => [{ value: a.title, tone: a.tone }, a.detail]) },
    ]),
    ...(v.streams ? [{ name: 'Workstreams', tables: [{ title: 'Workstreams', columns: [{ header: 'Workstream', width: 34 }, { header: 'Starts', kind: 'date' as const }, { header: 'Ends', kind: 'date' as const }, ...['Lines', 'Complete', 'Delayed', 'At risk'].map((h) => ({ header: h, kind: 'whole' as const, total: true })), { header: 'Milestones', width: 44 }],
      rows: v.streams.map((s) => [s.name, s.from, s.to, s.lines, s.complete, s.delayed, s.atRisk, s.milestones.map((m) => `${m.name}, ${day(m.targetDate)}`).join('\n')]) },
      ...(v.planMilestones.length ? [{ title: 'Milestones that belong to no line', columns: [{ header: 'Milestone', width: 34 }, { header: 'Date', kind: 'date' as const }, { header: 'Status' }], rows: v.planMilestones.map((m) => [m.name, m.targetDate, m.overdue ? { value: 'Overdue', tone: 'bad' as const } : m.status]) }] : [])] }] : []),
    ...(v.costs ? [{ name: 'Cost', tables: all.map((f): Table => ({ title: `By ${GROUPED[f.by]}`, columns: [{ header: header(f), width: 24 }, money('Forecast'), ...(f.costs!.actual ? [money('Actual')] : [])],
      rows: f.periods.map((p, i) => [periodName(p), Number(f.costs!.forecast[i]), ...(f.costs!.actual ? [f.costs!.actual[i] === null ? null : Number(f.costs!.actual[i])] : [])]) })) }] : []),
    // Averages cannot be added up, so these have no totals.
    ...(v.staffing ? [{ name: 'People', tables: all.map((f): Table => ({ title: `By ${GROUPED[f.by]}, full-time equivalents on average`, columns: [{ header: header(f), width: 24 }, ...['Needed', 'Assigned', 'Open'].map((h) => ({ header: h, kind: 'number' as const }))],
      rows: f.periods.map((p, i) => { const s = f.staffing![i]!; return [periodName(p), s.needed, s.filled, s.open > 0.005 ? { value: s.open, kind: 'number' as const, tone: 'bad' as const } : s.open]; }) })) }] : []),
  ];
}

const lineTone = (s: string) => (s === 'Delayed' || s === 'Missed' ? { tone: 'bad' as const } : s === 'At Risk' ? { tone: 'warn' as const } : s === 'Complete' || s === 'Achieved' ? { tone: 'good' as const } : {});
export function projectSheets(v: ProjectView, c: ExportContext): Sheet[] {
  const costs = v.costs;
  const amount = (months: Record<string, string> | undefined, keys: string[]) => Number(keys.reduce((n, k) => n + Number(months?.[k] ?? 0), 0).toFixed(2));
  const first = v.months[0], last = v.months.at(-1);
  const end = last && new Date(Date.UTC(Number(last.slice(0, 4)), Number(last.slice(5)), 0)).toISOString().slice(0, 10);
  const by = (g: 'quarter' | 'year', title: string, header: string): Table | false => !!costs && !!first && {
    title, columns: [{ header }, { header: `Cost (${v.plan.currency})`, kind: 'money', total: true }],
    rows: periodsIn(`${first}-01`, end!, g, c.startMonth).map((p) => [periodName({ ...p, partial: false }), amount(costs.months, v.months.filter((m) => `${m}-01` >= p.from && `${m}-01` <= p.to))]),
  };
  const streams = [...Map.groupBy(v.lines, (l) => l.workstream)];
  const groupName = new Map(v.costGroups.map((g) => [g.id, g.name]));
  const items = v.lines.flatMap((l) => (l.costItems ?? []).map((i) => ({ ...i, line: l })));
  return [
    summary(`${v.plan.name}: project plan`, v, c, [
      planFacts(v.plan),
      { title: 'By workstream', columns: [{ header: 'Workstream' }, { header: 'Lines', kind: 'whole', total: true }, { header: 'Late or at risk', kind: 'whole', total: true }, ...(costs ? [{ header: `Cost (${v.plan.currency})`, kind: 'money' as const, total: true }] : [])],
        rows: streams.map(([name, lines]) => [name, lines.length, lines.filter((l) => l.status === 'Delayed' || l.status === 'At Risk').length, ...(costs ? [Number(lines.reduce((n, l) => n + Number(l.costs?.total ?? 0), 0).toFixed(2))] : [])]) },
      tally('By status', 'Status', v.lines.map((l) => l.status)),
      by('year', 'Cost by financial year', 'Financial year'), by('quarter', 'Cost by quarter', 'Quarter'),
      !!costs && { title: 'Cost by month', columns: [{ header: 'Month' }, { header: `Cost (${v.plan.currency})`, kind: 'money', total: true }], rows: v.months.map((m) => [monthName(m), amount(costs.months, [m])]) },
    ]),
    { name: 'Project plan', tables: [{
      columns: [{ header: 'Line', width: 34 }, ...text('Workstream', 'Status'), { header: 'Starts', kind: 'date' }, { header: 'Ends', kind: 'date' }, { header: 'Teams', width: 34 }, { header: 'Milestones', width: 34 }, { header: 'Starts after', width: 34 }, ...text('Cost group', 'Archived'), { header: 'Description', width: 40 },
        ...(costs ? [{ header: `Total (${v.plan.currency})`, kind: 'money' as const, total: true }, ...v.months.map((m) => ({ header: monthName(m), kind: 'money' as const, total: true }))] : [])],
      rows: v.lines.map((l) => [l.name, l.workstream, { value: l.status, ...lineTone(l.status) }, l.startDate, l.endDate, l.teams.map((t) => `${t.teamName} ${Number(t.allocation)}%${t.costExcluded ? ' (cost excluded)' : ''}`).join('\n'), l.milestones.map((m) => `${m.name}, ${day(m.targetDate)}`).join('\n'), l.after.map((d) => `${d.name}${d.gapDays > 0 ? `, ${d.gapDays} days later` : d.gapDays < 0 ? `, overlapping ${-d.gapDays} days` : ''}${d.early ? ' (starts too early)' : ''}`).join('\n'), groupName.get(l.costGroupId ?? ''), l.archived ? 'Yes' : 'No', l.description,
        ...(costs ? [Number(l.costs?.total ?? 0), ...v.months.map((m) => Number(l.costs?.months[m] ?? 0))] : [])]) }] },
    ...(items.length ? [{ name: 'Other costs', tables: [{
      columns: [{ header: 'Cost', width: 34 }, ...text('Line'), { header: 'Amount', kind: 'money' as const }, ...text('Currency'), { header: 'Quantity', kind: 'number' as const }, ...text('Charged'), { header: 'Yearly increase', kind: 'percent' as const }, ...text('Cost group'), { header: `Total (${v.plan.currency})`, kind: 'money' as const, total: true }],
      rows: items.map((i) => [i.name, i.line.name, Number(i.amount), i.currency, Number(i.quantity), { month: 'Monthly', year: 'Yearly', once: 'Once' }[i.unit], Number(i.yearlyIncrease) / 100, groupName.get(i.costGroupId ?? i.line.costGroupId ?? ''), Number(i.total)]) }] }] : []),
  ];
}

const COVERED = { none: 'No actuals yet', partly: 'Partly covered', complete: 'Complete', above: 'Recorded for a larger group' };
export function budgetSheets(v: BudgetView, c: ExportContext): Sheet[] {
  const { whole: w, plan } = v, money = (header: string, total = false): Column => ({ header: `${header} (${plan.currency})`, kind: 'money', ...(total && { total }) });
  const num = (x: string | null) => (x === null ? null : Number(x));
  const signed = (x: string | null): Cell => (x === null ? null : { value: Number(x), kind: 'money', ...(Number(x) > 0 && { tone: 'bad' as const }) });
  const indent = (r: BudgetView['rows'][number]) => `${'    '.repeat(r.depth)}${r.name}`;
  // Parents include their children, so only the rows that hold costs themselves may be added up.
  const recorded = v.rows.flatMap((r) => r.cells.flatMap((cell, i) => (cell.entry ? [[r.name, periodName(v.periods[i]!), Number(cell.entry.amount), cell.entry.currency, num(cell.actual)] as Cell[]] : [])));
  const first = summary(`${plan.name}: budget`, v, c, [
    facts(`Whole plan (${plan.currency})`, [
      ['Budget', w.budget ? { value: Number(w.budget.inPlan), kind: 'money' } : 'Not set'], ...(w.budget && w.budget.currency !== plan.currency ? [['Budget as entered', `${w.budget.currency} ${w.budget.amount}`]] : []),
      ['Actuals recorded', { value: Number(w.actual ?? 0), kind: 'money' }], ['Forecast still to come', { value: Number(w.open), kind: 'money' }], ['Expected total', { value: Number(w.estimate), kind: 'money' }],
      ...(w.left !== null ? [[Number(w.left) < 0 ? 'Over budget by' : 'Left in the budget', { value: Math.abs(Number(w.left)), kind: 'money' as const, tone: Number(w.left) < 0 ? 'bad' as const : 'good' as const }]] : []),
    ]),
    { title: 'By cost group, for the period shown', columns: [{ header: 'Cost group', width: 38 }, money('Forecast'), money('Actual'), money('Expected'), money('Over or under'), { header: 'Actuals', width: 28 }],
      rows: v.rows.map((r) => [indent(r), Number(r.total.forecast), num(r.total.actual), num(r.total.estimate), signed(r.total.estimate === null ? null : (Number(r.total.estimate) - Number(r.total.forecast)).toFixed(2)), COVERED[r.total.state]]) },
  ]);
  first.notes!.push(`Compared with the live forecast as it was on ${local(v.calculatedAt, c.timeZone).replace('T', ' ')}. Past differences change when rates, dates or teams change.`, 'A group includes the groups inside it, so rows are not meant to be added together.');
  const grid = (name: string, pick: (cell: BudgetView['rows'][number]['cells'][number]) => Cell, total: (r: BudgetView['rows'][number]) => Cell): Sheet => ({ name, tables: [{
    columns: [{ header: 'Cost group', width: 38 }, money('Total'), ...v.periods.map((p) => ({ header: periodName(p), kind: 'money' as const }))], rows: v.rows.map((r) => [indent(r), total(r), ...r.cells.map(pick)]) }] });
  return [first,
    grid('Forecast', (x) => Number(x.forecast), (r) => Number(r.total.forecast)), grid('Actuals', (x) => num(x.actual), (r) => num(r.total.actual)), grid('Variance', (x) => signed(x.variance), (r) => signed(r.total.variance)),
    ...(recorded.length ? [{ name: 'As recorded', tables: [{ columns: [{ header: 'Recorded for', width: 38 }, ...text('Month'), { header: 'Amount', kind: 'money' as const }, ...text('Currency'), money('Amount', true)], rows: recorded }] }] : []),
  ];
}

export function milestoneSheets(v: MilestonesView, c: ExportContext): Sheet[] {
  return [
    summary(`${v.plan.name}: milestones`, v, c, [facts('At a glance', [['Milestones', v.milestones.length], ['Overdue', { value: v.milestones.filter((m) => m.overdue).length, ...(v.milestones.some((m) => m.overdue) && { tone: 'bad' as const }) }]]), tally('By status', 'Status', v.milestones.map((m) => m.status)), tally('By owner', 'Owner', v.milestones.map((m) => m.ownerName))]),
    { name: 'Milestones', tables: [{ columns: [{ header: 'Milestone', width: 34 }, { header: 'Date', kind: 'date' }, ...text('Status', 'Overdue', 'Owner', 'Line', 'Workstream'), { header: 'Notes', width: 44 }],
      rows: v.milestones.map((m) => [m.name, m.targetDate, { value: m.status, ...lineTone(m.status) }, m.overdue ? { value: 'Yes', tone: 'bad' } : 'No', m.ownerName, m.lineName, m.workstream, m.notes]) }] },
  ];
}

export function teamSheets(all: CatalogueView, c: ExportContext): Sheet[] {
  const v = { ...all, teams: all.teams.filter((t) => all.shown.teams.includes(t.id)), roles: all.roles.filter((r) => all.shown.roles.includes(r.id)) };
  const roles = new Map(all.roles.map((r) => [r.id, r]));
  const rates = v.roles.some((r) => r.rates);
  const organisation = new Map(v.organisationTeams.map((t) => [t.id, t.name])), linked = organisation.size > 0;
  return [
    summary(`${v.plan.name}: teams and rates`, v, c, [
      { title: 'Team size', columns: [{ header: 'Team' }, { header: 'Roles', kind: 'whole', total: true }, { header: 'Places', kind: 'number', total: true }], rows: v.teams.map((t) => [t.name, t.roles.length, t.roles.reduce((n, r) => n + Number(r.quantity), 0)]) },
      tally('Roles by type', 'Type', v.roles.map((r) => r.type)), tally('Roles by capability', 'Capability', v.roles.map((r) => r.capability)),
      !!v.exchange.length && { title: `Exchange rates to ${v.plan.currency}`, columns: [{ header: 'Currency' }, { header: 'Rate', kind: 'exact' }], rows: v.exchange.map((e) => [e.currency, e.value]) }]),
    { name: 'Teams', tables: [{ columns: [...text('Team', ...(linked ? ['Organisation team'] : []), 'Role'), { header: 'Grade', kind: 'whole' }, ...text('Type'), { header: 'Places', kind: 'number', total: true }], rows: v.teams.flatMap((t) => t.roles.map((r) => [t.name, ...(linked ? [organisation.get(t.organisationTeamId ?? '')] : []), r.roleName, roles.get(r.roleId)?.grade, roles.get(r.roleId)?.type, Number(r.quantity)])) }] },
    { name: 'Roles', tables: [{ columns: [...text('Role'), { header: 'Grade', kind: 'whole' }, ...text('Type', 'Capability')], rows: v.roles.map((r) => [r.name, r.grade, r.type, r.capability]) }] },
    ...(rates ? [{ name: 'Rates', tables: [{ columns: [...text('Role'), { header: 'Grade', kind: 'whole' as const }, ...text('Type'), { header: 'From', kind: 'date' as const }, { header: 'Rate', kind: 'money' as const }, ...text('Currency', 'Per')], rows: v.roles.flatMap((r) => (r.rates ?? []).map((x) => [r.name, r.grade, r.type, x.startDate, Number(x.amount), x.currency, x.unit])) }] }] : []),
  ];
}

const shown = (v: unknown): string => (v === null || v === undefined || v === '' ? 'empty' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? day(v) : typeof v === 'object' ? JSON.stringify(v) : String(v));
const details = (changes: Record<string, unknown> | undefined) => Object.entries(changes ?? {}).map(([k, v]) => (v && typeof v === 'object' && 'from' in v && 'to' in v ? `${sentence(k)}: ${shown(v.from)} changed to ${shown(v.to)}` : `${sentence(k)}: ${shown(v)}`)).join('\n');
export function historySheets(v: HistoryView, c: ExportContext): Sheet[] {
  return [
    summary(`${v.plan.name}: history`, v, c, [tally('By person', 'Changed by', v.entries.map((e) => e.username)), tally('By kind', 'What', v.entries.map((e) => sentence(e.record)))]),
    { name: 'Changes', tables: [{ columns: [{ header: 'When', kind: 'datetime' }, ...text('Who', 'What', 'Name', 'Action'), { header: 'Details', width: 60 }], rows: v.entries.map((e) => [local(e.at, c.timeZone), e.username, sentence(e.record), e.label, sentence(e.action), details(e.changes ?? e.costs)]) }] },
    { name: 'Versions', tables: [{ columns: [...text('Version'), { header: 'Saved', kind: 'datetime' }, ...text('Saved by'), { header: 'Lines', kind: 'whole' }], rows: v.versions.map((x) => [x.name, local(x.createdAt, c.timeZone), x.createdBy, x.lineCount]) }] },
  ];
}

export function peopleSheets(v: PeopleView, c: ExportContext): Sheet[] {
  const contacts = v.people.some((p) => p.contact);
  return [
    summary('People', v, c, [facts('At a glance', [['People listed', v.people.length], ['Active', v.people.filter((p) => p.active).length], ['With a login', v.people.filter((p) => p.hasLogin).length]]), tally('By type', 'Type', v.people.map((p) => p.type)), tally('By capability', 'Capability', v.people.map((p) => p.capability)), tally('By employer', 'Employer', v.people.map((p) => p.employer)), tally('By location', 'Location', v.people.map((p) => p.location)), v.countries.length > 0 && tally('By country', 'Country', v.people.map((p) => p.country))]),
    { name: 'People', tables: [{ columns: [...text('Name', 'Type', 'Capability', 'Active'), { header: 'Starts', kind: 'date' }, { header: 'Leaves', kind: 'date' }, { header: 'Employee ID', kind: 'exact' }, ...text('Employer', 'Location', ...(v.countries.length ? ['Country'] : []), 'Team', 'Login'), ...(contacts ? [{ header: 'Email' }, { header: 'Phone', kind: 'exact' as const }] : [])],
      rows: v.people.map((p) => [p.name, p.type, p.capability, p.active ? 'Yes' : 'No', p.startDate, p.endDate, p.employeeId, p.employer, p.location, ...(v.countries.length ? [p.country] : []), p.teams, p.hasLogin ? 'Yes' : 'No', ...(contacts ? [p.contact?.email, p.contact?.phone] : [])]) }] },
  ];
}

const LEVEL = { none: 'No access', read: 'View', write: 'View and change' };
const KUDOS: Record<KudosKind, string> = { thanks: 'Thanks', kudos: 'Kudos', 'shout-out': 'Shout-out' };
export const kudosSheets = (v: KudosListView, c: ExportContext): Sheet[] => [
  summary('Kudos', v, c, [facts('At a glance', [['Thank-yous that match', v.total], ['People thanked', new Set(v.kudos.map((k) => k.toId)).size], ['People giving thanks', new Set(v.kudos.map((k) => k.fromId)).size]]),
    tally('By area', 'Area', v.kudos.map((k) => k.area || 'In no area')), tally('By kind', 'Kind', v.kudos.map((k) => KUDOS[k.kind])), tally('By person thanked', 'Thanked', v.kudos.map((k) => k.to))]),
  { name: 'Kudos', tables: [{ columns: [{ header: 'When', kind: 'datetime' }, ...text('Thanked', 'Area', 'From', 'Kind'), { header: 'Note', width: 70 }], rows: v.kudos.map((k) => [local(k.at, c.timeZone), k.to, k.area, k.from, KUDOS[k.kind], k.note]) }] },
];
const ISLAND = { none: 'No access', read: 'See', write: 'See and thank' };
export function userSheets(v: UsersView, c: ExportContext): Sheet[] {
  const groups = new Map(v.groups.map((g) => [g.id, g.name])), roles = new Map(v.roles.map((r) => [r.id, r.name]));
  const pages = Object.keys(PAGES) as Page[];
  return [
    summary('Users', v, c, [facts('At a glance', [['Users listed', v.users.length], ['Active', v.users.filter((u) => u.active).length], ['SuperAdmins', v.users.filter((u) => u.superAdmin).length]]),
      { title: 'Groups', columns: [{ header: 'Group' }, { header: 'Users', kind: 'whole' }, { header: 'Roles' }], rows: v.groups.map((g) => [g.name, g.members, g.roleIds.map((r) => roles.get(r)).join(', ')]) }]),
    { name: 'Users', tables: [{ columns: [...text('Username', 'Active', 'SuperAdmin', 'Groups', 'Person'), { header: 'Last sign-in', kind: 'datetime' }], rows: v.users.map((u) => [u.username, u.active ? 'Yes' : 'No', u.superAdmin ? 'Yes' : 'No', u.groupIds.map((g) => groups.get(g)).join(', '), u.personName, u.lastSignIn && local(u.lastSignIn, c.timeZone)]) }] },
    { name: 'Roles', tables: [
      { title: 'What each role can open', columns: [{ header: 'Page', width: 30 }, ...text('Area'), ...v.roles.map((r) => ({ header: r.name, width: 18 }))], rows: pages.map((p) => [PAGE_NAMES[p], CAPABILITY_NAMES[PAGES[p] as Capability], ...v.roles.map((r) => LEVEL[r.pages[p] ?? r.capabilities[PAGES[p]] ?? 'none'])]) },
      { title: 'What each role may also do', columns: [{ header: 'Permission', width: 44 }, ...v.roles.map((r) => ({ header: r.name, width: 18 }))], rows: PERMISSIONS.map((p) => [PERMISSION_NAMES[p], ...v.roles.map((r) => (r.permissions.includes(p) ? 'Yes' : 'No'))]) },
      { title: 'Whose islands each role can see in the Kudos garden', columns: [{ header: 'Area', width: 30 }, ...v.roles.map((r) => ({ header: r.name, width: 18 }))],
        rows: [{ id: 'all', name: 'Every area' }, { id: 'own', name: 'Their own area' }, ...v.areas].map((a) => [a.name, ...v.roles.map((r) => (r.areas[a.id] ? ISLAND[r.areas[a.id]!] : a.id === 'all' ? ISLAND.none : 'Same as the rest'))]) }] },
    ...(v.areas.length ? [{ name: 'Kudos areas', tables: [{ columns: [{ header: 'Username' }, { header: 'Person' }, ...v.areas.map((a) => ({ header: a.name, width: 18 }))], rows: v.users.map((u) => [u.username, u.personName, ...v.areas.map((a) => { const l = u.areas[a.id]!; return ISLAND[l.set ?? l.roles]; })]) }] }] : []),
  ];
}
export function workspaceHistorySheets(v: WorkspaceHistoryView, c: ExportContext): Sheet[] {
  return [
    summary('History', v, c, [facts('At a glance', [['Changes that match', v.total], ['Changes in this file', v.entries.length]]), tally('By person', 'Changed by', v.entries.map((e) => e.username)), tally('By kind', 'What', v.entries.map((e) => sentence(e.record))), tally('By plan', 'Plan', v.entries.map((e) => e.plan ?? 'Outside plans'))]),
    { name: 'Changes', tables: [{ columns: [{ header: 'When', kind: 'datetime' }, ...text('Who', 'Plan', 'What', 'Name', 'Action'), { header: 'Details', width: 60 }], rows: v.entries.map((e) => [local(e.at, c.timeZone), e.username, e.plan, sentence(e.record), e.label, sentence(e.action), details(e.changes ?? e.costs)]) }] },
  ];
}
const PROBLEM: Record<string, string> = { request: 'On the server', browser: 'In a browser', copy: 'Safety copies', disk: 'Disk space', stop: 'Stopping' };
export function problemSheets(v: ProblemsView, c: ExportContext): Sheet[] {
  return [
    summary('Problems', v, c, [facts('At a glance', [['Not fixed', v.open], ['In this file', v.problems.length]]), tally('By place', 'Where', v.problems.map((p) => PROBLEM[p.kind]))]),
    { name: 'Problems', tables: [{ columns: [{ header: 'Number', kind: 'whole' }, { header: 'What happened', width: 50 }, ...text('Where'), { header: 'Times', kind: 'whole', total: true }, { header: 'First', kind: 'datetime' }, { header: 'Last', kind: 'datetime' }, { header: 'Fixed', kind: 'datetime' }, { header: 'Technical detail', width: 80 }],
      rows: v.problems.map((p) => [p.id, p.title, PROBLEM[p.kind], p.times, local(p.firstAt, c.timeZone), local(p.lastAt, c.timeZone), p.fixedAt && local(p.fixedAt, c.timeZone), p.detail]) }] },
  ];
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const workspaceSheets = (v: WorkspaceView, c: ExportContext): Sheet[] => [
  summary('Workspace settings', v, c, [facts('Settings', [['Time zone', v.timeZone], ['Financial year starts in', MONTHS[v.startMonth - 1]!]]),
    { title: 'Worker types', columns: [{ header: 'Type' }, { header: 'People', kind: 'whole', total: true }, { header: 'Plans with such a role', kind: 'whole' }], rows: v.types.map((t) => [t.name, t.people, t.plans]) }]),
];
export const planSettingSheets = (v: PlanSettingsView, c: ExportContext): Sheet[] => [
  summary(`${v.plan.name}: plan settings`, v, c, [planFacts(v.plan), facts('Working time', [['Hours in a working day', { value: Number(v.hoursPerDay), kind: 'number' }], ['Calendar', v.calendar === 'own' ? 'Only for this plan' : v.calendars.find((x) => x.id === v.calendar)?.name], ['Weekend', v.weekend.map((d) => WEEKDAYS[d - 1]).join(', ')]])]),
  { name: 'Holidays', tables: [{ columns: [{ header: 'Date', kind: 'date' }, { header: 'Holiday', width: 40 }, ...text('Within the plan')], rows: v.holidays.map((h) => [h.date, h.name, h.date >= v.plan.startDate && h.date <= v.plan.endDate ? 'Yes' : 'No']) }] },
];
const SPLIT: Record<CostView['split'], string> = { group: 'Cost group', workstream: 'Workstream', line: 'Line', team: 'Delivery team', role: 'Role', grade: 'Grade', type: 'Role type', kind: 'People and other costs' };
export function costSheets(v: CostView, c: ExportContext): Sheet[] {
  const { rows, total } = v.costs, detail = rows.some((r) => r.detail), money = (header: string): Column => ({ header, kind: 'money', total: true });
  return [
    summary(`${v.plan.name}: cost`, v, c, [facts('At a glance', [['From', { value: v.from, kind: 'date' }], ['To', { value: v.to, kind: 'date' }], [`Cost (${v.plan.currency})`, { value: Number(total), kind: 'money' }]]),
      { title: `By ${SPLIT[v.split].toLowerCase()}`, columns: [{ header: SPLIT[v.split], width: 38 }, money(`Cost (${v.plan.currency})`), { header: 'Share', kind: 'percent' }], rows: rows.map((r) => [r.name, Number(r.total), Number(total) ? Number((Number(r.total) / Number(total)).toFixed(4)) : null]) },
      { title: `By ${GROUPED[v.by]}`, columns: [{ header: 'Period' }, money(`Cost (${v.plan.currency})`)], rows: v.periods.map((p, i) => [periodName(p), Number(v.costs.cells[i])]) }]),
    { name: 'Cost', tables: [{ columns: [{ header: SPLIT[v.split], width: 38 }, ...(detail ? text('Detail') : []), money(`Total (${v.plan.currency})`), ...v.periods.map((p) => money(periodName(p)))], rows: rows.map((r) => [r.name, ...(detail ? [r.detail] : []), Number(r.total), ...r.cells.map(Number)]) }] },
  ];
}

const share = (f: StaffingFigures): Value => (f.needed ? Number(Math.max(0, 1 - f.open / f.needed).toFixed(4)) : null);
export function resourcingSheets(v: ResourcingView, c: ExportContext): Sheet[] {
  const places = v.teams.flatMap((t) => t.places.map((p) => ({ team: t.name, p })));
  const measure = (name: string, key: keyof StaffingFigures) => places.map(({ team, p }): Cell[] => [team, p.name, p.grade, p.type, name, ...p.figures.map((f) => ({ value: f[key], ...(key === 'open' && f.open > 0 && { tone: 'bad' as const }) }))]);
  return [
    summary(`${v.plan.name}: resourcing`, v, c, [
      facts('At a glance', [['People assigned', v.assigned], ['Needed on average (full-time equivalent)', { value: v.overall.needed, kind: 'number' }], ['Filled on average', { value: v.overall.filled, kind: 'number' }], ['Open on average', { value: v.overall.open, kind: 'number', ...(v.overall.open > 0 && { tone: 'bad' as const }) }], ['Covered', { value: share(v.overall), kind: 'percent' }]]),
      { title: 'By period', columns: [{ header: 'Period' }, { header: 'Needed', kind: 'number' }, { header: 'Filled', kind: 'number' }, { header: 'Open', kind: 'number' }, { header: 'Covered', kind: 'percent' }], rows: v.periods.map((p, i) => { const f = v.totals[i]!; return [periodName(p), f.needed, f.filled, { value: f.open, ...(f.open > 0 && { tone: 'bad' as const }) }, share(f)]; }) },
      !!v.overloads.length && { title: 'Over 100%', columns: [{ header: 'Person' }, { header: 'Highest', kind: 'percent' }, { header: 'From', kind: 'date' }, { header: 'To', kind: 'date' }, { header: 'Together with' }], rows: v.overloads.map((o) => [o.name, { value: o.total / 100, tone: 'bad' }, o.from, o.to, o.plans.join(', ')]) },
    ]),
    { name: 'Open places', tables: [{ columns: [...text('Team', 'Role'), { header: 'Grade', kind: 'whole' }, ...text('Type'), { header: 'Places', kind: 'number' }, { header: 'Open from', kind: 'date' }, { header: 'Open to', kind: 'date' }], rows: places.filter(({ p }) => p.openFrom).map(({ team, p }) => [team, p.name, p.grade, p.type, p.quantity, p.openFrom, p.openTo]) }] },
    { name: 'Coverage', tables: [{ columns: [...text('Team', 'Role'), { header: 'Grade', kind: 'whole' }, ...text('Type', 'Figure'), ...v.periods.map((p) => ({ header: periodName(p), kind: 'number' as const, width: Math.max(13, periodName(p).length + 2) }))], rows: [...v.teams.map((t): Cell[] => [t.name, 'Whole team', null, null, 'Load', ...t.load.map((n) => ({ value: n / 100, kind: 'percent' as const, ...(n > 100 && { tone: 'bad' as const }) }))]), ...measure('Needed', 'needed'), ...measure('Filled', 'filled'), ...measure('Open', 'open')] }] },
    { name: 'Assignments', tables: [{ columns: [...text('Person', 'Team', 'Role'), { header: 'Starts', kind: 'date' }, { header: 'Ends', kind: 'date' }, { header: 'Time', kind: 'percent' }, { header: 'Highest total when over 100%', kind: 'percent', width: 18 }, ...text('Check')],
      rows: places.flatMap(({ p }) => p.people).map((a) => { const over = Math.max(0, ...a.over); return [a.personName, a.teamName, a.roleName, a.startDate, a.endDate, a.allocation / 100, over ? { value: over / 100, tone: 'bad' as const } : null, a.problem && { value: a.problem.replace(/\d{4}-\d\d-\d\d/, day), tone: 'bad' as const }]; }) }] },
  ];
}

export function workloadSheets(v: WorkloadView, c: ExportContext): Sheet[] {
  const at = (i: number) => v.people.map((p) => p.load[i]).filter((n): n is number => typeof n === 'number');
  return [
    summary('Workload', v, c, [{ title: 'By period', columns: [{ header: 'Period' }, { header: 'People', kind: 'whole' }, { header: 'Over 100%', kind: 'whole' }, { header: 'With time free', kind: 'whole' }, { header: 'Not assigned', kind: 'whole' }],
      rows: v.periods.map((p, i) => { const l = at(i), over = l.filter((n) => n > 100).length; return [periodName(p), l.length, { value: over, ...(over && { tone: 'bad' as const }) }, l.filter((n) => n < 100).length, l.filter((n) => !n).length]; }) }]),
    { name: 'Workload', tables: [{ columns: [...text('Person', 'Type'), ...v.periods.map((p) => ({ header: periodName(p), kind: 'percent' as const, width: 13 }))], rows: v.people.map((p) => [p.name, p.type, ...p.load.map((n): Cell => (n === null ? null : { value: n / 100, ...(n > 100 ? { tone: 'bad' as const } : n === 0 ? { tone: 'quiet' as const } : {}) }))]) }] },
    { name: 'Assignments', tables: [{ columns: [...text('Person', 'Plan', 'Team', 'Role'), { header: 'Starts', kind: 'date' }, { header: 'Ends', kind: 'date' }, { header: 'Time', kind: 'percent' }], rows: v.people.flatMap((p) => p.assignments.map((a) => [a.personName, a.planName, a.teamName, a.roleName, a.startDate, a.endDate, a.allocation / 100])) }] },
  ];
}

// Leave and capacity --------------------------------------------------------------
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export function leaveSheets(v: LeavePage, c: ExportContext): Sheet[] {
  const countries = new Map(v.countries.map((x) => [x.id, x.name]));
  const all = v.people.flatMap((p) => p.leave.map((l) => ({ p, l })));
  const detailed = all.some(({ l }) => l.detail);
  const part = (l: (typeof all)[number]['l']) => (l.startDate === l.endDate ? (l.startHalf ? 'Afternoon' : l.endHalf ? 'Morning' : '') : [l.startHalf && 'starts at midday', l.endHalf && 'ends at midday'].filter(Boolean).join(', '));
  return [
    summary('Leave', v, c, [
      facts('At a glance', [['From', { value: v.from, kind: 'date' }], ['To', { value: v.to, kind: 'date' }], ['Away today', v.awayToday], ['Away this week', v.awayThisWeek]]),
      { title: 'By person', columns: [{ header: 'Person' }, { header: 'Bookings', kind: 'whole', total: true }, { header: 'Working days', kind: 'number', total: true }], rows: v.people.filter((p) => p.leave.length).map((p) => [p.name, p.leave.length, p.leave.reduce((n, l) => n + l.days, 0)]) },
      v.canManage && { title: 'By type', columns: [{ header: 'Type' }, { header: 'Bookings', kind: 'whole', total: true }, { header: 'Working days', kind: 'number', total: true }], rows: [...Map.groupBy(all, ({ l }) => l.detail?.type ?? '')].map(([t, x]) => [t, x.length, x.reduce((n, { l }) => n + l.days, 0)]) },
    ]),
    { name: 'Leave', tables: [{ columns: [...text('Person', 'Team', ...(countries.size ? ['Country'] : [])), { header: 'From', kind: 'date' }, { header: 'To', kind: 'date' }, ...text('Half days'), { header: 'Working days', kind: 'number', total: true }, ...(detailed ? [{ header: 'Type' }, { header: 'Note', width: 40 }] : [])],
      rows: all.map(({ p, l }) => [p.name, p.teams, ...(countries.size ? [countries.get(p.countryId ?? '')] : []), l.startDate, l.endDate, part(l), l.days, ...(detailed ? [l.detail?.type, l.detail?.note] : [])]) }] },
  ];
}
const flatten = (rows: CapacityRow[], path: string[] = []): { path: string[]; row: CapacityRow }[] => rows.flatMap((row) => [{ path, row }, ...flatten(row.children, [...path, row.name])]);
const KIND: Record<CapacityRow['kind'], string> = { portfolio: 'Portfolio', area: 'Area', team: 'Team', person: 'Person', none: 'Not in a team' };
export function capacitySheets(v: CapacityView, c: ExportContext): Sheet[] {
  const all = flatten(v.rows);
  const columns = v.periods.map((p) => ({ header: periodName(p), kind: 'number' as const, width: Math.max(13, periodName(p).length + 2) }));
  return [
    summary('Capacity', v, c, [
      facts('At a glance', [['From', { value: v.from, kind: 'date' }], ['To', { value: v.to, kind: 'date' }], ['People', v.people], ['Available days', { value: v.total.available, kind: 'number' }], ['Days lost to leave', { value: v.total.leave, kind: 'number' }], ['Days lost to holidays', { value: v.total.holidays, kind: 'number' }], ...(v.shortened ? [['Note', v.shortened]] : [])]),
      { title: 'By period', columns: [{ header: 'Period' }, { header: 'From', kind: 'date' }, { header: 'To', kind: 'date' }, { header: 'Available days', kind: 'number', total: true }, { header: 'Lost to leave', kind: 'number', total: true }], rows: v.periods.map((p, i) => [periodName(p), p.from, p.to, v.available[i], v.lost[i]]) },
      { title: 'By team', columns: [{ header: 'Team' }, { header: 'People', kind: 'whole' }, { header: 'Available days', kind: 'number', total: true }], rows: all.filter(({ row }) => row.kind === 'team' || row.kind === 'none').map(({ row }) => [row.name, row.people, row.total]) },
    ]),
    { name: 'Teams', tables: [{ columns: [{ header: 'Name', width: 30 }, ...text('Level', 'Part of'), { header: 'People', kind: 'whole' }, { header: 'Total', kind: 'number' }, ...columns], rows: all.filter(({ row }) => row.kind !== 'person').map(({ path, row }) => [row.name, KIND[row.kind], path.join(', '), row.people, row.total, ...row.available]) }] },
    { name: 'People', tables: [{ columns: [...text('Person', 'Team'), { header: 'Total', kind: 'number', total: true }, ...columns.map((x) => ({ ...x, total: true })), ...text('Changed for a sprint')], rows: all.filter(({ row }) => row.kind === 'person').map(({ path, row }) => [row.name, path.at(-1), row.total, ...row.available, v.periods.filter((_, i) => row.adjusted?.[i]).map((p) => p.label).join(', ')]) }] },
  ];
}
export function demandSheets(v: DemandView, c: ExportContext): Sheet[] {
  const gap = (have: number, need: number): Cell => { const n = Number((have - need).toFixed(4)); return { value: n, ...(n < -0.005 && { tone: 'bad' as const }) }; };
  const columns = v.periods.map((p) => ({ header: periodName(p), kind: 'number' as const, width: Math.max(13, periodName(p).length + 2) }));
  return [
    summary('Demand against capacity', v, c, [
      facts('At a glance', [['From', { value: v.from, kind: 'date' }], ['To', { value: v.to, kind: 'date' }], ['Plans counted', v.counted], ...(v.shortened ? [['Note', v.shortened]] : [])]),
      { title: 'By team', columns: [{ header: 'Team' }, { header: 'Available days', kind: 'number', total: true }, { header: 'Needed days', kind: 'number', total: true }, { header: 'Spare or short', kind: 'number', total: true }], rows: v.teams.map((t) => [t.name, t.total.available, t.total.demand, gap(t.total.available, t.total.demand)]) },
      { title: 'By period', columns: [{ header: 'Period' }, { header: 'Available days', kind: 'number', total: true }, { header: 'Needed days', kind: 'number', total: true }, { header: 'Spare or short', kind: 'number', total: true }], rows: v.periods.map((p, i) => [periodName(p), v.available[i], v.demand[i], gap(v.available[i]!, v.demand[i]!)]) },
      !!v.unlinked.length && { title: 'Not counted: delivery teams without an organisation team', columns: [{ header: 'Delivery team' }, { header: 'Needed days', kind: 'number', total: true }, { header: 'Plan' }], rows: v.unlinked.map((u) => [u.team, u.days, u.plan]) },
    ]),
    { name: 'By period', tables: [{ columns: [...text('Team', 'Area', 'Figure'), ...columns], rows: v.teams.flatMap((t): Cell[][] => [[t.name, t.area, 'Available', ...t.available], [t.name, t.area, 'Needed', ...t.demand], [t.name, t.area, 'Spare or short', ...t.available.map((a, i) => gap(a, t.demand[i]!))]]) }] },
    { name: 'Where demand comes from', tables: [{ columns: [...text('Team', 'Plan', 'Delivery team'), { header: 'Total', kind: 'number', total: true }, ...columns], rows: v.teams.flatMap((t) => t.sources.map((x) => [t.name, x.plan, x.team, x.total, ...x.demand])) }] },
  ];
}
const MEASURES = [['Available', 'available'], ['Allocated', 'allocated'], ['Free', 'free'], ['Still needed', 'needed'], ['Overbooked', 'over']] as const;
export function availabilitySheets(v: AvailabilityView, c: ExportContext): Sheet[] {
  const split = c.filters.split === 'team' ? 'Team' : c.filters.split === 'area' ? 'Area' : 'Capability', inside = split === 'Capability' ? 'Team' : 'Capability';
  // Without places to count, a column of zeros would say that nobody is needed.
  const measures = MEASURES.filter(([, k]) => k !== 'needed' || v.countsPlaces);
  const cell = (f: AvailabilityFigures, k: keyof AvailabilityFigures): Cell => ({ value: f[k], ...(((k === 'over' && f.over > 0.005) || (k === 'needed' && f.needed - f.free > 0.005)) && { tone: 'bad' as const }) });
  const columns = measures.map(([header]) => ({ header, kind: 'number' as const, total: true })), all = (f: AvailabilityFigures) => measures.map(([, k]) => cell(f, k));
  const booked = (b: AvailabilityView['coming'][number]['ending'][number]) => `${b.plan}, ${b.team} (${b.allocation}%)`;
  const people = { header: 'People', kind: 'whole' as const }, date = (header: string) => ({ header, kind: 'date' as const });
  return [
    summary('Availability', v, c, [
      facts('At a glance', [['From', { value: v.from, kind: 'date' }], ['To', { value: v.to, kind: 'date' }], ['People', v.people], ['Overbooked people', v.overbooked], ['People coming free', new Set(v.coming.map((x) => x.personId)).size], ['Coming free by', { value: v.comingUntil, kind: 'date' }], ['Plans counted', v.counted], ...(v.countsPlaces ? [] : [['Still needed', 'Left out while people are filtered']]), ...(v.shortened ? [['Note', v.shortened]] : [])]),
      { title: `By ${split.toLowerCase()}, in working days`, columns: [{ header: split }, people, ...columns], rows: v.rows.map((r) => [r.name, r.people, ...all(r.total)]) },
      { title: 'By period, in working days', columns: [{ header: 'Period' }, ...columns], rows: v.periods.map((p, i) => [periodName(p), ...all(v.figures[i]!)]) },
    ]),
    { name: 'By period', tables: [{ columns: [...text(split, inside, 'Figure'), { header: 'Total', kind: 'number' }, ...v.periods.map((p) => ({ header: periodName(p), kind: 'number' as const, width: Math.max(13, periodName(p).length + 2) }))],
      rows: v.rows.flatMap((r) => [[r, null] as const, ...r.children.map((x) => [r, x] as const)]).flatMap(([r, x]: readonly [AvailabilityRow, AvailabilityRow | null]) => measures.map(([name, k]): Cell[] => [r.name, x?.name ?? 'All', name, cell((x ?? r).total, k), ...(x ?? r).figures.map((f) => cell(f, k))])) }] },
    { name: 'Coming free', tables: [{ columns: [...text('Person', 'Capability', 'Teams'), date('Free from'), { header: 'Time free', kind: 'percent' }, { header: 'What ends', width: 44 }, { header: 'Booked next', width: 44 }, date('Next starts')], rows: v.coming.map((x) => [x.name, x.capability, x.teams, x.date, x.share / 100, x.ending.map(booked).join('\n'), x.next && booked(x.next), x.next?.startDate]) }] },
    ...(v.countsPlaces ? [{ name: 'Open places', tables: [{ columns: [...text('Plan', 'Delivery team', 'Role'), { header: 'Grade', kind: 'whole' as const }, ...text('Capability', 'Organisation team'), { header: 'Places', kind: 'number' as const }, date('From'), date('To'), { header: 'Days needed', kind: 'number' as const, total: true }], rows: v.places.map((x) => [x.plan, x.team, x.role, x.grade, x.capability, x.organisationTeam, x.places, x.from, x.to, x.days]) }] }] : []),
    { name: 'People', tables: [{ columns: [...text('Person', 'Capability', 'Teams'), ...measures.filter(([, k]) => k !== 'needed').map(([header]) => ({ header, kind: 'number' as const, total: true })), { header: 'Booked on', width: 60 }], rows: (v.members ?? []).map((m) => [m.name, m.capability, m.teams, ...measures.filter(([, k]) => k !== 'needed').map(([, k]) => cell(m, k)), m.bookings.map(booked).join('\n')]) }] },
  ];
}
export function piSheets(v: PisView, c: ExportContext): Sheet[] {
  return [
    summary('PIs and sprints', v, c, [{ title: 'PIs', columns: [{ header: 'PI' }, { header: 'Status' }, { header: 'From', kind: 'date' }, { header: 'To', kind: 'date' }, { header: 'Sprints', kind: 'whole' }, { header: 'Active capacity', kind: 'percent' }], rows: v.pis.map((p) => [p.name, p.status, p.startDate, p.endDate, p.sprints.length, p.activeCapacity / 100]) }]),
    { name: 'Sprints', tables: [{ columns: [...text('PI', 'Sprint'), { header: 'From', kind: 'date' }, { header: 'To', kind: 'date' }, { header: 'Working days', kind: 'whole' }, { header: 'Active capacity', kind: 'percent' }, { header: 'People changed', kind: 'whole' }], rows: v.pis.flatMap((p) => p.sprints.map((x) => [p.name, x.name, x.startDate, x.endDate, x.workingDays, (x.activeCapacity ?? p.activeCapacity) / 100, x.overrides])) }] },
  ];
}
export function organisationSheets(v: OrganisationView, c: ExportContext): Sheet[] {
  const names = new Map(v.units.map((u) => [u.id, u]));
  const shares = (t: OrganisationView['people'][number]['current']) => t.map((x) => (x.share === 100 ? x.name : `${x.name} ${x.share}%`)).join(', ') || 'No team';
  return [
    summary('Organisation', v, c, [facts('At a glance', [['People', v.people.length], ['Not in a team', v.people.filter((p) => !p.current.length).length], ['Left out of capacity', v.people.filter((p) => !p.included).length]]),
      { title: 'Teams', columns: [{ header: 'Team' }, { header: 'People', kind: 'whole' }, { header: 'Area' }, { header: 'Portfolio' }], rows: v.units.filter((u) => u.kind === 'team').map((u) => { const area = names.get(u.parentId ?? ''); return [u.name, u.people, area?.name, names.get(area?.parentId ?? '')?.name]; }) }]),
    { name: 'People', tables: [{ columns: text('Person', 'Type', ...(v.countries.length ? ['Country'] : []), 'Teams today', 'Counted in capacity'), rows: v.people.map((p) => [p.name, p.type, ...(v.countries.length ? [p.country] : []), shares(p.current), p.included ? 'Yes' : 'No']) }] },
    { name: 'Team changes', tables: [{ columns: [...text('Person'), { header: 'From', kind: 'date' }, ...text('Teams')], rows: v.people.flatMap((p) => p.sets.map((s) => [p.name, s.startDate, shares(s.teams)])) }] },
  ];
}
export function settingSheets(v: CapacitySettings, c: ExportContext): Sheet[] {
  const days = (weekend: number[]) => weekend.map((d) => WEEKDAYS[d - 1]).join(', ') || 'None', countries = new Map(v.countries.map((x) => [x.id, x.name]));
  return [
    summary('Capacity settings', v, c, [facts('Rules', [['Working days in a sprint', v.sprintDays], ['People can change leave that has started', v.pastLeaveOpen ? 'Yes' : 'No']]),
      { title: 'Calendars', columns: [{ header: 'Country' }, { header: 'Weekend' }, { header: 'Holidays', kind: 'whole' }, { header: 'People', kind: 'whole', total: true }], rows: [{ id: null, name: 'Standard, for anyone without a country', weekend: v.weekend, people: v.withoutCountry }, ...v.countries].map((x) => [x.name, days(x.weekend), v.holidays.filter((h) => h.countryId === x.id).length, x.people]) },
      { title: 'Leave types', columns: [{ header: 'Type' }, { header: 'Longest (calendar days)', kind: 'whole' }], rows: v.types.map((t) => [t.name, t.maxDays]) },
      { title: 'Capabilities', columns: [{ header: 'Capability' }, { header: 'People', kind: 'whole', total: true }, { header: 'Plans with such a role', kind: 'whole' }, { header: 'Offered' }], rows: v.capabilities.map((x) => [x.name, x.people, x.plans, x.retired ? 'Retired' : 'Yes']) }]),
    { name: 'Holidays', tables: [{ columns: [{ header: 'Date', kind: 'date' }, { header: 'Holiday', width: 34 }, { header: 'Country' }], rows: v.holidays.map((h) => [h.date, h.name, countries.get(h.countryId ?? '') ?? 'Standard']) }] },
  ];
}
