import { WorkCalendar, fiscalYearBounds, gapDays, isoWeekday, monthBounds, periodsIn, releases, span, toDay, toIso, unfilled, useOfDays, weekStart, weeksIn, type CapacityDay, type Span } from '@falcon/engine';
import type { AvailabilityAnswer, AvailabilityFigures, AvailabilityFilter, AvailabilityMember, AvailabilityQuestion, AvailabilityRow, AvailabilityView, BookingView, ComingFree, UnfilledPlace, UnitView } from '@falcon/shared';
import type { Db, Tx } from '../db.ts';
import { getCapacity, getSettings } from '../modules/capacity/index.ts';
import { countryChoices, getCapabilities, getPeople, getUnits, type PersonDetails } from '../modules/people/index.ts';
import { getCatalogue, getLines, getPlanCalendar, getPlanNames } from '../modules/plan/index.ts';
import { countedPlans, getAssignments, presence, type Assignment } from '../modules/resourcing/index.ts';
import { columnOf, matches, round, scopeOf } from './capacity.ts';
import { facetsOf, fiscalStart, needsOf, snapshot } from './resourcing.ts';

// What people can give, how much of it Committed plans have booked, when it comes free, and which places nobody fills.

const none = (): AvailabilityFigures => ({ available: 0, allocated: 0, free: 0, over: 0, needed: 0 });
const KEYS = ['available', 'allocated', 'free', 'over', 'needed'] as const;
const add = (into: AvailabilityFigures, f: Partial<AvailabilityFigures>, share = 1) => { for (const k of KEYS) into[k] += (f[k] ?? 0) * share; };
const rounded = (f: AvailabilityFigures) => Object.fromEntries(KEYS.map((k) => [k, round(f[k])])) as unknown as AvailabilityFigures;
const sum = (list: AvailabilityFigures[]) => { const total = none(); for (const f of list) add(total, f); return total; };

type Split = 'capability' | 'area' | 'team';
/** Where a figure belongs: a team in the organisation, and a kind of work. Null where there is none. */
interface Spot { teamId: string | null; capabilityId: string | null }
interface Member extends Spot { person: PersonDetails; figures: AvailabilityFigures[] }
interface Gap extends Spot { figures: AvailabilityFigures[]; place: UnfilledPlace }
/** How many months ahead to look for people coming free when nobody chose dates. */
const AHEAD = 6;
function lookAhead(filter: AvailabilityFilter, to: string, today: string): string {
  if (filter.from || filter.to) return to;
  let day = toDay(today) - 1;
  for (let i = 0; i <= AHEAD; i++) day = monthBounds(day + 1).last;
  return toIso(day) > to ? toIso(day) : to;
}
type By = AvailabilityView['by'];
/** How many days each view can show at once. */
const LONGEST: Record<By, number> = { day: 92, week: 53 * 7, month: 1096, quarter: 1096 };
const SHORTENED: Record<By, string> = { day: 'Showing the first 92 days. View by week or month to see more at once.', week: 'Showing the first 53 weeks. View by month to see more at once.', month: 'Showing the first three years.', quarter: 'Showing the first three years.' };
const monthsOn = (day: number, months: number) => { let last = day - 1; for (let i = 0; i < months; i++) last = monthBounds(last + 1).last; return last; };
/** The dates and columns. Without dates it starts with the week, month or quarter that today is in, and runs for 4 weeks, 13 weeks, 6 months or 4 quarters. */
async function periodsOf(tx: Tx, f: AvailabilityFilter, today: string, planWeekends: number[][]) {
  const { weekend, countries } = await getSettings(tx), startMonth = await fiscalStart(tx), by: By = f.by ?? 'month', now = toDay(today);
  const quarter = () => { let first = fiscalYearBounds(now, startMonth).first; for (let next = monthsOn(first, 3) + 1; next <= now; next = monthsOn(first, 3) + 1) first = next; return first; };
  const usual = by === 'month' ? monthBounds(now).first : by === 'quarter' ? quarter() : weekStart(now, weekend);
  const start = f.from ? toDay(f.from) : Math.min(usual, f.to ? toDay(f.to) : Infinity);
  const end = f.to ? toDay(f.to) : by === 'day' ? start + 27 : by === 'week' ? start + 13 * 7 - 1 : monthsOn(start, by === 'month' ? 6 : 12);
  const limit = start + LONGEST[by] - 1, [from, to] = [toIso(start), toIso(Math.min(end, limit))];
  const weekends = [weekend, ...countries.map((c) => c.weekend), ...planWeekends];
  // A day that is everyone's weekend and every plan's would only be an empty column.
  const works = (iso: string) => !weekends.every((w) => w.includes(isoWeekday(toDay(iso))));
  const periods = by === 'week' ? weeksIn(from, to, weekend) : periodsIn(from, to, by, startMonth).filter((p) => by !== 'day' || works(p.from));
  return { periods, by, from, to, shortened: end > limit ? SHORTENED[by] : null };
}
type Booked = Span & { of: Assignment };

/** Everything the page needs, before it is put into rows. */
async function gather(tx: Tx, filter: AvailabilityFilter, today: string, directory: boolean, shown?: { from: string | undefined; to: string | undefined }) {
  const plans = await countedPlans(tx, filter.plan), counted = [...plans.keys()].filter((id) => !filter.only || filter.only.includes(id));
  const [catalogues, calendars] = [new Map<string, Awaited<ReturnType<typeof getCatalogue>>>(), new Map<string, Awaited<ReturnType<typeof getPlanCalendar>>>()];
  for (const id of plans.keys()) { catalogues.set(id, await getCatalogue(tx, id)); calendars.set(id, await getPlanCalendar(tx, id)); }
  const units = await getUnits(tx), view = { ...(await periodsOf(tx, filter, today, [...calendars.values()].map((c) => c.weekend))), units };
  const { periods, from, to } = view, empty = () => periods.map(none);
  const comingUntil = lookAhead(filter, to, today), everyone = from > to ? [] : await getCapacity(tx, from, comingUntil);
  const [first, last] = [toDay(from), toDay(to)], scope = scopeOf(units, filter), unitNames = new Map(units.map((u) => [u.id, u.name]));
  const capabilities = await getCapabilities(tx), capabilityNames = new Map(capabilities.map((c) => [c.id, c.name]));
  const [shownFirst, shownLast] = [toDay(shown?.from ?? from), toDay(shown?.to ?? to)];
  const wanted = (s: Spot) => (!scope || (!!s.teamId && scope.has(s.teamId))) && (!filter.capability || filter.capability.includes(s.capabilityId ?? 'none'));

  const directoryPeople = await getPeople(tx), people = new Map(directoryPeople.map((p) => [p.id, p]));
  const assignments = await getAssignments(tx, { planIds: [...plans.keys()] }), byPerson = Map.groupBy(assignments, (a) => a.personId);
  const inWords = (a: Assignment): BookingView => { const c = catalogues.get(a.planId)!; return { planId: a.planId, plan: plans.get(a.planId)!, team: c.teams.find((t) => t.id === a.teamId)?.name ?? '', role: c.roles.find((r) => r.id === a.roleId)?.name ?? '', startDate: a.startDate, endDate: a.endDate, allocation: a.allocation }; };

  const members: Member[] = [], bookings = new Map<string, BookingView[]>(), coming: ComingFree[] = [], unset = new Set<string>();
  for (const { person, days } of everyone) {
    if (!matches(person, filter, directory)) continue;
    const booked = (byPerson.get(person.id) ?? []).map((a): Booked => ({ ...presence(a, person), of: a })), during = booked.filter((b) => b.from <= last && b.to >= first && b.from <= b.to);
    const byDay = new Map(days.map((d) => [d.day, d]));
    for (const r of releases(days, booked, first)) {
      const teams = byDay.get(r.day)!.teams;
      // What ended before today is no longer coming; the free days themselves are in the figures.
      if (r.day < toDay(today) || (filter.only && !r.ending.some((b) => filter.only!.includes(b.of.planId))) || !teams.some((t) => wanted({ teamId: t.teamId, capabilityId: person.capabilityId }))) continue;
      coming.push({ personId: person.id, name: person.name, capability: capabilityNames.get(person.capabilityId ?? '') ?? '', teams: teamsInWords(teams, unitNames), date: toIso(r.day), share: round(r.free), ending: r.ending.map((b) => inWords(b.of)), next: r.next && inWords(r.next.of) });
    }
    if (filter.only && !booked.some((b) => b.from <= shownLast && b.to >= shownFirst && b.from <= b.to && filter.only!.includes(b.of.planId))) continue;
    const mine = new Map<string | null, AvailabilityFigures[]>(), column = columnOf(periods), use = useOfDays(days, booked), { capabilityId } = person;
    days.forEach((d, n) => {
      const i = column(d.day);
      if (i >= 0) for (const t of d.teams) if (wanted({ teamId: t.teamId, capabilityId })) { if (!mine.has(t.teamId)) mine.set(t.teamId, empty()); add(mine.get(t.teamId)![i]!, use[n]!, t.share / 100); }
    });
    if (!mine.size) continue;
    if (!capabilityId) unset.add(person.id);
    bookings.set(person.id, during.map((b) => inWords(b.of)));
    for (const [teamId, figures] of mine) members.push({ person, teamId, capabilityId, figures });
  }
  coming.sort((a, b) => a.date.localeCompare(b.date) || b.share - a.share);

  // A place has no person to match, so filters about people leave places out instead of counting the wrong ones.
  const countsPlaces = !(filter.q || filter.type || filter.country || (directory && filter.location));
  const gaps: Gap[] = [], unsetRoles = new Map<string, number>();
  if (countsPlaces && periods.length) for (const planId of counted) {
    const catalogue = catalogues.get(planId)!, settings = calendars.get(planId)!, calendar = new WorkCalendar(first, last, settings.weekend, settings.holidays);
    const roles = new Map(catalogue.roles.map((r) => [r.id, r])), held = Map.groupBy(assignments.filter((a) => a.planId === planId), (a) => `${a.teamId} ${a.roleId}`);
    const lines = (await getLines(tx, planId)).filter((l) => l.status !== 'Cancelled');
    const used = new Set(catalogue.teams.flatMap((t) => t.roles.map((r) => r.roleId))), missing = catalogue.roles.filter((r) => !r.capabilityId && used.has(r.id)).length;
    if (missing) unsetRoles.set(planId, missing);
    for (const team of catalogue.teams) {
      const load = lines.flatMap((l) => l.teams.filter((t) => t.teamId === team.id).map((t) => span(l.startDate, l.endDate, Number(t.allocation))));
      for (const { roleId, quantity } of team.roles) {
        const role = roles.get(roleId)!, spot = { teamId: team.organisationTeamId, capabilityId: role.capabilityId };
        if (!wanted(spot)) continue;
        const open = unfilled(needsOf(load, Number(quantity)), (held.get(`${team.id} ${roleId}`) ?? []).map((a) => presence(a, people.get(a.personId)!, a.allocation / 100)))
          .map((g) => ({ ...g, from: Math.max(g.from, first), to: Math.min(g.to, last) })).filter((g) => g.from <= g.to && calendar.count(g.from, g.to) > 0);
        if (!open.length) continue;
        const figures = periods.map((p) => ({ ...none(), needed: gapDays(calendar, open, toDay(p.from), toDay(p.to)) }));
        gaps.push({ ...spot, figures, place: { planId, plan: plans.get(planId)!, team: team.name, role: role.name, grade: role.grade, capability: role.capability, organisationTeam: unitNames.get(team.organisationTeamId ?? '') ?? '', from: toIso(open[0]!.from), to: toIso(open.at(-1)!.to), places: round(Math.max(...open.map((g) => g.value))), days: round(sum(figures).needed) } });
      }
    }
  }
  return { view, units, unitNames, capabilities, capabilityNames, directoryPeople, plans, members, bookings, coming, comingUntil, gaps, countsPlaces, unset, unsetRoles, empty };
}
type Gathered = Awaited<ReturnType<typeof gather>>;
const teamsInWords = (teams: CapacityDay['teams'], names: Map<string, string>) => teams.flatMap((t) => (t.teamId ? [names.get(t.teamId) ?? 'Deleted team'] : [])).join(', ');

const areaOf = (units: UnitView[]) => { const parents = new Map(units.map((u) => [u.id, u.parentId])); return (teamId: string | null) => (teamId ? parents.get(teamId) ?? null : null); };
/** The part of a row's key that a figure falls under. */
const partOf = (split: Split, area: ReturnType<typeof areaOf>) => (s: Spot) => `${split}:${(split === 'capability' ? s.capabilityId : split === 'team' ? s.teamId : area(s.teamId)) ?? 'none'}`;

function rowsOf(g: Gathered, split: Split): AvailabilityRow[] {
  const area = areaOf(g.units), then: Split = split === 'capability' ? 'team' : 'capability';
  const order = new Map([...g.capabilities.map((c) => `capability:${c.id}`), ...g.units.map((u) => `${u.kind}:${u.id}`)].map((k, i) => [k, i]));
  const nameOf = (part: string) => { const [kind, id] = part.split(':') as [Split, string]; return id === 'none' ? { capability: 'Not set', team: 'Not in a team', area: 'Not in an area' }[kind] : (kind === 'capability' ? g.capabilityNames.get(id) : g.unitNames.get(id)) ?? 'Deleted team'; };
  const build = (members: Member[], gaps: Gap[], by: Split, under: string): AvailabilityRow[] => {
    const part = partOf(by, area), [people, open] = [Map.groupBy(members, part), Map.groupBy(gaps, part)];
    return [...new Set([...people.keys(), ...open.keys()])].sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) || 0).map((key) => {
      const [mine, missing] = [people.get(key) ?? [], open.get(key) ?? []], figures = g.empty();
      for (const { figures: f } of [...mine, ...missing]) f.forEach((x, i) => add(figures[i]!, x));
      const id = key.split(':')[1]!, full = `${under}${key}`;
      return { key: full, name: nameOf(key), detail: by === 'team' ? g.unitNames.get(area(id) ?? '') ?? '' : by === 'capability' && g.capabilities.find((c) => c.id === id)?.retired ? 'Retired' : '', people: new Set(mine.map((m) => m.person.id)).size, figures: figures.map(rounded), total: rounded(sum(figures)), children: under ? [] : build(mine, missing, then, `${full}/`) };
    });
  };
  return build(g.members, g.gaps, split, '');
}
/** One line for each person, whichever teams their days are in. */
const membersOf = (g: Gathered, members: Member[]): AvailabilityMember[] => [...Map.groupBy(members, (m) => m.person.id).values()].map((all) => {
  const { person, capabilityId } = all[0]!;
  return { id: person.id, name: person.name, capability: g.capabilityNames.get(capabilityId ?? '') ?? '', teams: teamsInWords(all.map((m) => ({ teamId: m.teamId, share: 0 })), g.unitNames), ...rounded(sum(all.flatMap((m) => m.figures))), bookings: g.bookings.get(person.id)! };
});

export const availabilityView = (db: Db, filter: AvailabilityFilter, today: string, directory: boolean, everything = false): Promise<AvailabilityView> => snapshot(db, async (tx) => {
  const g = await gather(tx, filter, today, directory), rows = rowsOf(g, filter.split ?? 'capability'), figures = g.empty();
  for (const { figures: f } of [...g.members, ...g.gaps]) f.forEach((x, i) => add(figures[i]!, x));
  const committed = new Set((await countedPlans(tx)).keys()), all = await getPlanNames(tx), members = membersOf(g, g.members);
  return {
    ...g.view, rows, figures: figures.map(rounded), total: rounded(sum(figures)), people: members.length, overbooked: members.filter((m) => m.over > 0.005).length, coming: g.coming, comingUntil: g.comingUntil,
    places: g.gaps.map((x) => x.place).sort((a, b) => a.from.localeCompare(b.from) || b.days - a.days), countsPlaces: g.countsPlaces,
    unset: { people: g.unset.size, roles: [...g.unsetRoles.values()].reduce((a, b) => a + b, 0), plans: [...g.unsetRoles.keys()].map((id) => ({ id, name: g.plans.get(id)! })) },
    capabilities: g.capabilities, facets: await facetsOf(tx, g.directoryPeople, directory), countries: await countryChoices(tx),
    plans: all.filter((p) => !committed.has(p.id)), counted: filter.only ? filter.only.filter((id) => g.plans.has(id)).length : g.plans.size, included: all.filter((p) => g.plans.has(p.id)), ...(everything && { members }),
  };
});
/** The people and places behind one figure. */
export const explainAvailability = (db: Db, { row, shownFrom, shownTo, ...filter }: AvailabilityQuestion, today: string, directory: boolean): Promise<AvailabilityAnswer> => snapshot(db, async (tx) => {
  const g = await gather(tx, { ...filter, by: undefined }, today, directory, { from: shownFrom, to: shownTo }), area = areaOf(g.units), parts = row?.split('/') ?? [];
  const inRow = (s: Spot) => parts.every((p) => partOf(p.split(':')[0] as Split, area)(s) === p);
  const [members, gaps] = [g.members.filter(inRow), g.gaps.filter(inRow)];
  return {
    people: membersOf(g, members).filter((m) => m.available > 0.00005).sort((a, b) => b.free - a.free || a.name.localeCompare(b.name)),
    places: gaps.map((x) => x.place).sort((a, b) => b.days - a.days), total: rounded(sum([...members, ...gaps].flatMap((x) => x.figures))),
  };
});
