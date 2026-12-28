import { WorkCalendar, fiscalYearBounds, monthBounds, overlay, peak, periodsIn, span, staffing, toDay, toIso, type Period, type Span, type Staffing } from '@falcon/engine';
import type { AssignedPerson, Candidate, PersonFacets, PlaceView, ResourcingFilter, ResourcingView, WorkloadFilter, WorkloadView } from '@falcon/shared';
import type { Db, Tx } from '../db.ts';
import { getPeople, getWorkerTypes, type PersonDetails } from '../modules/people/index.ts';
import { getCatalogue, getLines, getPlan, getPlanCalendar, getPlanNames } from '../modules/plan/index.ts';
import { countedPlans, findOverloads, getAssignments, presence, type Assignment } from '../modules/resourcing/index.ts';

/** One consistent picture, even while others are saving. */
export const snapshot = <T>(db: Db, work: (tx: Tx) => Promise<T>) => db.transaction().execute(work);
const later = (a: string, b?: string) => (b && b > a ? b : a);
const earlier = (a: string, b?: string) => (b && b < a ? b : a);
const round = (s: Staffing): Staffing => ({ needed: Number(s.needed.toFixed(4)), filled: Number(s.filled.toFixed(4)), open: Number(s.open.toFixed(4)) });
const add = (into: Staffing, s: Staffing) => { into.needed += s.needed; into.filled += s.filled; into.open += s.open; };
const none = (): Staffing => ({ needed: 0, filled: 0, open: 0 });
const loads = (spans: Span[], periods: Period[]) => {
  const stretches = overlay(spans);
  return periods.map((p) => { const [from, to] = [toDay(p.from), toDay(p.to)]; return stretches.reduce((m, s) => (s.to < from || s.from > to ? m : Math.max(m, s.values[0]!)), 0); });
};
/** The people a team's work calls for in one role. Work above 100% shows as team load: it cannot be met by filling places. */
export const needsOf = (load: Span[], quantity: number): Span[] => overlay(load).map((s) => ({ from: s.from, to: s.to, value: (Math.min(s.values[0]!, 100) / 100) * quantity }));
export const fiscalStart = async (db: Tx) => (await db.selectFrom('workspace_setting').select('fiscal_start_month').executeTakeFirstOrThrow()).fiscal_start_month;

export const facetsOf = async (tx: Tx, people: PersonDetails[], directory: boolean): Promise<PersonFacets> => {
  const unique = (values: string[]) => (directory ? [...new Set(values.filter(Boolean))].sort() : []);
  return { types: await getWorkerTypes(tx), employers: unique(people.map((p) => p.employer)), locations: unique(people.map((p) => p.location)) };
};
const matches = (p: PersonDetails, f: ResourcingFilter | WorkloadFilter, directory: boolean) =>
  (!f.q || p.name.toLowerCase().includes(f.q.toLowerCase())) && (!f.type || f.type.includes(p.typeId)) && (!f.status || p.active === (f.status === 'active'))
  && (!directory || ((!f.employer || f.employer.includes(p.employer)) && (!f.location || f.location.includes(p.location))));

function problemWith(a: Assignment, p: PersonDetails): string | null {
  if (p.endDate && a.endDate > p.endDate) return `Leaves ${p.endDate}`;
  if (p.startDate && a.startDate < p.startDate) return `Starts ${p.startDate}`;
  return p.active ? null : 'Inactive';
}

export const resourcingView = (db: Db, planId: string, filter: ResourcingFilter, directory: boolean): Promise<ResourcingView> => snapshot(db, (tx) => readResourcing(tx, planId, filter, directory));
export async function readResourcing(tx: Tx, planId: string, filter: ResourcingFilter, directory: boolean): Promise<ResourcingView> {
  const plan = await getPlan(tx, planId);
  const [catalogue, lines, calendarSettings, everyone, plans, startMonth] = [
    await getCatalogue(tx, planId), await getLines(tx, planId), await getPlanCalendar(tx, planId), await getPeople(tx), await countedPlans(tx, planId), await fiscalStart(tx)];
  const mine = await getAssignments(tx, { planIds: [planId] });
  const all = await getAssignments(tx, { planIds: [...plans.keys()], personIds: [...new Set(mine.map((a) => a.personId))] });
  const people = new Map(everyone.map((p) => [p.id, p]));
  const roles = new Map(catalogue.roles.map((r) => [r.id, r]));

  const years = periodsIn(plan.startDate, plan.endDate, 'year', startMonth);
  const year = years.find((y) => y.key === filter.year);
  const from = later(later(plan.startDate, year?.from), filter.from);
  const to = earlier(earlier(plan.endDate, year?.to), filter.to);
  const periods = periodsIn(from, to, filter.by ?? 'month', startMonth);
  const [first, last] = [toDay(from), toDay(to)];
  const calendar = new WorkCalendar(monthBounds(toDay(plan.startDate)).first, monthBounds(toDay(plan.endDate)).last, calendarSettings.weekend, calendarSettings.holidays);

  const loadOf = new Map([...Map.groupBy(all, (a) => a.personId)].map(([id, rows]) => [id, loads(rows.map((a) => presence(a, people.get(id)!)), periods)]));
  const work = Map.groupBy(lines.filter((l) => l.status !== 'Cancelled').flatMap((l) => l.teams.map((t) => ({ teamId: t.teamId, span: span(l.startDate, l.endDate, Number(t.allocation)) }))), (w) => w.teamId);
  const places = Map.groupBy(mine, (a) => `${a.teamId} ${a.roleId}`);
  const aboutPeople = !!(filter.q || filter.type || filter.status || (directory && (filter.employer || filter.location)));

  const totals = periods.map(none);
  const shown = new Set<string>();
  const teams = catalogue.teams.filter((t) => !filter.team || filter.team.includes(t.id)).map((team) => {
    const load = (work.get(team.id) ?? []).map((w) => w.span);
    const list = team.roles.flatMap((r): PlaceView[] => {
      const role = roles.get(r.roleId)!;
      if ((filter.role && !filter.role.includes(role.id)) || (filter.roleType && !filter.roleType.includes(role.typeId)) || (filter.grade && !filter.grade.includes(String(role.grade)))) return [];
      const held = places.get(`${team.id} ${role.id}`) ?? [];
      const needs = needsOf(load, Number(r.quantity));
      const fills = held.map((a) => presence(a, people.get(a.personId)!, a.allocation / 100));
      const figures = staffing(calendar, needs, fills, periods);
      const gaps = overlay(needs, fills).flatMap((s) => {
        const [a, b] = [Math.max(s.from, first), Math.min(s.to, last)];
        return a <= b && s.values[0]! > s.values[1]! && calendar.count(a, b) ? [{ from: a, to: b, open: s.values[0]! - s.values[1]! }] : [];
      });
      // Filters about people choose who is listed. They never change the figures, or they would invent vacancies.
      const listed = held.filter((a) => a.endDate >= from && a.startDate <= to && matches(people.get(a.personId)!, filter, directory)).map((a): AssignedPerson => {
        const person = people.get(a.personId)!;
        const s = presence(a, person);
        const over = loadOf.get(a.personId)!.map((v, i) => (v > 100 && s.from <= toDay(periods[i]!.to) && s.to >= toDay(periods[i]!.from) ? v : 0));
        return { ...a, planName: plan.name, teamName: team.name, roleName: role.name, personName: person.name, over, problem: problemWith(a, person) };
      }).filter((a) => filter.show !== 'over' || a.over.some(Boolean));
      const needed = figures.some((f) => f.needed > 0);
      if (aboutPeople || filter.show === 'over' ? !listed.length : filter.show === 'open' ? !gaps.length : filter.show === 'filled' ? !needed || gaps.length > 0 : false) return [];
      figures.forEach((f, i) => add(totals[i]!, f));
      for (const a of listed) shown.add(a.personId);
      return [{ roleId: role.id, name: role.name, grade: role.grade, type: role.type, quantity: Number(r.quantity), figures: figures.map(round), openFrom: gaps[0] ? toIso(gaps[0].from) : null, openTo: gaps.length ? toIso(gaps.at(-1)!.to) : null, openNow: gaps[0]?.open ?? 0, people: listed }];
    });
    return { id: team.id, name: team.name, load: loads(load, periods), places: list };
  }).filter((t) => t.places.length);

  // The average over months, whichever way the page is grouped, so switching does not change it.
  const months = periodsIn(from, to, 'month', startMonth);
  const overall = none();
  for (const t of teams) for (const p of t.places) {
    const needs = needsOf((work.get(t.id) ?? []).map((w) => w.span), p.quantity);
    const fills = (places.get(`${t.id} ${p.roleId}`) ?? []).map((a) => presence(a, people.get(a.personId)!, a.allocation / 100));
    for (const f of staffing(calendar, needs, fills, months)) add(overall, { needed: f.needed / months.length, filled: f.filled / months.length, open: f.open / months.length });
  }
  const overloads = findOverloads(all, people, plans, planId, (a) => a.planId === planId).filter((o) => shown.has(o.personId) && o.from <= to && o.to >= from);
  return {
    plan, periods, years: years.map((y) => y.key), teams, totals: totals.map(round), overall: round(overall), assigned: shown.size, overloads,
    facets: await facetsOf(tx, everyone, directory),
    catalogue: catalogue.teams.map((t) => ({ id: t.id, name: t.name, roles: t.roles.map((r) => { const { id, name, grade, type } = roles.get(r.roleId)!; return { id, name, grade, type }; }) })),
  };
}

/** Everyone who could be assigned for these dates, with the time they have free on their busiest day. */
export const candidates = (db: Db, planId: string, { from, to, except }: { from: string; to: string; except?: string | undefined }): Promise<Candidate[]> => snapshot(db, async (tx) => {
  const [everyone, plans] = [await getPeople(tx), await countedPlans(tx, planId)];
  const byPerson = Map.groupBy((await getAssignments(tx, { planIds: [...plans.keys()] })).filter((a) => a.id !== except), (a) => a.personId);
  return everyone.filter((p) => p.active).map((p) => ({
    id: p.id, name: p.name, typeId: p.typeId, type: p.type,
    free: Math.max(0, 100 - peak((byPerson.get(p.id) ?? []).map((a) => presence(a, p)), toDay(from), toDay(to))),
    problem: problemWith({ startDate: from, endDate: to } as Assignment, p),
  })).sort((a, b) => b.free - a.free);
});

export const workloadView = (db: Db, filter: WorkloadFilter, today: string): Promise<WorkloadView> => snapshot(db, async (tx) => {
  const [everyone, startMonth] = [await getPeople(tx), await fiscalStart(tx)];
  const plans = filter.plans === 'all' ? new Map((await getPlanNames(tx)).map((p) => [p.id, p.name])) : await countedPlans(tx);
  const all = await getAssignments(tx, { planIds: [...plans.keys()] });
  // Twelve months from this one unless dates are chosen; never more than ten years.
  const from = filter.from ?? earlier(`${today.slice(0, 7)}-01`, filter.to);
  const to = earlier(filter.to ?? toIso(fiscalYearBounds(toDay(from), Number(from.slice(5, 7))).last), toIso(toDay(from) + 3652));
  const periods = periodsIn(from, to, filter.by ?? 'month', startMonth);
  const names = new Map<string, { team: Map<string, string>; role: Map<string, string> }>();
  for (const id of new Set(all.map((a) => a.planId))) {
    const c = await getCatalogue(tx, id);
    names.set(id, { team: new Map(c.teams.map((t) => [t.id, t.name])), role: new Map(c.roles.map((r) => [r.id, r.name])) });
  }
  const byPerson = Map.groupBy(all, (a) => a.personId);
  const people = everyone.filter((p) => matches(p, filter, true) && (filter.status || p.active)).map((p) => {
    const rows = byPerson.get(p.id) ?? [];
    const load = loads(rows.map((a) => presence(a, p)), periods).map((v, i) => ((p.startDate && p.startDate > periods[i]!.to) || (p.endDate && p.endDate < periods[i]!.from) ? null : v));
    return { id: p.id, name: p.name, type: p.type, load, assignments: rows.filter((a) => a.endDate >= from && a.startDate <= to).map((a): AssignedPerson => ({
      ...a, planName: plans.get(a.planId)!, teamName: names.get(a.planId)!.team.get(a.teamId)!, roleName: names.get(a.planId)!.role.get(a.roleId)!, personName: p.name, over: [], problem: problemWith(a, p) })) };
  }).filter((p) => !filter.show || (filter.show === 'over' ? p.load.some((v) => v !== null && v > 100) : filter.show === 'free' ? p.load.some((v) => v !== null && v < 100) : p.load.every((v) => !v)));
  return { periods, people, total: everyone.length, facets: await facetsOf(tx, everyone, true) };
});
