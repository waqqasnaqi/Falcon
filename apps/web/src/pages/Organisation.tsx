import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { canAccess, type MemberView, type OrganisationView, type UnitKind } from '@falcon/shared';
import { api, get, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { Button, Confirm, Dialog, Empty, ExportButton, Failed, Field, Form, Loading, RowMenu, saveChanges, useAttempt, useNotify } from '../components/ui.tsx';
import { date, localToday, plural } from '../format.ts';
import { useAccess } from '../session.ts';
import { countryField } from './Capacity.tsx';

type Unit = OrganisationView['units'][number];
type Open = { kind: 'unit'; unit?: Unit; as: UnitKind; parentId?: string } | { kind: 'delete'; unit: Unit } | { kind: 'place' | 'country'; people: MemberView[] };
const NAME: Record<UnitKind, string> = { portfolio: 'portfolio', area: 'area', team: 'team' };
const inWords = (teams: MemberView['current']) => teams.map((t) => (t.share === 100 ? t.name : `${t.name} ${t.share}%`)).join(', ');

export function Organisation() {
  const access = useAccess();
  const filter = useSearch({ from: '/capacity/teams' });
  const navigate = useNavigate();
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['organisation', query], queryFn: () => get<OrganisationView>(`/organisation?${query}`), placeholderData: keepPreviousData });
  const [open, setOpen] = useState<Open>();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const notify = useNotify();
  const attempt = useAttempt();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { units, people, total, types, countries, locations } = view.data;
  const canWrite = canAccess(access, 'capacity.setup', 'write');
  const teams = units.filter((u) => u.kind === 'team');
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); close(); setChosen(new Set()); notify({ message }); };
  const picked = people.filter((p) => chosen.has(p.id));
  const pick = (ids: string[], on: boolean) => { const next = new Set(chosen); for (const id of ids) if (on) next.add(id); else next.delete(id); setChosen(next); };
  const include = (list: MemberView[], included: boolean) => attempt(async () => { await api('POST', '/organisation/included', { personIds: list.map((p) => p.id), included }); await done(included ? 'Counted in capacity' : 'Left out of capacity'); });
  const branch = (parentId: string | null, depth: number) => units.filter((u) => u.parentId === parentId).map((u) => (
    <li key={u.id}>
      <div className="flex items-center gap-2 border-b border-line py-1 pr-2" style={{ paddingLeft: 12 + depth * 16 }}>
        {u.kind === 'team' ? <button type="button" aria-pressed={filter.team?.includes(u.id) ?? false} onClick={() => navigate({ to: '/capacity/teams', search: { ...filter, team: filter.team?.includes(u.id) ? undefined : [u.id] } })} className={`min-w-0 flex-1 truncate rounded-[4px] py-1 text-left text-slate ${filter.team?.includes(u.id) ? 'font-semibold' : ''}`}>{u.name}</button> : <span className={`min-w-0 flex-1 truncate py-1 ${u.kind === 'portfolio' ? 'font-semibold' : 'font-medium'}`}>{u.name}<span className="font-normal text-quiet"> {NAME[u.kind]}</span></span>}
        <span className="text-quiet">{u.people}</span>
        {canWrite && <RowMenu label={`Actions for ${u.name}`} items={[u.kind !== 'team' && { label: u.kind === 'portfolio' ? 'Add area' : 'Add team', run: () => setOpen({ kind: 'unit', as: u.kind === 'portfolio' ? 'area' : 'team', parentId: u.id }) }, { label: 'Edit', run: () => setOpen({ kind: 'unit', unit: u, as: u.kind }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', unit: u }) }]} />}
      </div>
      {units.some((x) => x.parentId === u.id) && <ul>{branch(u.id, depth + 1)}</ul>}
    </li>));
  return (
    <main className="mx-auto w-full max-w-[1280px] px-6 py-8">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4"><h1>Teams</h1><ExportButton path={`/organisation?${query}`} /></div>
      <div className="grid items-start gap-8 lg:grid-cols-[340px_minmax(0,1fr)]">
        <section>
          <div className="mb-3 flex min-h-9 items-center justify-between gap-2"><h2>Organisation</h2>{canWrite && <RowMenuButton onAdd={(as) => setOpen({ kind: 'unit', as })} />}</div>
          {units.length ? <ul className="rounded-[8px] border border-line bg-surface [&>li:last-child>div:last-child]:border-b-0">{branch(null, 0)}</ul> : <p className="text-quiet">{canWrite ? 'Start with a team. Areas group teams and portfolios group areas, if you need them.' : 'No teams yet.'}</p>}
        </section>
        <section className="min-w-0">
          <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-2"><h2>People <span className="font-normal text-quiet">{people.length === total ? total : `${people.length} of ${total}`}</span></h2>
            {picked.length > 0 && <div className="flex flex-wrap items-center gap-2"><span className="text-quiet">{picked.length} chosen</span>{teams.length > 0 && <Button variant="main" onClick={() => setOpen({ kind: 'place', people: picked })}>Change teams</Button>}{countries.length > 0 && <Button onClick={() => setOpen({ kind: 'country', people: picked })}>Set country</Button>}<Button onClick={() => include(picked, !picked.every((p) => p.included))}>{picked.every((p) => p.included) ? 'Leave out of capacity' : 'Count in capacity'}</Button></div>}</div>
          {total > 0 && <div className="mb-4"><FilterBar filter={filter} fields={[{ key: 'q', label: 'Person', type: 'search' }, { key: 'team', label: 'Team', many: true, options: [{ value: 'none', label: 'Not in a team' }, ...teams.map((t) => ({ value: t.id, label: t.name }))] }, { key: 'type', label: 'Type', many: true, options: types.map((t) => ({ value: t.id, label: t.name })) }, ...(locations.length ? [{ key: 'location', label: 'Location', many: true, options: locations }] : []), ...countryField(countries)]} /></div>}
          {!people.length ? <Empty title={total ? 'Nobody matches these filters' : 'The directory is empty'}>{total ? 'Change or clear the filters to see more.' : 'Add people on the People page first.'}</Empty> : (
            <div className={`relative overflow-x-auto rounded-[8px] border border-line bg-surface ${view.isPlaceholderData ? 'opacity-60' : ''}`}><table className="table">
              <thead><tr>{canWrite && <th className="w-10"><input type="checkbox" aria-label="Choose everyone shown" className="size-4 align-middle accent-(--slate)" checked={people.every((p) => chosen.has(p.id))} onChange={(e) => pick(people.map((p) => p.id), e.target.checked)} /></th>}<th>Name</th><th>Teams today</th><th>Later changes</th>{canWrite && <th><span className="sr-only">Actions</span></th>}</tr></thead>
              <tbody>{people.map((p) => { const later = p.sets.filter((s) => s.startDate > localToday()); return <tr key={p.id}>
                {canWrite && <td><input type="checkbox" aria-label={`Choose ${p.name}`} className="size-4 align-middle accent-(--slate)" checked={chosen.has(p.id)} onChange={(e) => pick([p.id], e.target.checked)} /></td>}
                <td className="font-medium">{p.name}<span className="block text-[13px] font-normal text-quiet">{p.type}{p.country && `, ${p.country}`}{!p.included && ', left out of capacity'}</span></td>
                <td>{inWords(p.current) || <span className="text-quiet">Not in a team</span>}</td>
                <td>{later.map((s) => <div key={s.startDate}><span className="text-quiet">{date(s.startDate)}:</span> {inWords(s.teams) || 'no team'}</div>)}</td>
                {canWrite && <td className="num py-1!"><RowMenu label={`Actions for ${p.name}`} items={[teams.length > 0 && { label: 'Change teams', run: () => setOpen({ kind: 'place', people: [p] }) }, countries.length > 0 && { label: 'Set country', run: () => setOpen({ kind: 'country', people: [p] }) }, { label: p.included ? 'Leave out of capacity' : 'Count in capacity', run: () => void include([p], !p.included) }]} /></td>}
              </tr>; })}</tbody></table></div>)}
        </section>
      </div>
      {open?.kind === 'unit' && <Dialog title={open.unit ? `Edit ${open.unit.name}` : `Add ${NAME[open.as]}`} onClose={close}>
        <Form submit={open.unit ? 'Save' : `Add ${NAME[open.as]}`} onCancel={close} action={async ({ name, parentId = '' }) => {
          if (open.unit) await saveChanges(`/organisation/units/${open.unit.id}`, { ...open.unit }, { name, parentId }); else await api('POST', '/organisation/units', { kind: open.as, name, parentId });
          await done(open.unit ? 'Saved' : `${name} added`);
        }}>
          <Field label="Name" name="name" defaultValue={open.unit?.name} />
          {open.as !== 'portfolio' && <Field label={open.as === 'team' ? 'Area' : 'Portfolio'} name="parentId" defaultValue={open.unit?.parentId ?? open.parentId ?? ''}><option value="">None</option>{units.filter((u) => u.kind === (open.as === 'team' ? 'area' : 'portfolio')).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</Field>}
        </Form></Dialog>}
      {open?.kind === 'delete' && <Confirm title={`Delete ${open.unit.name}?`} action="Delete" danger onClose={close} run={async () => { await api('DELETE', `/organisation/units/${open.unit.id}`); await done(`${open.unit.name} deleted`); }}>This works only while nothing uses it.</Confirm>}
      {open?.kind === 'country' && <Dialog title={`Set the country for ${open.people.length === 1 ? open.people[0]!.name : plural(open.people.length, 'person', 'people')}`} description="Their capacity and leave are worked out again with its holidays and weekend, for past dates too. Closed PIs stay as they were." onClose={close}>
        <Form submit="Set country" onCancel={close} action={async ({ countryId }) => { await api('POST', '/organisation/country', { people: open.people.map(({ id, countryId: was }) => ({ id, countryId: was })), countryId }); await done('Country set'); }}>
          <Field label="Country" name="countryId" defaultValue={countries.find((c) => c.name === open.people[0]!.country)?.id ?? ''}><option value="">None, follows the standard calendar</option>{countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field></Form></Dialog>}
      {open?.kind === 'place' && <PlaceDialog people={open.people} teams={teams} onClose={close} onDone={done} />}
    </main>
  );
}

function RowMenuButton({ onAdd }: { onAdd: (kind: UnitKind) => void }) {
  return <div className="flex"><Button variant="quiet" className="px-2!" onClick={() => onAdd('team')}>Add team</Button><RowMenu label="Add another level" items={[{ label: 'Add area', run: () => onAdd('area') }, { label: 'Add portfolio', run: () => onAdd('portfolio') }]} /></div>;
}

/** The teams someone is shown in on a day. Their first teams also apply before that. */
const teamsOn = (p: MemberView, day: string) => (p.sets.findLast((s) => s.startDate <= day) ?? p.sets[0])?.teams ?? [];
function PlaceDialog({ people, teams, onClose, onDone }: { people: MemberView[]; teams: Unit[]; onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const one = people.length === 1 ? people[0]! : undefined;
  const start = one?.current.map((t, key) => ({ key, teamId: t.teamId, share: String(t.share) })) ?? [];
  const attempt = useAttempt();
  const [rows, setRows] = useState(start.length ? start : [{ key: 0, teamId: '', share: '100' }]);
  const set = (key: number, change: object) => setRows(rows.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const sum = rows.filter((r) => r.teamId).reduce((n, r) => n + (Number(r.share) || 0), 0);
  return (
    <Dialog title={one ? `Change teams for ${one.name}` : `Change teams for ${plural(people.length, 'person', 'people')}`} description="This replaces the teams they are in, from the date you choose." onClose={onClose}>
      <Form submit="Change teams" onCancel={onClose} action={async ({ startDate }) => { await api('POST', '/organisation/placements', { people: people.map((p) => ({ id: p.id, teams: teamsOn(p, startDate!).map(({ teamId, share }) => ({ teamId, share })) })), startDate, teams: rows.filter((r) => r.teamId).map(({ teamId, share }) => ({ teamId, share })) }); await onDone('Teams changed'); }}>
        <Field label="From" name="startDate" type="date" defaultValue={localToday()} hint={one && !one.sets.length ? 'Their first teams also apply to earlier dates.' : undefined} />
        <div className="grid gap-2">{rows.map((r) => <div key={r.key} className="grid grid-cols-[1fr_5rem_auto] items-end gap-2">
          <label className="grid gap-1 font-medium">Team<select className="control font-normal" value={r.teamId} onChange={(e) => set(r.key, { teamId: e.target.value })}><option value="">No team</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="grid gap-1 font-medium">Share (%)<input className="control font-normal" inputMode="decimal" value={r.share} onChange={(e) => set(r.key, { share: e.target.value })} /></label>
          <Button variant="quiet" className="px-2!" disabled={rows.length === 1} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Remove</Button></div>)}</div>
        <div className="flex items-center justify-between gap-3"><Button variant="quiet" className="px-2!" onClick={() => setRows([...rows, { key: Math.max(...rows.map((r) => r.key)) + 1, teamId: '', share: String(Math.max(0, 100 - sum)) }])}>Add another team</Button>
          <span className={sum > 100 ? 'text-bad' : 'text-quiet'}>{sum === 0 ? 'Not in a team' : sum > 100 ? `${sum}%, which is too much` : sum === 100 ? 'Full time' : `${sum}%, the rest is not counted`}</span></div>
        {one && one.sets.length > 0 && <div><h3 className="mb-1 font-medium">History</h3><ul>{one.sets.map((s) => <li key={s.startDate} className="flex items-center justify-between gap-3 border-b border-line py-1"><span><span className="text-quiet">From {date(s.startDate)}:</span> {inWords(s.teams) || 'no team'}</span>
          <Button variant="danger" className="h-7! px-2!" aria-label={`Remove the change on ${date(s.startDate)}`} onClick={() => attempt(async () => { await api('DELETE', `/organisation/placements/${one.id}/${s.startDate}`); await onDone('Change removed'); })}>Remove</Button></li>)}</ul></div>}
      </Form>
    </Dialog>
  );
}
