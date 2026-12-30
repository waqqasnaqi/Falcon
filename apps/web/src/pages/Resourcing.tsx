import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useParams, useSearch } from '@tanstack/react-router';
import { canAccess, type AssignedPerson, type Candidate, type PlaceView, type ResourcingView } from '@falcon/shared';
import { api, get, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { BarRow, NameCell, PeriodGrid, VIEW_BY } from '../components/PeriodGrid.tsx';
import { Button, Confirm, Dialog, Empty, ExportButton, Failed, Field, Form, Loading, RowMenu, changesBetween, useNotify } from '../components/ui.tsx';
import { date, localToday } from '../format.ts';
import { useAccess } from '../session.ts';

type Open = { kind: 'assign'; teamId: string; teamName: string; place: PlaceView } | { kind: 'edit' | 'transfer' | 'remove'; person: AssignedPerson };
const fte = (n: number) => String(Number(n.toFixed(2)));
/** One decimal in the grid; the Excel export has two. A small gap never rounds away to nothing. */
const short = (n: number) => (n > 0 && n < 0.05 ? 'under 0.1' : String(Number(n.toFixed(1))));
const names = (list: string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(list);

export function Resourcing() {
  const { plan: planId } = useParams({ from: '/plans/$plan/resourcing' });
  const filter = useSearch({ from: '/plans/$plan/resourcing' });
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['resourcing', planId, query], queryFn: () => get<ResourcingView>(`/plans/${planId}/resourcing?${query}`), placeholderData: keepPreviousData });
  const canWrite = canAccess(useAccess(), 'plan.resourcing', 'write');
  const [open, setOpen] = useState<Open>();
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { periods, teams, totals, overall, overloads, facets, catalogue, years, assigned } = view.data;
  const base = `/plans/${planId}/resourcing`;
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); close(); notify({ message }); };
  const roles = [...new Map(catalogue.flatMap((t) => t.roles).map((r) => [r.id, r])).values()];
  const used = (values: string[]) => values.length > 0;
  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-6 pt-5">
        <div className="min-w-0 max-sm:flex-1"><h1>Resourcing</h1>
          <p className="text-quiet">{assigned} {assigned === 1 ? 'person' : 'people'} assigned.{overall.needed > 0 && <> On average the work needs {short(overall.needed)} places, and <strong className={`font-semibold ${overall.open >= 0.005 ? 'text-bad' : 'text-ink'}`}>{overall.open >= 0.005 ? `${short(overall.open)} are open` : 'all of them are filled'}</strong>.</>}</p></div>
        <ExportButton path={`/plans/${planId}/resourcing?${query}`} />
      </div>
      <div className="px-6 pt-3 pb-4"><FilterBar filter={filter} fields={[
        VIEW_BY, { key: 'dates', label: 'Dates', type: 'dates', plan: view.data.plan }, /* Only saved links still use this. */ ...(filter.year ? [{ key: 'year', label: 'Financial year', all: 'Whole plan', options: years }] : []), { key: 'q', label: 'Person', type: 'search' },
        { key: 'team', label: 'Team', many: true, options: catalogue.map((t) => ({ value: t.id, label: t.name })) }, { key: 'role', label: 'Role', many: true, options: roles.map((r) => ({ value: r.id, label: r.name })) },
        { key: 'show', label: 'Show', all: 'Everything', options: [{ value: 'open', label: 'Open places' }, { value: 'filled', label: 'Filled places' }, { value: 'over', label: 'People over 100%' }] },
        { key: 'grade', label: 'Grade', many: true, more: true, options: [...new Set(roles.map((r) => String(r.grade)))].sort((a, b) => Number(a) - Number(b)) },
        { key: 'roleType', label: 'Role type', many: true, more: true, options: facets.types.map((t) => ({ value: t.id, label: t.name })) }, { key: 'type', label: 'Person type', many: true, more: true, options: facets.types.map((t) => ({ value: t.id, label: t.name })) },
        { key: 'status', label: 'Person status', more: true, options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }] },
        ...(used(facets.employers) ? [{ key: 'employer', label: 'Employer', many: true, more: true, options: facets.employers }] : []), ...(used(facets.locations) ? [{ key: 'location', label: 'Location', many: true, more: true, options: facets.locations }] : []),
      ]} /></div>
      {overloads.length > 0 && <div className="mx-6 mb-4 rounded-[6px] bg-bad-soft px-4 py-2.5 text-bad">
        <h2 className="text-[14px]">{overloads.length === 1 ? 'One person is' : `${overloads.length} people are`} over 100%</h2>
        <ul className="mt-0.5 max-h-24 overflow-y-auto">{overloads.map((o) => <li key={`${o.personId}${o.from}`}>{o.name}: {o.total}% from {date(o.from)} to {date(o.to)}{o.plans.length > 0 && `, together with ${names(o.plans)}`}</li>)}</ul>
      </div>}
      {!teams.length ? <div className="border-t border-line bg-surface px-6"><Empty title={catalogue.length ? 'Nothing matches these filters' : 'No teams in this plan yet'}>{catalogue.length ? 'Change or clear the filters to see more.' : 'Add a team in Teams and rates first. Its roles become the places to fill here.'}</Empty></div> : (
        <PeriodGrid label="Resourcing by period" first="Team, role and person" periods={periods} stale={view.isPlaceholderData}
          foot={<tr><th scope="row" className="sticky bottom-0 left-0 z-20 h-11 border-t border-line bg-surface pl-6 text-left font-semibold">All places shown</th>{totals.map((f, i) => <Figures key={i} f={f} className="sticky bottom-0 z-10 border-t bg-surface font-semibold" />)}</tr>}>
          {teams.map((t) => [
            <tr key={t.id}>
              <NameCell className="h-10 bg-raised! pl-6"><span className="flex items-baseline justify-between gap-2"><span className="truncate font-semibold">{t.name}</span><span className="shrink-0 text-[13px] text-quiet">Team load</span></span></NameCell>
              {t.load.map((v, i) => <td key={i} className={`border-b border-l border-line bg-raised px-2 text-right ${v > 100 ? 'font-semibold text-bad' : v ? '' : 'text-quiet'}`}>{v ? `${fte(v)}%` : 'None'}</td>)}
            </tr>,
            ...t.places.flatMap((p) => [
              <tr key={`${t.id}${p.roleId}`}>
                <NameCell className="h-12 pl-6"><span className="flex items-center justify-between gap-2"><span className="min-w-0"><span className="block truncate font-medium">{p.name}</span><span className="block truncate text-[13px] text-quiet">{fte(p.quantity)} {p.quantity === 1 ? 'place' : 'places'}, grade {p.grade}, {p.type}</span></span>
                  {canWrite && <Button variant="quiet" className="h-8 px-2!" aria-label={`Assign someone as ${p.name} in ${t.name}`} onClick={() => setOpen({ kind: 'assign', teamId: t.id, teamName: t.name, place: p })}>Assign</Button>}</span></NameCell>
                {p.figures.map((f, i) => <Figures key={i} f={f} className="border-b" />)}
              </tr>,
              ...p.people.map((a) => (
                <tr key={a.id}>
                  <NameCell className="h-10 pl-10"><span className="flex items-center justify-between gap-1"><span className="min-w-0 leading-tight"><span className="block truncate">{a.personName}</span>{a.problem && <span className="block truncate text-[12px] text-bad">{a.problem.replace(/\d{4}-\d\d-\d\d/, date)}</span>}</span>
                    {canWrite && <RowMenu label={`Actions for ${a.personName}, ${a.roleName}`} items={[{ label: 'Change dates or time', run: () => setOpen({ kind: 'edit', person: a }) }, { label: 'Transfer', run: () => setOpen({ kind: 'transfer', person: a }) }, { label: 'Remove', danger: true, run: () => setOpen({ kind: 'remove', person: a }) }]} />}</span></NameCell>
                  <BarRow periods={periods} startDate={a.startDate} endDate={a.endDate} label={`${a.allocation}%`} over={a.over} muted={!!a.problem} />
                </tr>)),
            ]),
          ])}
        </PeriodGrid>)}
      {open?.kind === 'assign' && <Assign base={base} view={view.data} {...open} onClose={close} onDone={done} />}
      {open?.kind === 'edit' && <Dialog title={`Change ${open.person.personName}'s assignment`} description={`${open.person.roleName} in ${open.person.teamName}`} onClose={close}>
        <Form submit="Save assignment" anyway="Save anyway" onCancel={close} action={async (v, _data, confirmed) => {
          const changes = changesBetween({ startDate: open.person.startDate, endDate: open.person.endDate, allocation: String(open.person.allocation) }, v);
          if (changes.allocation) changes.allocation.from = open.person.allocation;
          if (Object.keys(changes).length) await api('PATCH', `${base}/${open.person.id}`, { changes, confirmed });
          await done('Assignment saved');
        }}><Dates view={view.data} startDate={open.person.startDate} endDate={open.person.endDate} /><Share value={open.person.allocation} /></Form></Dialog>}
      {open?.kind === 'transfer' && <Transfer base={base} view={view.data} person={open.person} onClose={close} onDone={done} />}
      {open?.kind === 'remove' && <Confirm title={`Remove ${open.person.personName}?`} action="Remove assignment" danger onClose={close} run={async () => { await api('DELETE', `${base}/${open.person.id}`); await done(`${open.person.personName} removed`); }}>
        Their whole assignment as {open.person.roleName} in {open.person.teamName} is removed, from {date(open.person.startDate)} to {date(open.person.endDate)}. If they are leaving partway, change the end date instead.</Confirm>}
    </main>
  );
}

function Figures({ f, className }: { f: { needed: number; filled: number; open: number }; className: string }) {
  return <td className={`border-l border-line px-2 text-right leading-tight whitespace-nowrap ${className} ${f.needed || f.filled ? '' : 'text-quiet'}`}>
    {f.needed || f.filled ? <><span className="sr-only">Filled </span>{short(f.filled)}<span className="font-normal text-quiet"> of {short(f.needed)}</span>{f.open >= 0.005 && <span className="block text-[13px] font-semibold text-bad">{short(f.open)} open</span>}</> : 'None'}</td>;
}

const Dates = ({ view, startDate, endDate, onChange }: { view: ResourcingView; startDate: string; endDate: string; onChange?: (name: 'from' | 'to', value: string) => void }) => (
  <div className="grid grid-cols-2 gap-4">
    <Field label="Start date" name="startDate" type="date" min={view.plan.startDate} max={view.plan.endDate} defaultValue={startDate} onChange={(e) => onChange?.('from', e.target.value)} />
    <Field label="End date" name="endDate" type="date" min={view.plan.startDate} max={view.plan.endDate} defaultValue={endDate} onChange={(e) => onChange?.('to', e.target.value)} />
  </div>);
const Share = ({ value }: { value: number }) => <Field label="Share of their time, %" name="allocation" inputMode="decimal" defaultValue={value} />;

function Assign({ base, view, teamId, teamName, place, onClose, onDone }: { base: string; view: ResourcingView; teamId: string; teamName: string; place: PlaceView; onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const [dates, setDates] = useState({ from: place.openFrom ?? view.plan.startDate, to: place.openTo ?? view.plan.endDate });
  const valid = dates.from >= '1990' && dates.to >= dates.from;
  const people = useQuery({ queryKey: ['candidates', base, dates], queryFn: () => get<Candidate[]>(`${base}/candidates?${toQuery(dates)}`), enabled: valid, placeholderData: keepPreviousData });
  const list = people.data ?? [];
  const option = (c: Candidate) => <option key={c.id} value={c.id} disabled={!!c.problem}>{c.name}, {c.problem ? c.problem.replace(/\d{4}-\d\d-\d\d/, date).toLowerCase() : c.free ? `${fte(c.free)}% free` : 'fully booked'}</option>;
  const [same, other] = [list.filter((c) => c.type === place.type), list.filter((c) => c.type !== place.type)];
  return (
    <Dialog title={`Assign ${/^[aeiou]/i.test(place.name) ? 'an' : 'a'} ${place.name}`} description={place.openFrom ? `${teamName} has open places from ${date(place.openFrom)} to ${date(place.openTo!)}.` : `Every place in ${teamName} that the work needs is filled.`} onClose={onClose}>
      <Form submit="Assign person" anyway="Assign anyway" onCancel={onClose} action={async (v, _data, confirmed) => {
        await api('POST', base, { ...v, teamId, roleId: place.roleId, confirmed });
        await onDone(`${list.find((c) => c.id === v.personId)?.name} assigned`);
      }}>
        <Dates view={view} startDate={dates.from} endDate={dates.to} onChange={(k, value) => setDates((d) => ({ ...d, [k]: value }))} />
        {people.data && !list.length ? <p className="text-quiet">There is nobody in the people directory yet. Add people there first.</p>
          : <Field label="Person" name="personId" defaultValue="" hint="Time free on their busiest day between these dates, counting this plan and every Committed plan">
            <option value="">{people.isPending && valid ? 'Loading people…' : 'Choose a person'}</option>
            {same.length > 0 && <optgroup label={place.type}>{same.map(option)}</optgroup>}{other.length > 0 && <optgroup label="Other types">{other.map(option)}</optgroup>}
          </Field>}
        <Share value={Math.min(100, Number(((place.openNow || 1) * 100).toFixed(2)))} />
      </Form>
    </Dialog>
  );
}

function Transfer({ base, view, person: a, onClose, onDone }: { base: string; view: ResourcingView; person: AssignedPerson; onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const next = new Date(Date.parse(`${a.startDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const today = localToday();
  return (
    <Dialog title={`Transfer ${a.personName}`} description={`Now ${a.roleName} in ${a.teamName}, until ${date(a.endDate)}. That ends the day before the new place starts.`} onClose={onClose}>
      <Form submit="Transfer person" anyway="Transfer anyway" onCancel={onClose} action={async (v, _data, confirmed) => { await api('POST', `${base}/${a.id}/transfer`, { ...v, confirmed }); await onDone(`${a.personName} transferred`); }}>
        <Field label="New place" name="place" defaultValue=""><option value="">Choose a team and role</option>
          {view.catalogue.map((t) => <optgroup key={t.id} label={t.name}>{t.roles.filter((r) => t.id !== a.teamId || r.id !== a.roleId).map((r) => <option key={r.id} value={`${t.id} ${r.id}`}>{r.name} in {t.name}</option>)}</optgroup>)}</Field>
        <Field label="Starts there on" name="startDate" type="date" min={next} max={a.endDate} defaultValue={today > a.startDate && today <= a.endDate ? today : next} />
        <Share value={a.allocation} />
      </Form>
    </Dialog>
  );
}
