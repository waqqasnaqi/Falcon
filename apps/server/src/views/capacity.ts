import { WorkCalendar, available, isWeekend, leaveDays, lostToLeave, monthBounds, periodsIn, toDay, toIso, type CapacityDay } from '@falcon/engine';
import type { CapacityAnswer, CapacityFilter, CapacityQuestion, CapacityRow, CapacitySegment, CapacityView, DemandFilter, DemandRow, DemandView, LeaveFilter, LeavePage, OrganisationFilter, OrganisationView, PeriodView, UnitView } from '@falcon/shared';
import type { Db, Tx } from '../db.ts';
import { calendarsOf, getCapacity, getLeave, getOverrides, getPis, getSettings, getWorkedPis, mayEdit, type Booker } from '../modules/capacity/index.ts';
import { countryChoices, getPeople, getPlacements, getUnits, getWorkerTypes, teamsOn, type PersonDetails } from '../modules/people/index.ts';
import { getCatalogue, getLines, getPlanCalendar, getPlanNames } from '../modules/plan/index.ts';
import { facetsOf, fiscalStart, snapshot } from './resourcing.ts';

export const round = (n: number) => Number(n.toFixed(4));
const later = (a: string, b?: string) => (b && b > a ? b : a);
const earlier = (a: string, b?: string) => (b && b < a ? b : a);
const includes = (name: string, q?: string) => !q || name.toLowerCase().includes(q.toLowerCase());
const fromCountry = (p: PersonDetails, f: { country?: string[] | undefined }) => !f.country || f.country.includes(p.countryId ?? 'none');
const teamNames = (shares: { teamId: string | null }[], units: Map<string, UnitView>) => shares.flatMap((s) => (s.teamId ? [units.get(s.teamId)?.name ?? 'Deleted team'] : [])).join(', ');

/** The teams a unit filter allows, or undefined when there is no such filter. */
export function scopeOf(units: UnitView[], f: { team?: string[] | undefined; area?: string[] | undefined; portfolio?: string[] | undefined }): Set<string> | undefined {
  if (!f.team && !f.area && !f.portfolio) return undefined;
  const parent = new Map(units.map((u) => [u.id, u.parentId]));
  return new Set(units.filter((u) => u.kind === 'team' && (!f.team || f.team.includes(u.id)) && (!f.area || f.area.includes(u.parentId ?? '')) && (!f.portfolio || f.portfolio.includes(parent.get(u.parentId ?? '') ?? ''))).map((u) => u.id));
}

// Leave ------------------------------------------------------------------------
export const leavePage = (db: Db, filter: LeaveFilter, who: Omit<Booker, 'actor'>, mayBook: boolean, directory: boolean): Promise<LeavePage> => snapshot(db, async (tx) => {
  const [settings, everyone, units, placements, all, pis] = [await getSettings(tx), await getPeople(tx), await getUnits(tx), await getPlacements(tx), await getLeave(tx), await getPis(tx)];
  const { today, manager } = who;
  const calendars = calendarsOf(settings);
  const on = filter.on ?? today;
  let [from, to] = [`${on.slice(0, 7)}-01`, toIso(monthBounds(toDay(on)).last)];
  if (filter.view === 'list') {
    [from, to] = filter.when === 'past' ? ['1990-01-01', toIso(toDay(today) - 1)] : filter.when === 'all' ? ['1990-01-01', '2199-12-31'] : [today, '2199-12-31'];
    if (filter.from || filter.to) [from, to] = [filter.from ?? '1990-01-01', filter.to ?? '2199-12-31'];
  } else if (filter.view !== 'calendar' && filter.span === 'year') [from, to] = [`${on.slice(0, 4)}-01-01`, `${on.slice(0, 4)}-12-31`];
  else if (filter.view !== 'calendar' && filter.span === 'quarter') { const month = Math.floor((Number(on.slice(5, 7)) - 1) / 3) * 3 + 1; const last = `${on.slice(0, 5)}${String(month + 2).padStart(2, '0')}-01`; [from, to] = [`${on.slice(0, 5)}${String(month).padStart(2, '0')}-01`, toIso(monthBounds(toDay(last)).last)]; }

  const byId = new Map(units.map((u) => [u.id, u])), scope = scopeOf(units, filter), types = new Map(settings.types.map((t) => [t.id, t.name]));
  // The type is private, so filtering by it is ignored for anyone who could use it to find out.
  const byPerson = Map.groupBy(all.filter((l) => !manager || !filter.leaveType || filter.leaveType.includes(l.typeId)), (l) => l.personId);
  const chosen = everyone.filter((p) => includes(p.name, filter.q) && (!directory || !filter.location || filter.location.includes(p.location)) && (filter.show !== 'mine' || p.id === who.personId) && fromCountry(p, filter)
    && (!scope || teamsOn(placements.get(p.id), today).some((t) => t.teamId && scope.has(t.teamId))));
  const [day, monday] = [toDay(today), toDay(today) - ((toDay(today) + 3) % 7)];
  const away = (first: number, last: number) => chosen.filter((p) => (byPerson.get(p.id) ?? []).some((l) => leaveDays(calendars(p.countryId), l, first, last) > 0)).length;
  const people = chosen.filter((p) => (!p.endDate || p.endDate >= from) && (!p.startDate || p.startDate <= to)).map((p) => {
    const mine = p.id === who.personId;
    return { id: p.id, name: p.name, countryId: p.countryId, teams: teamNames(teamsOn(placements.get(p.id), today), byId), mine, leave: (byPerson.get(p.id) ?? []).filter((l) => l.endDate >= from && l.startDate <= to).map((l) => ({
      id: l.id, startDate: l.startDate, endDate: l.endDate, startHalf: l.startHalf, endHalf: l.endHalf, days: leaveDays(calendars(p.countryId), l), canEdit: mayBook && mayEdit(who, settings.pastLeaveOpen, l),
      ...((mine || manager) && { detail: { typeId: l.typeId, type: types.get(l.typeId)!, note: l.note } }) })) };
  }).filter((p) => p.leave.length || (filter.view !== 'list' && filter.show !== 'away' && !(manager && filter.leaveType)));
  const me = everyone.find((p) => p.id === who.personId);
  return {
    me: me ? { id: me.id, name: me.name, countryId: me.countryId } : null, canBook: mayBook && (manager || !!me), canManage: mayBook && manager, pastLeaveOpen: settings.pastLeaveOpen, today, from, to,
    awayToday: away(day, day), awayThisWeek: away(monday, monday + 6), weekend: settings.weekend, countries: settings.countries.map(({ people: _, ...c }) => c), holidays: settings.holidays, types: settings.types, units,
    sprints: pis.flatMap((p) => p.sprints).filter((s) => s.endDate >= from && s.startDate <= to).map(({ id, name, startDate, endDate }) => ({ id, name, startDate, endDate })).sort((a, b) => a.startDate.localeCompare(b.startDate)),
    locations: directory ? [...new Set(everyone.map((p) => p.location).filter(Boolean))].sort() : [],
    everyone: mayBook && manager ? everyone.filter((p) => p.active).map(({ id, name, countryId }) => ({ id, name, countryId })) : [],
    people: people.sort((a, b) => Number(b.mine) - Number(a.mine)),
  };
});

// Periods ----------------------------------------------------------------------
type Pis = Awaited<ReturnType<typeof getPis>>;
type By = CapacityView['by'];
const LONGEST: Record<By, number> = { day: 92, sprint: 1096, month: 1096, quarter: 1096 };
/** Sprints, with the working days between them kept as their own columns so nothing is left out of a total. `idle` is a day nobody works. */
function sprintPeriods(pis: Pis, from: string, to: string, idle: (day: number) => boolean): PeriodView[] {
  const periods: PeriodView[] = [];
  const gap = (a: number, b: number, group: string) => {
    while (a <= b && idle(a)) a++;
    while (a <= b && idle(b)) b--;
    if (a <= b) periods.push({ key: `none-${toIso(a)}`, from: toIso(a), to: toIso(b), label: 'No sprint', group, partial: false });
  };
  let next = toDay(from);
  const end = toDay(to);
  for (const pi of pis.toSorted((a, b) => a.startDate.localeCompare(b.startDate))) {
    if (pi.endDate < from || pi.startDate > to) continue;
    gap(next, toDay(pi.startDate) - 1, '');
    next = Math.max(next, toDay(pi.startDate));
    for (const s of pi.sprints) {
      if (s.endDate < from || s.startDate > to) continue;
      gap(next, toDay(s.startDate) - 1, pi.name);
      periods.push({ key: s.id, from: later(s.startDate, from), to: earlier(s.endDate, to), label: s.name, group: pi.name, partial: s.startDate < from || s.endDate > to, sprint: { id: s.id, piId: pi.id, closed: pi.status === 'Closed' } });
      next = toDay(s.endDate) + 1;
    }
    gap(next, Math.min(end, toDay(pi.endDate)), pi.name);
    next = Math.max(next, toDay(pi.endDate) + 1);
  }
  gap(next, end, '');
  return periods;
}
/** With no dates chosen, the active PI by sprint, or the next six months when no PI is active. */
export async function rangeOf(tx: Tx, f: Pick<CapacityFilter, 'by' | 'pi' | 'from' | 'to'>, today: string, planWeekends: number[][] = []) {
  const settings = await getSettings(tx), [pis, units, startMonth] = [await getWorkedPis(tx, settings), await getUnits(tx), await fiscalStart(tx)];
  const pi = pis.find((p) => p.id === f.pi) ?? (f.from || f.to ? undefined : pis.find((p) => p.status === 'Active'));
  const by = (f.by ?? (pi ? 'sprint' : 'month')) as By;
  const start = later(pi?.startDate ?? earlier(`${today.slice(0, 7)}-01`, f.to), f.from);
  let end = f.to ?? '';
  if (pi) end = earlier(pi.endDate, f.to);
  else if (!end) { let d = toDay(start) - 1; for (let i = 0; i < 6; i++) d = monthBounds(d + 1).last; end = toIso(by === 'day' ? monthBounds(toDay(start)).last : d); }
  const limit = toIso(toDay(start) + LONGEST[by] - 1);
  const to = earlier(end, limit), from = start;
  const everyone = from > to ? [] : await getCapacity(tx, from, to), worked = new Set(everyone.flatMap((p) => p.days.map((d) => d.day)));
  const weekends = [settings.weekend, ...settings.countries.map((c) => c.weekend), ...planWeekends];
  const idle = (day: number) => !worked.has(day) && weekends.every((weekend) => isWeekend({ weekend, holidays: new Set() }, day));
  const periods: PeriodView[] = from > to ? [] : by === 'sprint' ? sprintPeriods(pis, from, to, idle) : periodsIn(from, to, by, startMonth);
  return { units, settings, everyone, view: { periods, by, from, to, shortened: end > limit ? (by === 'day' ? 'Showing the first 92 days. View by sprint or month to see more at once.' : 'Showing the first three years.') : null, pis: pis.map(({ id, name, status }) => ({ id, name, status })), units } };
}
/** Finds the column for each day in order, without searching again from the start. */
export const columnOf = (periods: PeriodView[]) => { const ranges = periods.map((p) => [toDay(p.from), toDay(p.to)] as const); let i = 0; return (day: number) => { if (i >= ranges.length || day < ranges[i]![0]) i = 0; while (i < ranges.length && day > ranges[i]![1]) i++; return i < ranges.length && day >= ranges[i]![0] ? i : -1; }; };
export const matches = (p: PersonDetails, f: Pick<CapacityFilter, 'q' | 'country' | 'type' | 'location'>, directory: boolean) => includes(p.name, f.q) && fromCountry(p, f) && (!directory || ((!f.type || f.type.includes(p.typeId)) && (!f.location || f.location.includes(p.location))));

// Available days ----------------------------------------------------------------
export const capacityView = (db: Db, filter: CapacityFilter, today: string, directory: boolean): Promise<CapacityView> => snapshot(db, async (tx) => {
  const { units, settings, everyone: all, view } = await rangeOf(tx, filter, today);
  const shown = all.filter(({ person }) => matches(person, filter, directory));
  // Leaves out the days that are a weekend for everyone listed, unless a closed PI has figures for them.
  if (view.by === 'day') {
    const of = calendarsOf(settings), calendars = new Set(shown.length ? shown.map(({ person }) => of(person.countryId)) : [of(null)]), worked = new Set(shown.flatMap(({ days }) => days.map((d) => d.day)));
    view.periods = view.periods.filter((p) => worked.has(toDay(p.from)) || [...calendars].some((c) => !isWeekend(c, toDay(p.from))));
  }
  const { periods } = view;
  const everyone = await getPeople(tx), scope = scopeOf(units, filter), overrides = Map.groupBy(await getOverrides(tx), (o) => o.personId);
  const empty = () => periods.map(() => 0);
  /** Team, then person, then days per period. '' is "not in a team". */
  const cells = new Map<string, { person: PersonDetails; values: number[]; adjusted: boolean[] }[]>();
  const [sums, lost, total, counted] = [empty(), empty(), { available: 0, leave: 0, holidays: 0 }, new Set<string>()];
  for (const { person, days } of shown) {
    const column = columnOf(periods), mine = new Map<string, number[]>(), away = empty();
    let [sum, leave, holidays] = [0, 0, 0];
    for (const d of days) {
      const i = column(d.day);
      if (i < 0) continue;
      const [value, cost] = [available(d), lostToLeave(d)];
      for (const t of d.teams) {
        if (scope && !(t.teamId && scope.has(t.teamId))) continue;
        const key = t.teamId ?? '';
        if (!mine.has(key)) mine.set(key, empty());
        mine.get(key)![i]! += value * (t.share / 100);
        sum += value * (t.share / 100); away[i]! += cost * (t.share / 100); leave += cost * (t.share / 100);
        if (d.holiday) holidays += (d.active / 100) * (d.allocation / 100) * (t.share / 100);
      }
    }
    const changed = new Set((overrides.get(person.id) ?? []).map((o) => o.sprintId));
    const adjusted = periods.map((p) => !!p.sprint && changed.has(p.sprint.id));
    if (!mine.size || (filter.show === 'away' && !days.some((d) => d.leave > 0 && !d.holiday)) || (filter.show === 'adjusted' && !(overrides.get(person.id) ?? []).some((o) => periods.some((p) => p.sprint?.id === o.sprintId)))
      || (filter.min && sum < Number(filter.min)) || (filter.max && sum > Number(filter.max))) continue;
    counted.add(person.id);
    for (const [team, values] of mine) { if (!cells.has(team)) cells.set(team, []); cells.get(team)!.push({ person, values, adjusted }); values.forEach((v, i) => { sums[i]! += v; }); }
    away.forEach((v, i) => { lost[i]! += v; });
    total.available += sum; total.leave += leave; total.holidays += holidays;
  }
  // Adds up unrounded values and rounds at the end, so subtotals match their parts.
  interface Raw extends CapacityRow { ids: Set<string> }
  const group = (key: string, id: string | null, kind: CapacityRow['kind'], name: string, children: Raw[]): Raw => {
    const sum = empty(), ids = new Set<string>();
    for (const c of children) { c.available.forEach((v, i) => { sum[i]! += v; }); for (const x of c.ids) ids.add(x); }
    return { key, id, kind, name, people: ids.size, available: sum, total: sum.reduce((a, b) => a + b, 0), children, ids };
  };
  const byId = new Map(units.map((u) => [u.id, u]));
  const teamRow = (id: string): Raw => group(id || 'none', id || null, id ? 'team' : 'none', id ? (byId.get(id)?.name ?? 'Deleted team') : 'Not in a team',
    cells.get(id)!.map(({ person, values, adjusted }): Raw => ({ key: `${id}:${person.id}`, id: person.id, kind: 'person', name: person.name, people: 1, available: values, total: values.reduce((a, b) => a + b, 0), adjusted, children: [], ids: new Set([person.id]) })));
  const under = (parentId: string | null): Raw[] => units.filter((u) => u.parentId === parentId).flatMap((u) => {
    if (u.kind === 'team') return cells.has(u.id) ? [teamRow(u.id)] : [];
    const children = under(u.id);
    return children.length ? [group(u.id, u.id, u.kind, u.name, children)] : [];
  });
  const rows = [...under(null), ...(cells.has('') ? [teamRow('')] : [])];
  const tidy = ({ ids: _, ...r }: Raw): CapacityRow => ({ ...r, available: r.available.map(round), total: round(r.total), children: (r.children as Raw[]).map(tidy) });
  return { ...view, rows: rows.map(tidy), available: sums.map(round), lost: lost.map(round), people: counted.size, total: { available: round(total.available), leave: round(total.leave), holidays: round(total.holidays) }, facets: await facetsOf(tx, everyone, directory), countries: await countryChoices(tx) };
});

/** Consecutive days worked out the same way become one line of the explanation. */
function segmentsOf(days: CapacityDay[], units: Map<string, UnitView>, inScope: (t: string | null) => boolean): CapacitySegment[] {
  const segments: (CapacitySegment & { key: string })[] = [];
  for (const d of days) {
    const teams = d.teams.filter((t) => inScope(t.teamId));
    if (!teams.length) continue;
    const key = JSON.stringify([d.active, d.allocation, teams]);
    let s = segments.at(-1);
    if (s?.key !== key) { s = { key, from: toIso(d.day), to: '', working: 0, holidays: 0, leave: 0, active: d.active, adjustment: 0, allocation: d.allocation, teams: teams.map((t) => ({ name: t.teamId ? (units.get(t.teamId)?.name ?? 'Deleted team') : 'Not in a team', share: t.share })), available: 0 }; segments.push(s); }
    s.to = toIso(d.day); s.working++; s.adjustment += d.adjustment;
    if (d.holiday) s.holidays++; else s.leave += d.leave;
    s.available += available(d) * (teams.reduce((n, t) => n + t.share, 0) / 100);
  }
  return segments.map(({ key: _, ...s }) => ({ ...s, adjustment: round(s.adjustment), available: round(s.available) }));
}
/** How one figure on the page was reached. */
export const explainCapacity = (db: Db, q: CapacityQuestion, directory: boolean): Promise<CapacityAnswer> => snapshot(db, async (tx) => {
  const units = await getUnits(tx), byId = new Map(units.map((u) => [u.id, u])), scope = scopeOf(units, q);
  const under = (id: string | null): string[] => (!id ? [] : [id, ...units.filter((u) => u.parentId === id).flatMap((u) => under(u.id))]);
  const mine = q.unit && q.unit !== 'none' ? new Set(under(q.unit)) : undefined;
  const inScope = (t: string | null) => (!scope || (!!t && scope.has(t))) && (!q.unit || (mine ? !!t && mine.has(t) : t === null));
  const to = earlier(q.to, toIso(toDay(q.from) + 1096));
  const people = (await getCapacity(tx, q.from, to)).filter(({ person }) => (q.person ? person.id === q.person : matches(person, q, directory))).flatMap(({ person, days }) => {
    const segments = segmentsOf(days, byId, inScope);
    const sum = (k: 'working' | 'holidays' | 'leave' | 'available') => round(segments.reduce((n, s) => n + s[k], 0));
    return segments.length ? [{ id: person.id, name: person.name, working: sum('working'), holidays: sum('holidays'), leave: sum('leave'), available: sum('available'), segments: q.person ? segments : [] }] : [];
  });
  const sprint = (await getWorkedPis(tx, await getSettings(tx))).flatMap((p) => p.sprints).find((s) => s.startDate <= q.from && s.endDate >= q.to);
  const o = sprint && q.person ? (await getOverrides(tx)).find((x) => x.sprintId === sprint.id && x.personId === q.person) : undefined;
  return { people, override: o ? { allocation: o.allocation, adjustment: o.adjustment, reason: o.reason } : null };
});

// Demand -----------------------------------------------------------------------
export const demandView = (db: Db, filter: DemandFilter, today: string): Promise<DemandView> => snapshot(db, async (tx) => {
  const all = await getPlanNames(tx), committed = new Set((await getPlanNames(tx, { committed: true })).map((p) => p.id));
  const plans = [];
  for (const plan of all.filter((p) => (committed.has(p.id) || p.id === filter.plan) && (!filter.only || filter.only.includes(p.id)))) plans.push({ plan, settings: await getPlanCalendar(tx, plan.id) });
  const { units, everyone, view } = await rangeOf(tx, filter, today, plans.map((p) => p.settings.weekend));
  const { periods, from, to } = view, empty = () => periods.map(() => 0);
  const scope = scopeOf(units, filter), byId = new Map(units.map((u) => [u.id, u]));
  const supply = new Map<string, number[]>();
  for (const { days } of everyone) {
    const column = columnOf(periods);
    for (const d of days) { const i = column(d.day); if (i >= 0) for (const t of d.teams) if (t.teamId) { if (!supply.has(t.teamId)) supply.set(t.teamId, empty()); supply.get(t.teamId)![i]! += available(d) * (t.share / 100); } }
  }
  const deliveryTeams: DemandView['deliveryTeams'] = [], narrowed = !!(filter.only || filter.deliveryTeam);
  const sources = new Map<string, DemandRow['sources']>(), unlinked: DemandView['unlinked'] = [];
  for (const { plan, settings } of plans) {
    const [catalogue, lines] = [await getCatalogue(tx, plan.id), await getLines(tx, plan.id)];
    deliveryTeams.push(...catalogue.teams.map((t) => ({ id: t.id, name: `${t.name} in ${plan.name}` })));
    if (!periods.length) continue;
    const calendar = new WorkCalendar(toDay(from), toDay(to), settings.weekend, settings.holidays);
    const working = lines.filter((l) => l.status !== 'Cancelled');
    for (const team of catalogue.teams) {
      if (filter.deliveryTeam && !filter.deliveryTeam.includes(team.id)) continue;
      const size = team.roles.reduce((n, r) => n + Number(r.quantity), 0);
      const share = working.map((l) => ({ from: toDay(l.startDate), to: toDay(l.endDate), size: size * (l.teams.filter((t) => t.teamId === team.id).reduce((n, t) => n + Number(t.allocation), 0) / 100) })).filter((l) => l.size);
      const demand = periods.map((p) => share.reduce((n, l) => n + calendar.count(Math.max(l.from, toDay(p.from)), Math.min(l.to, toDay(p.to))) * l.size, 0));
      const days = demand.reduce((a, b) => a + b, 0);
      if (!team.organisationTeamId) { if (days) unlinked.push({ planId: plan.id, plan: plan.name, team: team.name, days: round(days) }); continue; }
      if (!sources.has(team.organisationTeamId)) sources.set(team.organisationTeamId, []);
      if (days) sources.get(team.organisationTeamId)!.push({ planId: plan.id, plan: plan.name, team: team.name, demand: demand.map(round), total: round(days) });
    }
  }
  const add = (lists: number[][]) => lists.reduce((sum, l) => sum.map((v, i) => v + l[i]!), empty()).map(round);
  const teams = units.filter((u) => u.kind === 'team' && (!scope || scope.has(u.id)) && (sources.get(u.id)?.length || (!narrowed && (supply.has(u.id) || sources.has(u.id))))).map((u): DemandRow => {
    const [have, need] = [(supply.get(u.id) ?? empty()).map(round), add((sources.get(u.id) ?? []).map((s) => s.demand))];
    return { id: u.id, name: u.name, area: byId.get(u.parentId ?? '')?.name ?? '', available: have, demand: need, total: { available: round(have.reduce((a, b) => a + b, 0)), demand: round(need.reduce((a, b) => a + b, 0)) }, sources: sources.get(u.id) ?? [] };
  }).filter((t) => filter.show !== 'short' || t.demand.some((d, i) => d - t.available[i]! > 0.005));
  return { ...view, teams, available: add(teams.map((t) => t.available)), demand: add(teams.map((t) => t.demand)), unlinked, plans: all.filter((p) => !committed.has(p.id)), counted: plans.length, included: all.filter((p) => committed.has(p.id) || p.id === filter.plan), deliveryTeams };
});

// Organisation --------------------------------------------------------------------
export const organisationView = (db: Db, filter: OrganisationFilter, today: string, directory: boolean): Promise<OrganisationView> => snapshot(db, async (tx) => {
  const [units, everyone, placements] = [await getUnits(tx), (await getPeople(tx)).filter((p) => !p.endDate || p.endDate >= today), await getPlacements(tx)];
  const byId = new Map(units.map((u) => [u.id, u])), countries = await countryChoices(tx), countryNames = new Map(countries.map((c) => [c.id, c.name]));
  const chosen = new Set(everyone.filter((p) => includes(p.name, filter.q) && fromCountry(p, filter) && (!filter.type || filter.type.includes(p.typeId)) && (!directory || !filter.location || filter.location.includes(p.location))).map((p) => p.id));
  const named = (shares: { teamId: string | null; share: number }[]) => shares.flatMap((s) => (s.teamId ? [{ teamId: s.teamId, name: byId.get(s.teamId)!.name, share: s.share }] : []));
  const people = everyone.map((p) => ({ id: p.id, name: p.name, type: p.type, included: p.inCapacity, country: countryNames.get(p.countryId ?? '') ?? '', countryId: p.countryId, current: named(teamsOn(placements.get(p.id), today)), sets: (placements.get(p.id) ?? []).map((s) => ({ startDate: s.from, teams: named(s.shares) })) }));
  const inTeam = Map.groupBy(people.flatMap((p) => p.current.map((t) => ({ team: t.teamId, id: p.id }))), (x) => x.team);
  const members = (id: string): Set<string> => new Set([...(inTeam.get(id) ?? []).map((x) => x.id), ...units.filter((u) => u.parentId === id).flatMap((u) => [...members(u.id)])]);
  return {
    units: units.map((u) => ({ ...u, people: members(u.id).size })), total: everyone.length, types: await getWorkerTypes(tx), countries,
    locations: directory ? [...new Set(everyone.map((p) => p.location).filter(Boolean))].sort() : [],
    people: people.filter((p) => chosen.has(p.id) && (!filter.team || (filter.team.includes('none') && !p.current.length) || p.current.some((t) => filter.team!.includes(t.teamId)))),
  };
});
