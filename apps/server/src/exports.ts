import { periodsIn } from '@falcon/engine';
import type { CatalogueView, HistoryView, MilestonesView, PeopleView, PeriodView, PlanSummary, ProjectView, ResourcingView, StaffingFigures, UsersView, WorkloadView } from '@falcon/shared';
import type { Cell, Column, Sheet, Table, Value } from './excel.ts';

/** Page data has already had hidden fields removed, so a sheet must cope with costs and contacts being absent. */
export interface ExportContext { filters: Record<string, string | undefined>; timeZone: string; startMonth: number; now: Date; username: string }

const FILTER: Record<string, string> = { q: 'Search', by: 'Shown by', from: 'From', to: 'To', roleType: 'Role type', show: 'Showing', hidden: 'Archived' };
const sentence = (s: string) => { const words = s.replaceAll('_', ' ').replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`); return words.charAt(0).toUpperCase() + words.slice(1); };
const text = (...headers: string[]): Column[] => headers.map((header) => ({ header }));
const local = (iso: string | Date, timeZone: string) => new Date(iso).toLocaleString('sv-SE', { timeZone }).replace(' ', 'T').slice(0, 16);
const monthName = (key: string) => new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const periodName = (p: PeriodView) => (/^\d{4}-\d\d$/.test(p.label) ? monthName(p.label) : p.label.startsWith('Q') ? `${p.label} ${p.group}` : p.label) + (p.partial ? ' (part)' : '');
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
  const used = Object.entries(filters).filter(([, v]) => v).map(([k, v]) => `${FILTER[k] ?? sentence(k)}: ${/^\d{4}-\d\d-\d\d$/.test(v!) ? day(v!) : names.get(v!) ?? v}`);
  return used.length ? `Filters: ${used.join('; ')}` : 'No filters, so everything is included';
}
const summary = (title: string, data: unknown, c: ExportContext, tables: (Table | false | undefined)[]): Sheet => ({
  name: 'Summary', title, notes: [`Exported ${local(c.now, c.timeZone).replace('T', ' ')} (${c.timeZone}) by ${c.username}`, filterNotes(data, c.filters)], tables: tables.filter((t) => !!t),
});

export function plansSheets(plans: PlanSummary[], c: ExportContext): Sheet[] {
  return [
    summary('Plans', plans, c, [tally('By status', 'Status', plans.map((p) => p.status)), tally('Committed', 'Committed', plans.map((p) => (p.committed ? 'Yes' : 'No'))), tally('By department', 'Department', plans.map((p) => p.department))]),
    { name: 'Plans', tables: [{ columns: [...text('Plan', 'Status', 'Committed'), { header: 'Starts', kind: 'date' }, { header: 'Ends', kind: 'date' }, { header: 'Lines', kind: 'whole', total: true }, ...text('Currency', 'Manager', 'Sponsor', 'Department', 'Notes')],
      rows: plans.map((p) => [p.name, p.status, p.committed ? 'Yes' : 'No', p.startDate, p.endDate, p.lineCount, p.currency, p.manager, p.sponsor, p.department, p.notes]) }] },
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
      columns: [{ header: 'Line', width: 34 }, ...text('Workstream', 'Status'), { header: 'Starts', kind: 'date' }, { header: 'Ends', kind: 'date' }, { header: 'Teams', width: 34 }, { header: 'Milestones', width: 34 }, ...text('Archived'), { header: 'Description', width: 40 },
        ...(costs ? [{ header: `Total (${v.plan.currency})`, kind: 'money' as const, total: true }, ...v.months.map((m) => ({ header: monthName(m), kind: 'money' as const, total: true }))] : [])],
      rows: v.lines.map((l) => [l.name, l.workstream, { value: l.status, ...lineTone(l.status) }, l.startDate, l.endDate, l.teams.map((t) => `${t.teamName} ${Number(t.allocation)}%${t.costExcluded ? ' (cost excluded)' : ''}`).join('\n'), l.milestones.map((m) => `${m.name}, ${day(m.targetDate)}`).join('\n'), l.archived ? 'Yes' : 'No', l.description,
        ...(costs ? [Number(l.costs?.total ?? 0), ...v.months.map((m) => Number(l.costs?.months[m] ?? 0))] : [])]) }] },
  ];
}

export function milestoneSheets(v: MilestonesView, c: ExportContext): Sheet[] {
  return [
    summary(`${v.plan.name}: milestones`, v, c, [facts('At a glance', [['Milestones', v.milestones.length], ['Overdue', { value: v.milestones.filter((m) => m.overdue).length, ...(v.milestones.some((m) => m.overdue) && { tone: 'bad' as const }) }]]), tally('By status', 'Status', v.milestones.map((m) => m.status)), tally('By owner', 'Owner', v.milestones.map((m) => m.ownerName))]),
    { name: 'Milestones', tables: [{ columns: [{ header: 'Milestone', width: 34 }, { header: 'Date', kind: 'date' }, ...text('Status', 'Overdue', 'Owner', 'Line', 'Workstream'), { header: 'Notes', width: 44 }],
      rows: v.milestones.map((m) => [m.name, m.targetDate, { value: m.status, ...lineTone(m.status) }, m.overdue ? { value: 'Yes', tone: 'bad' } : 'No', m.ownerName, m.lineName, m.workstream, m.notes]) }] },
  ];
}

export function teamSheets(v: CatalogueView, c: ExportContext): Sheet[] {
  const roles = new Map(v.roles.map((r) => [r.id, r]));
  const rates = v.roles.some((r) => r.rates);
  return [
    summary(`${v.plan.name}: teams and rates`, v, c, [
      { title: 'Team size', columns: [{ header: 'Team' }, { header: 'Roles', kind: 'whole', total: true }, { header: 'Places', kind: 'number', total: true }], rows: v.teams.map((t) => [t.name, t.roles.length, t.roles.reduce((n, r) => n + Number(r.quantity), 0)]) },
      tally('Roles by type', 'Type', v.roles.map((r) => r.type)),
      !!v.exchange.length && { title: `Exchange rates to ${v.plan.currency}`, columns: [{ header: 'Currency' }, { header: 'Rate', kind: 'exact' }], rows: v.exchange.map((e) => [e.currency, e.value]) }]),
    { name: 'Teams', tables: [{ columns: [...text('Team', 'Role'), { header: 'Grade', kind: 'whole' }, ...text('Type'), { header: 'Places', kind: 'number', total: true }], rows: v.teams.flatMap((t) => t.roles.map((r) => [t.name, r.roleName, roles.get(r.roleId)?.grade, roles.get(r.roleId)?.type, Number(r.quantity)])) }] },
    { name: 'Roles', tables: [{ columns: [...text('Role'), { header: 'Grade', kind: 'whole' }, ...text('Type')], rows: v.roles.map((r) => [r.name, r.grade, r.type]) }] },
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
    summary('People', v, c, [facts('At a glance', [['People listed', v.people.length], ['Active', v.people.filter((p) => p.active).length], ['With a login', v.people.filter((p) => p.hasLogin).length]]), tally('By type', 'Type', v.people.map((p) => p.type)), tally('By employer', 'Employer', v.people.map((p) => p.employer)), tally('By location', 'Location', v.people.map((p) => p.location))]),
    { name: 'People', tables: [{ columns: [...text('Name', 'Type', 'Active'), { header: 'Starts', kind: 'date' }, { header: 'Leaves', kind: 'date' }, { header: 'Employee ID', kind: 'exact' }, ...text('Employer', 'Location', 'Login'), ...(contacts ? [{ header: 'Email' }, { header: 'Phone', kind: 'exact' as const }] : [])],
      rows: v.people.map((p) => [p.name, p.type, p.active ? 'Yes' : 'No', p.startDate, p.endDate, p.employeeId, p.employer, p.location, p.hasLogin ? 'Yes' : 'No', ...(contacts ? [p.contact?.email, p.contact?.phone] : [])]) }] },
  ];
}

export function userSheets(v: UsersView, c: ExportContext): Sheet[] {
  const groups = new Map(v.groups.map((g) => [g.id, g]));
  return [
    summary('Users', v, c, [facts('At a glance', [['Users', v.users.length], ['Active', v.users.filter((u) => u.active).length], ['SuperAdmins', v.users.filter((u) => u.superAdmin).length]]),
      { title: 'Groups', columns: [{ header: 'Group' }, { header: 'Users', kind: 'whole' }, { header: 'Roles' }], rows: v.groups.map((g) => [g.name, v.users.filter((u) => u.groupIds.includes(g.id)).length, g.roles.join(', ')]) }]),
    { name: 'Users', tables: [{ columns: text('Username', 'Active', 'SuperAdmin', 'Groups', 'Person'), rows: v.users.map((u) => [u.username, u.active ? 'Yes' : 'No', u.superAdmin ? 'Yes' : 'No', u.groupIds.map((g) => groups.get(g)?.name).join(', '), u.personName]) }] },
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
    { name: 'Coverage', tables: [{ columns: [...text('Team', 'Role'), { header: 'Grade', kind: 'whole' }, ...text('Type', 'Figure'), ...v.periods.map((p) => ({ header: periodName(p), kind: 'number' as const, width: 13 }))], rows: [...v.teams.map((t): Cell[] => [t.name, 'Whole team', null, null, 'Load', ...t.load.map((n) => ({ value: n / 100, kind: 'percent' as const, ...(n > 100 && { tone: 'bad' as const }) }))]), ...measure('Needed', 'needed'), ...measure('Filled', 'filled'), ...measure('Open', 'open')] }] },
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
