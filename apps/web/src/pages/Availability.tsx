import { Fragment, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { canAccess, type AvailabilityAnswer, type AvailabilityFigures, type AvailabilityFilter, type AvailabilityRow, type AvailabilityView, type BookingView, type ComingFree, type UnfilledPlace } from '@falcon/shared';
import { get, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { NameCell, PeriodGrid, periodLabel } from '../components/PeriodGrid.tsx';
import { Dialog, Empty, ExportButton, Failed, Loading, Segments, TableBox } from '../components/ui.tsx';
import { date, dateRange, dayCount, plural } from '../format.ts';
import { useAccess } from '../session.ts';
import { capabilityField, countryField, unitFields } from './Capacity.tsx';

const link = 'text-slate underline underline-offset-3';
/** Differences this small come from rounding. */
const TINY = 0.005;
const Resourcing = ({ plan }: { plan: { planId: string; plan: string } }) => <Link to="/plans/$plan/resourcing" params={{ plan: plan.planId }} className={link}>{plan.plan}</Link>;
const withCount = (name: string, n: number) => `${name} (${n})`;
const placeInTeam = (b: BookingView) => `${b.role} in ${b.team}`;

type Asked = { row?: AvailabilityRow; title: string; from: string; to: string; when: string };

export function Availability() {
  const access = useAccess();
  const filter = useSearch({ from: '/capacity/availability' });
  const navigate = useNavigate();
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['availability', query], queryFn: () => get<AvailabilityView>(`/capacity/availability?${query}`), placeholderData: keepPreviousData });
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const [asked, setAsked] = useState<Asked>();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { periods, rows, figures, total, people, overbooked, coming, comingUntil, places, countsPlaces, unset, facets, from, to, counted, by } = view.data;
  const tab = filter.view ?? 'figures', split = filter.split ?? 'capability', whole = dateRange(from, to);
  const toggle = (key: string) => { const next = new Set(shown); if (!next.delete(key)) next.add(key); setShown(next); };
  const opensPeople = canAccess(access, 'people.directory'), opensRoles = canAccess(access, 'plan.rates');
  const notSet = [unset.people > 0 && plural(unset.people, 'person', 'people'), unset.roles > 0 && plural(unset.roles, 'role')].filter(Boolean).join(' and ');
  const one = unset.people + unset.roles === 1;

  /** The four totals, then what is free in each period. Every figure opens the people and places behind it. */
  const cells = (f: AvailabilityFigures[], all: AvailabilityFigures, title: string, row?: AvailabilityRow, strong = false) => {
    const ask = (when: string, first: string, last: string) => () => setAsked({ row, title, from: first, to: last, when });
    const short = (x: AvailabilityFigures) => x.needed - x.free > TINY;
    const sum = (label: string, value: number, extra?: ReactNode, tone = '') => <td key={label} className="border-b border-line p-0">
      <button type="button" onClick={ask(whole, from, to)} className={`relative block h-12 w-full px-2 text-right leading-tight hover:bg-raised ${strong ? 'font-semibold' : ''} ${tone || (value ? '' : 'text-quiet')}`}><span className="sr-only">{title}, {label}: </span>{dayCount(value)}{extra}</button></td>;
    return <>
      {sum('Available', all.available)}
      {sum('Allocated', all.allocated, all.over > TINY && <span className="block text-[12px] font-normal text-bad">{dayCount(all.over)} over</span>)}
      {sum('Free', all.free, undefined, 'font-semibold')}
      {countsPlaces ? sum('Still needed', all.needed, undefined, short(all) ? 'font-semibold text-bad' : '') : <td className="border-b border-line px-2 text-right text-quiet">Left out</td>}
      {f.map((x, i) => { const p = periods[i]!, name = by === 'week' ? `week of ${periodLabel(p)}` : periodLabel(p); return <td key={p.key} className="border-b border-l border-line p-0">
        <button type="button" onClick={ask(by === 'day' || by === 'week' ? dateRange(p.from, p.to) : `${name}, ${dateRange(p.from, p.to)}`, p.from, p.to)} className="relative block h-12 w-full px-2 pb-1 text-right leading-tight whitespace-nowrap hover:bg-raised">
          <span className="sr-only">{title}, {name}: </span>
          <span className={`block ${x.free > TINY ? strong ? 'font-semibold' : 'font-medium' : 'text-quiet'}`}>{dayCount(x.free)} free</span>
          <span className={`block text-[12px] ${short(x) ? 'font-semibold text-bad' : 'text-quiet'}`}>{x.needed > TINY ? `${dayCount(x.needed)} needed` : '\u00a0'}</span>
          {x.available > TINY && <span aria-hidden className="absolute inset-x-2 bottom-1 h-[3px] overflow-hidden rounded-full bg-line"><span className="block h-full bg-have" style={{ width: `${(x.allocated / x.available) * 100}%` }} /></span>}
        </button></td>; })}
    </>;
  };
  const show = (r: AvailabilityRow, parent?: AvailabilityRow) => {
    const open = shown.has(r.key), title = parent ? `${parent.name}, ${r.name}` : r.name;
    const name = <><span className={`block truncate ${parent ? '' : `font-medium ${r.children.length ? 'text-slate' : ''}`}`}>{r.name}</span><span className="block truncate text-[13px] text-quiet">{[r.people ? plural(r.people, 'person', 'people') : 'nobody', r.detail].filter(Boolean).join(', ')}</span></>;
    return <Fragment key={r.key}>
      <tr><NameCell className={`h-12 leading-tight ${parent ? 'pl-10' : 'pl-6'}`}>{r.children.length ? <button type="button" aria-expanded={open} onClick={() => toggle(r.key)} className="block w-full rounded-[4px] py-1 text-left leading-tight">{name}</button> : name}</NameCell>{cells(r.figures, r.total, title, r)}</tr>
      {open && r.children.map((c) => show(c, r))}
    </Fragment>;
  };
  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-6 pt-5">
        <div className="min-w-0 max-sm:flex-1"><h1>Availability</h1>
          <p className="max-w-[110ch] text-quiet">{people ? <><strong className="font-semibold text-ink">{dayCount(total.free)} of {dayCount(total.available)} days are free</strong> across {plural(people, 'person', 'people')}, {whole}. {plural(counted, filter.plan ? 'plan' : 'Committed plan')} {counted === 1 ? 'has' : 'have'} booked {dayCount(total.allocated)}{countsPlaces && ` and still ${counted === 1 ? 'needs' : 'need'} ${dayCount(total.needed)}`}.</> : whole}
            {overbooked > 0 && <> <strong className="font-semibold text-bad">{plural(overbooked, 'person is', 'people are')} overbooked</strong> by {dayCount(total.over)} days.</>}{view.data.shortened && <span className="text-warn"> {view.data.shortened}</span>}</p></div>
        <ExportButton path={`/capacity/availability?${query}`} />
      </div>
      <div className="grid justify-items-start gap-3 px-6 pt-3 pb-4">
        <Segments label="Show" value={tab} options={[['figures', 'Days'], ['coming', withCount('Coming free', coming.length)], ['places', countsPlaces ? withCount('Open places', places.length) : 'Open places']]} onChange={(v) => void navigate({ to: '/capacity/availability', search: { ...filter, view: v === 'figures' ? undefined : v } })} />
        <FilterBar filter={filter} keep={['view', 'split']} fields={[
          ...(tab === 'figures' ? [{ key: 'split', label: 'Group by', all: 'Capability', view: true, options: [{ value: 'area', label: 'Area' }, { value: 'team', label: 'Team' }] }] : []),
          ...(tab === 'figures' ? [{ key: 'by', label: 'View by', all: 'Month', view: true, options: [{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'quarter', label: 'Quarter' }] }] : []), { key: 'dates', label: 'Dates', type: 'dates' }, ...unitFields(view.data.units, true), ...capabilityField(view.data.capabilities),
          ...(view.data.included.length > 1 || filter.only ? [{ key: 'only', label: 'Plans', all: 'All that count', many: true, options: view.data.included.map((p) => ({ value: p.id, label: p.name })) }] : []),
          ...(view.data.plans.length ? [{ key: 'plan', label: 'Try adding a plan', all: 'Committed only', options: view.data.plans.map((p) => ({ value: p.id, label: p.name })) }] : []),
          { key: 'q', label: 'Person', type: 'search', more: true }, { key: 'type', label: 'Type', many: true, more: true, options: facets.types.map((t) => ({ value: t.id, label: t.name })) },
          ...(facets.locations.length ? [{ key: 'location', label: 'Location', many: true, more: true, options: facets.locations }] : []), ...countryField(view.data.countries, true)]} />
      </div>
      {(notSet || filter.only || !countsPlaces || !counted) && <div className="grid gap-1 border-t border-line bg-surface px-6 py-3">
        {!counted && <p>{filter.only ? 'None of the chosen plans is Committed, so there is nothing to show for them.' : 'No plan is Committed yet, so nobody counts as allocated. Commit a plan, or try adding one above.'}</p>}
        {notSet && <p><strong className="font-semibold text-warn">{notSet} {one ? 'has' : 'have'} no capability</strong>, and {one ? 'is' : 'are'} counted under Not set.{unset.people > 0 && opensPeople && <> <Link to="/people" search={{ capability: ['none'] }} className={link}>Choose for people</Link>.</>}
          {unset.plans.length > 0 && opensRoles && <> Choose for the roles in {unset.plans.map((p, i) => <Fragment key={p.id}>{i > 0 && (i === unset.plans.length - 1 ? ' and ' : ', ')}<Link to="/plans/$plan/teams" params={{ plan: p.id }} className={link}>{p.name}</Link></Fragment>)}.</>}</p>}
        {filter.only && counted > 0 && <p className="text-quiet">Only people in the chosen plans are shown. All their work counts, so what is free is really free.</p>}
        {!countsPlaces && <p className="text-quiet">Days still needed are left out while you filter by person, because an open place has nobody to match.</p>}</div>}
      <div className={`flex min-h-0 flex-1 flex-col ${view.isPlaceholderData ? 'stale' : ''}`}>
        {tab === 'coming' ? <Coming list={coming} until={comingUntil} narrowed={!!query} /> : tab === 'places' ? <Places list={places} counted={countsPlaces} />
          : !rows.length ? <div className="border-t border-line bg-surface px-6"><Empty title={query ? 'Nothing matches these filters' : 'No capacity yet'}>{query ? 'Change or clear the filters to see more.' : 'Add people to the directory and put them in teams. Then you can see here who is free.'}</Empty></div> : (
          <PeriodGrid label="Availability by period" first={split === 'capability' ? 'Capability and team' : split === 'area' ? 'Area and capability' : 'Team and capability'} columns={['Available', 'Allocated', 'Free', 'Still needed']} periods={periods} stale={false}>
            <tr><NameCell className="h-12 pl-6 font-semibold">Everyone shown</NameCell>{cells(figures, total, 'Everyone shown', undefined, true)}</tr>
            {rows.map((r) => show(r))}
          </PeriodGrid>)}
      </div>
      {asked && <Behind asked={asked} shown={{ from, to }} filter={filter} onClose={() => setAsked(undefined)} />}
    </main>
  );
}

const Lists = ({ children }: { children: ReactNode }) => <div className="overflow-y-auto border-t border-line px-6 py-5">{children}</div>;
function Coming({ list, until, narrowed }: { list: ComingFree[]; until: string; narrowed: boolean }) {
  if (!list.length) return <Lists><Empty title={`Nobody comes free by ${date(until)}`}>{narrowed ? 'Change the filters or choose later dates to see more.' : 'Choose later dates to look further ahead.'}</Empty></Lists>;
  return <Lists><p className="mb-3 max-w-[90ch] text-quiet">People whose work in a plan ends by {date(until)} and leaves them with more free time, soonest first.</p>
    <TableBox label="People coming free"><thead><tr><th>Free from</th><th>Person</th><th>Capability</th><th className="num">Time free</th><th>What ends</th><th>Booked next</th></tr></thead>
      <tbody>{list.map((x) => <tr key={`${x.personId} ${x.date}`}><td className="font-medium whitespace-nowrap">{date(x.date)}</td><td className="font-medium">{x.name}<span className="block text-[13px] font-normal text-quiet">{x.teams || 'Not in a team'}</span></td><td>{x.capability || <span className="text-quiet">Not set</span>}</td><td className="num font-medium">{dayCount(x.share)}%</td>
        <td>{x.ending.map((b, i) => <div key={i}><Resourcing plan={b} /><span className="text-quiet">, {placeInTeam(b)}, {dayCount(b.allocation)}%</span></div>)}</td>
        <td>{x.next ? <><Resourcing plan={x.next} /><span className="text-quiet"> from {date(x.next.startDate)}, {dayCount(x.next.allocation)}%</span></> : <span className="text-quiet">Nothing booked</span>}</td></tr>)}</tbody></TableBox></Lists>;
}
function Places({ list, counted }: { list: UnfilledPlace[]; counted: boolean }) {
  if (!list.length) return <Lists><Empty title={counted ? 'No open places' : 'Open places are left out'}>{counted ? 'Every place that the plans need in this period has someone.' : 'An open place has nobody to match, so clear the filters about people to see them.'}</Empty></Lists>;
  return <Lists><p className="mb-3 max-w-[90ch] text-quiet">Places in plans that nobody is assigned to. If someone already does this work, assign them, or they look free.</p><PlacesTable list={list} /></Lists>;
}
const PlacesTable = ({ list }: { list: UnfilledPlace[] }) =>
  <TableBox label="Open places"><thead><tr><th>Plan</th><th>Role</th><th>Capability</th><th>When</th><th className="num">Places</th><th className="num">Days needed</th></tr></thead>
    <tbody>{list.map((x) => <tr key={`${x.planId} ${x.team} ${x.role} ${x.grade}`}><td className="font-medium"><Resourcing plan={x} /></td><td>{x.role}, grade {x.grade}<span className="block text-[13px] text-quiet">{x.team}{x.organisationTeam && x.organisationTeam !== x.team && ` for ${x.organisationTeam}`}</span></td><td>{x.capability || <span className="text-quiet">Not set</span>}</td><td className="whitespace-nowrap">{dateRange(x.from, x.to)}</td><td className="num">{dayCount(x.places, 2)}</td><td className="num font-medium">{dayCount(x.days)}</td></tr>)}</tbody></TableBox>;

/** The people and open places behind a figure. */
function Behind({ asked: { row, title, from, to, when }, shown, filter, onClose }: { asked: Asked; shown: { from: string; to: string }; filter: AvailabilityFilter; onClose: () => void }) {
  const question = toQuery({ ...filter, by: undefined, dates: undefined, split: undefined, view: undefined, from, to, shownFrom: shown.from, shownTo: shown.to, row: row?.key });
  const answer = useQuery({ queryKey: ['availability-explain', question], queryFn: () => get<AvailabilityAnswer>(`/capacity/availability/explain?${question}`) });
  return (
    <Dialog side title={title} description={when} onClose={onClose}>
      {answer.isPending ? <Loading /> : answer.error ? <Failed error={answer.error} retry={answer.refetch} /> : <div className="grid gap-8 *:min-w-0">
        <section><h2 className="mb-1">{plural(answer.data.people.length, 'person', 'people')}, {dayCount(answer.data.total.free)} days free</h2>
          {answer.data.people.length > 0 && <TableBox label="People"><thead><tr><th>Person</th><th className="num">Available</th><th className="num">Allocated</th><th className="num">Free</th></tr></thead>
            <tbody>{answer.data.people.map((p) => <tr key={p.id}><td><span className="font-medium">{p.name}</span><span className="block text-[13px] text-quiet">{[p.capability || 'No capability', p.teams].filter(Boolean).join(', ')}</span>
              {p.bookings.map((b, i) => <span key={i} className="block text-[13px]"><Resourcing plan={b} /><span className="text-quiet">, {dayCount(b.allocation)}%, {b.startDate > from ? dateRange(b.startDate, b.endDate) : `until ${date(b.endDate)}`}</span></span>)}</td>
              <td className="num">{dayCount(p.available)}</td><td className="num">{dayCount(p.allocated)}{p.over > TINY && <span className="block text-[13px] whitespace-nowrap text-bad">{dayCount(p.over)} over</span>}</td><td className={`num ${p.free > TINY ? 'font-semibold' : 'text-quiet'}`}>{dayCount(p.free)}</td></tr>)}</tbody>
            <tfoot><tr className="font-semibold"><td>Total</td><td className="num">{dayCount(answer.data.total.available)}</td><td className="num">{dayCount(answer.data.total.allocated)}</td><td className="num">{dayCount(answer.data.total.free)}</td></tr></tfoot></TableBox>}</section>
        {answer.data.places.length > 0 && <section><h2 className="mb-1">{dayCount(answer.data.total.needed)} days still needed</h2><PlacesTable list={answer.data.places} /></section>}
      </div>}
    </Dialog>
  );
}
