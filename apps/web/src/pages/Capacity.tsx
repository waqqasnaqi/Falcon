import { Fragment, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import { canAccess, hasPermission, type CapacityAnswer, type CapacityFilter, type CapacityRow, type CapacityView, type PeriodView, type CapabilityOption, type Choice, type UnitView } from '@falcon/shared';
import { get, refresh, toQuery } from '../api.ts';
import { FilterBar, type FilterField } from '../components/FilterBar.tsx';
import { NameCell, PeriodGrid, periodLabel } from '../components/PeriodGrid.tsx';
import { Dialog, Empty, ExportButton, Failed, Field, Form, Loading, saveChanges, useNotify } from '../components/ui.tsx';
import { dateRange, dayCount, plural } from '../format.ts';
import { useAccess } from '../session.ts';

/** The filters every capacity page shares. */
export const periodFields = (pis: CapacityView['pis'], by: CapacityView['by']): FilterField[] => [
  { key: 'by', label: 'View by', all: `Auto (${by})`, view: true, options: [{ value: 'day', label: 'Day' }, { value: 'sprint', label: 'Sprint' }, { value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }] },
  ...(pis.length ? [{ key: 'pi', label: 'PI', all: 'Any', options: pis.map((p) => ({ value: p.id, label: p.name })) }] : []),
  { key: 'dates', label: 'Dates', type: 'dates' }];
export const unitFields = (units: UnitView[], more = false): FilterField[] => (['team', 'area', 'portfolio'] as const).flatMap((kind) => { const options = units.filter((u) => u.kind === kind); return options.length ? [{ key: kind, label: { team: 'Team', area: 'Area', portfolio: 'Portfolio' }[kind], many: true, more: more && kind !== 'team', options: options.map((u) => ({ value: u.id, label: u.name })) }] : []; });
/** Nothing to choose from until someone adds a country. */
export const countryField = (countries: Choice[], more = false): FilterField[] => (countries.length ? [{ key: 'country', label: 'Country', many: true, more, options: [...countries.map((c) => ({ value: c.id, label: c.name })), { value: 'none', label: 'No country' }] }] : []);
export const capabilityField = (capabilities: CapabilityOption[]): FilterField[] => (capabilities.length ? [{ key: 'capability', label: 'Capability', many: true, options: [...capabilities.map((c) => ({ value: c.id, label: c.name })), { value: 'none', label: 'Not set' }] }] : []);
/** What a capability can be set to. A retired one is offered only where it is already used. */
export const CapabilityOptions = ({ all, now }: { all: CapabilityOption[]; now?: string | null }) => <><option value="">Not set</option>{all.filter((c) => !c.retired || c.id === now).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</>;

type Cell = { row: CapacityRow; path: string[]; period: PeriodView };

export function Capacity() {
  const access = useAccess();
  const filter = useSearch({ from: '/capacity/days' });
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['capacity', query], queryFn: () => get<CapacityView>(`/capacity/days?${query}`), placeholderData: keepPreviousData });
  /** Rows switched from their usual state. Teams start closed, unless a filter picked out people. */
  const [switched, setSwitched] = useState<ReadonlySet<string>>(new Set());
  const [cell, setCell] = useState<Cell>();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { periods, rows, available, lost, people, total, facets, from, to } = view.data;
  const searching = !!(filter.q || filter.show || filter.min || filter.max);
  const isOpen = (r: CapacityRow) => switched.has(r.key) !== (r.kind !== 'team' && r.kind !== 'none' ? true : searching);
  const toggle = (key: string) => { const next = new Set(switched); if (!next.delete(key)) next.add(key); setSwitched(next); };
  const show = (r: CapacityRow, depth: number, path: string[]) => {
    const open = isOpen(r), person = r.kind === 'person';
    return (
      <Fragment key={r.key}>
        <tr>
          <NameCell className="h-9" ><div className="flex items-baseline justify-between gap-2" style={{ paddingLeft: 24 + depth * 14 }}>
            {person ? <span className="truncate">{r.name}</span> : <button type="button" aria-expanded={open} onClick={() => toggle(r.key)} className={`min-w-0 truncate rounded-[4px] py-1 text-left font-medium ${r.kind === 'none' ? 'text-quiet' : 'text-slate'}`}>{r.name}</button>}
            {!person && <span className="shrink-0 text-[13px] text-quiet">{r.people}</span>}</div></NameCell>
          {r.available.map((v, i) => <td key={i} className={`border-b border-l border-line p-0 text-right ${person ? '' : 'font-medium'}`}>
            <button type="button" onClick={() => setCell({ row: r, path, period: periods[i]! })} aria-label={`${r.name}, ${periodLabel(periods[i]!)}: ${dayCount(v)} days${r.adjusted?.[i] ? ', changed for this sprint' : ''}`} className={`relative block h-9 w-full px-2 text-right hover:bg-raised ${v ? '' : 'text-quiet'}`}>
              {dayCount(v)}{r.adjusted?.[i] && <span aria-hidden className="absolute top-0 right-0 border-t-7 border-l-7 border-t-slate border-l-transparent" />}</button></td>)}
          <td className={`border-b border-l border-line px-2 text-right ${person ? '' : 'font-medium'}`}>{dayCount(r.total)}</td>
        </tr>
        {open && r.children.map((c) => show(c, depth + 1, [...path, r.name]))}
      </Fragment>);
  };
  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-6 pt-5">
        <div className="min-w-0 max-sm:flex-1"><h1>Team capacity</h1>
          <p className="max-w-[75ch] text-quiet">{people ? <><strong className="font-semibold text-ink">{dayCount(total.available)} days</strong> from {plural(people, 'person', 'people')}, {dateRange(from, to)}. Leave takes {dayCount(total.leave)} and holidays {dayCount(total.holidays)}.</> : dateRange(from, to)}{view.data.shortened && <span className="text-warn"> {view.data.shortened}</span>}</p></div>
        <ExportButton path={`/capacity/days?${query}`} />
      </div>
      <div className="px-6 pt-3 pb-4"><FilterBar filter={filter} fields={[...periodFields(view.data.pis, view.data.by), ...unitFields(view.data.units, true), { key: 'q', label: 'Person', type: 'search' },
        { key: 'show', label: 'Show', all: 'Everyone', options: [{ value: 'away', label: 'With leave' }, { value: 'adjusted', label: 'Changed for a sprint' }] },
        { key: 'type', label: 'Type', many: true, more: true, options: facets.types.map((t) => ({ value: t.id, label: t.name })) }, ...(facets.locations.length ? [{ key: 'location', label: 'Location', many: true, more: true, options: facets.locations }] : []),
        ...countryField(view.data.countries, true),
        { key: 'min', label: 'At least (days)', type: 'number', more: true }, { key: 'max', label: 'At most (days)', type: 'number', more: true }]} /></div>
      {!rows.length ? <div className="border-t border-line bg-surface px-6"><Empty title={query ? 'Nothing matches these filters' : 'No capacity yet'}>{query ? 'Change or clear the filters to see more.' : canAccess(access, 'capacity.setup') ? <>Capacity comes from the people directory. Add people there, then <Link to="/capacity/teams" className="text-slate underline">put them in teams</Link>.</> : 'It appears here once people are in the directory.'}</Empty></div> : (
        <PeriodGrid label="Team capacity by period" first="Team and person" periods={periods} stale={view.isPlaceholderData} total
          foot={<tr>{[<th key="t" scope="row" className="sticky bottom-0 left-0 z-20 border-t border-line bg-surface py-2 pl-6 text-left font-semibold">Total</th>, ...available.map((v, i) => <td key={i} className="sticky bottom-0 z-10 border-t border-l border-line bg-surface px-2 text-right font-semibold">{dayCount(v)}</td>), <td key="all" className="sticky bottom-0 z-10 border-t border-l border-line bg-surface px-2 text-right font-semibold">{dayCount(total.available)}</td>]}</tr>}>
          <ChartRow periods={periods} available={available} lost={lost} />
          {rows.map((r) => show(r, 0, []))}
        </PeriodGrid>)}
      {cell && <Explain {...cell} filter={filter} onClose={() => setCell(undefined)} />}
    </main>
  );
}

/** Drawn in the same columns as the figures below it, so it needs no axis of its own. */
function ChartRow({ periods, available, lost }: { periods: PeriodView[]; available: number[]; lost: number[] }) {
  const most = Math.max(...available.map((v, i) => v + lost[i]!), 1);
  const height = (v: number) => `${(v / most) * 72}px`;
  return (
    <tr>
      <NameCell className="h-[92px] pl-6"><span className="grid gap-1 text-[13px] text-quiet"><span className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-[2px] bg-leave" />Lost to leave</span><span className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-[2px] bg-have" />Available</span></span></NameCell>
      {periods.map((p, i) => <td key={p.key} className="group relative h-[92px] border-b border-l border-line p-0 align-bottom">
        <span className="sr-only">{dayCount(available[i]!)} days available, {dayCount(lost[i]!)} lost to leave</span>
        <span aria-hidden className="grow-up mx-auto flex w-6 flex-col gap-0.5">
          {lost[i]! > 0 && <span className="rounded-t-[4px] bg-leave" style={{ height: height(lost[i]!) }} />}
          {available[i]! > 0 && <span className={`bg-have ${lost[i]! > 0 ? '' : 'rounded-t-[4px]'}`} style={{ height: height(available[i]!) }} />}
        </span>
        <span aria-hidden className={`pointer-events-none absolute top-1 z-30 hidden w-max rounded-[5px] border border-line bg-surface px-2.5 py-1.5 text-[13px] shadow-panel group-hover:block ${i > periods.length - 3 && i > 1 ? 'right-1' : 'left-1'}`}>
          <strong className="block font-semibold">{periodLabel(p)}</strong>{dayCount(available[i]!)} available<br />{dayCount(lost[i]!)} lost to leave</span>
      </td>)}
      <td className="border-b border-l border-line" />
    </tr>
  );
}

/** Everyone counted in a row. */
const idsIn = (r: CapacityRow): string[] => (r.kind === 'person' ? [r.id!] : r.children.flatMap(idsIn));
/** How a figure was reached, and for a person in a sprint, the place to change it. */
function Explain({ row, path, period, filter, onClose }: Cell & { filter: CapacityFilter; onClose: () => void }) {
  const access = useAccess();
  const notify = useNotify();
  const [chosen, setChosen] = useState<{ id: string; name: string } | undefined>(row.kind === 'person' ? { id: row.id!, name: row.name } : undefined);
  // For a person, the row belongs to one team; the key carries which.
  const unit = row.kind === 'person' ? row.key.split(':')[0] || 'none' : row.id ?? 'none';
  const question = toQuery({ ...filter, by: undefined, pi: undefined, from: period.from, to: period.to, unit, person: chosen?.id });
  const answer = useQuery({ queryKey: ['capacity-explain', question], queryFn: () => get<CapacityAnswer>(`/capacity/explain?${question}`) });
  const person = chosen && answer.data?.people[0];
  // Some filters look at all the dates shown, such as who has leave, so the row decides who belongs and not this one period.
  const counted = new Set(idsIn(row)), people = answer.data?.people.filter((p) => counted.has(p.id)) ?? [];
  const canChange = !!period.sprint && canAccess(access, 'capacity.pi', 'write') && hasPermission(access, 'override-capacity');
  const now = answer.data?.override;
  return (
    <Dialog side title={chosen?.name ?? row.name} description={`${[...path.slice(-1), periodLabel(period)].join(', ')}, ${dateRange(period.from, period.to)}`} onClose={onClose}>
      {answer.isPending ? <Loading /> : answer.error ? <Failed error={answer.error} retry={answer.refetch} /> : !chosen ? (
        <table className="table"><thead><tr><th>Person</th><th className="num">Working days</th><th className="num">Holidays</th><th className="num">Leave</th><th className="num">Available</th></tr></thead>
          <tbody>{people.map((p) => <tr key={p.id}><td><button type="button" className="text-left text-slate underline underline-offset-3" onClick={() => setChosen(p)}>{p.name}</button></td><td className="num">{p.working}</td><td className="num">{p.holidays}</td><td className="num">{p.leave}</td><td className="num font-medium">{dayCount(p.available, 2)}</td></tr>)}</tbody>
          <tfoot><tr className="font-semibold"><td>Total</td><td /><td /><td /><td className="num">{dayCount(people.reduce((n, p) => n + p.available, 0), 2)}</td></tr></tfoot></table>
      ) : <div className="grid gap-7">
        {row.kind !== 'person' && <button type="button" className="justify-self-start text-slate underline underline-offset-3" onClick={() => setChosen(undefined)}>Back to {row.name}</button>}
        {!person && <p className="text-quiet">Not working here in this period.</p>}
        {person?.segments.map((s) => {
          const share = s.teams.reduce((n, t) => n + t.share, 0);
          const line = (label: string, value: string, quiet = false) => <div className={`flex justify-between gap-4 border-b border-line py-1.5 ${quiet ? 'text-quiet' : ''}`}><dt>{label}</dt><dd>{value}</dd></div>;
          return <section key={s.from}>
            {person.segments.length > 1 && <h2 className="mb-1">{dateRange(s.from, s.to)}</h2>}
            <dl>
              {line('Working days', String(s.working))}{line('Holidays', s.holidays ? `−${s.holidays}` : '0', !s.holidays)}{line('Leave', s.leave ? `−${s.leave}` : '0', !s.leave)}
              {line('Active capacity', `× ${s.active}%`, s.active === 100)}{s.adjustment !== 0 && line('Days added or taken away', `${s.adjustment > 0 ? '+' : '−'}${dayCount(Math.abs(s.adjustment), 2)}`)}
              {s.allocation !== 100 && line('Allocation for this sprint', `× ${s.allocation}%`)}{line(s.teams.map((t) => t.name).join(' and '), `× ${dayCount(share, 2)}%`, share === 100)}
              <div className="flex justify-between gap-4 py-2 font-semibold"><dt>Available days</dt><dd>{dayCount(s.available, 2)}</dd></div>
            </dl></section>;
        })}
        {period.sprint?.closed && <p className="text-quiet">This PI is closed, so these are the figures kept when it closed.</p>}
        {canChange && !period.sprint!.closed && <section key={`${chosen.id} ${JSON.stringify(now)}`}>
          <h2>Change {chosen.name} for {period.label}</h2><p className="mb-3 text-quiet">This applies to the whole sprint, across all their teams.</p>
          <Form submit="Save change" action={async ({ allocation, adjustment, reason }) => {
            await saveChanges(`/capacity/pis/${period.sprint!.piId}/sprints/${period.sprint!.id}/people/${chosen.id}`, { allocation: now?.allocation ?? null, adjustment: now?.adjustment ?? null }, { allocation, adjustment }, { reason });
            await refresh(); notify({ message: 'Capacity changed' });
          }}>
            <div className="grid grid-cols-2 gap-4"><Field label="Allocation (%)" name="allocation" inputMode="decimal" placeholder="100" defaultValue={now?.allocation ?? ''} /><Field label="Extra days" name="adjustment" inputMode="text" placeholder="0" defaultValue={now?.adjustment ?? ''} hint="Such as 1 or -0.5" /></div>
            <Field label="Reason" name="reason" defaultValue={now?.reason} hint="Clear both figures to undo a change." />
          </Form></section>}
      </div>}
    </Dialog>
  );
}
