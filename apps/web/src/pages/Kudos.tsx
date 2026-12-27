import { Suspense, lazy, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import type { GardenView, KudosKind, KudosListView, KudosView } from '@falcon/shared';
import { api, get, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { Button, Confirm, Dialog, Empty, ExportButton, Failed, Field, Form, Loading, RowMenu, Segments, TableBox, saveChanges, useNotify } from '../components/ui.tsx';
import { dateTime, plural } from '../format.ts';
import { KIND_NAMES, lastSeen, markSeen } from '../kudos.ts';
import { useSession } from '../session.ts';

/** The drawing is large, so it is fetched only by those who open the garden. */
const Scene = lazy(() => import('../garden/Scene.tsx'));
type Open = { kind: 'thank'; person?: string; area?: string } | { kind: 'edit' | 'remove'; kudos: KudosView };
const MAX_NOTE = 140;

export function Kudos() {
  const { view, island, person, ...filter } = useSearch({ from: '/kudos' }), navigate = useNavigate(), { username, access } = useSession(), notify = useNotify();
  const garden = useQuery({ queryKey: ['garden'], queryFn: () => get<GardenView>('/garden'), refetchInterval: 60_000 });
  const [open, setOpen] = useState<Open>(), [failed, setFailed] = useState(false), [seen, setSeen] = useState(() => lastSeen(username));
  if (garden.isPending) return <main className="px-6"><Loading /></main>;
  if (garden.error) return <main className="px-6"><Failed error={garden.error} retry={garden.refetch} /></main>;
  const { areas, people, me, kudos, homeless } = garden.data;
  if (!areas.length) return <main className="px-6"><Empty title="No islands yet">The garden has an island for every area in your organisation. {access.superAdmin ? <>Add areas under <Link to="/capacity/teams" className="text-slate underline">Capacity, Teams</Link>, then put teams in them.</> : 'Ask a SuperAdmin to let you see one.'}</Empty></main>;

  const go = (change: { view?: 'list' | undefined; island?: string | undefined; person?: string | undefined }) => void navigate({ to: '/kudos', search: (old: object) => ({ ...old, ...change }) as never });
  const mine = people.find((p) => p.id === me), chosen = areas.some((a) => a.id === island) ? island! : island === 'all' && areas.length > 1 ? 'all' : areas.length === 1 ? areas[0]!.id : mine?.areaId ?? 'all';
  const list = view === 'list' || failed, mayThank = !!me && people.some((p) => p.id !== me && areas.some((a) => a.thank && a.id === p.areaId));
  const fresh = kudos.filter((k) => k.toId === me && k.at > seen).length, close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); close(); notify({ message }); };
  const look = () => { markSeen(username); setSeen(new Date().toISOString()); };
  const toPerson = (id: string | undefined) => { const home = people.find((p) => p.id === id)?.areaId; if (id === me) look(); go({ person: id, ...(home && chosen !== 'all' && home !== chosen && { island: home }) }); };
  const notes = [
    failed && 'This browser could not draw the garden, so here is everything in it as a list.',
    !list && fresh > 0 && mine && person !== me && <>You have {plural(fresh, 'new thank-you')}. <button type="button" className="text-slate underline" onClick={() => toPerson(me!)}>See your plot</button></>,
    !me && <>Your login is not linked to a person, so you can look around but not thank anyone. {access.superAdmin ? <Link to="/users" className="text-slate underline">Link it under Users and access</Link> : 'Ask a SuperAdmin to link it.'}</>,
    homeless > 0 && <span className="text-quiet">{plural(homeless, 'person has', 'people have')} no island, because their team is not in an area. <Link to="/capacity/teams" className="text-slate underline">Put teams in areas</Link></span>,
  ].filter((n) => !!n);
  return (
    <main className={list ? 'mx-auto w-full max-w-[1280px] px-6 py-8' : 'flex min-h-0 flex-1 flex-col'}>
      <div className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-3 ${list ? 'mb-5' : 'shrink-0 px-6 py-3'}`}>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2"><h1>Kudos garden</h1>
          {!list && (areas.length <= 4 ? areas.length > 1 && <Segments label="Island" value={chosen} onChange={(v) => go({ island: v, person: undefined })} options={[['all', 'All'], ...areas.map((a) => [a.id, a.name] as const)]} />
            : <select aria-label="Island" className="control w-52!" value={chosen} onChange={(e) => go({ island: e.target.value, person: undefined })}><option value="all">All islands</option>{areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>)}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {list && <ExportButton path={`/kudos?${toQuery(filter)}`} />}
          <Segments label="Show as" value={list ? 'list' : 'garden'} onChange={(v) => { setFailed(false); go({ view: v === 'list' ? 'list' : undefined }); }} options={[['garden', 'Garden'], ['list', 'List']]} />
          {mayThank && <Button variant="main" onClick={() => setOpen({ kind: 'thank', ...(person && person !== me ? { person } : {}) })}>Thank someone</Button>}
        </div>
      </div>
      {notes.length > 0 && <div className={`flex flex-wrap gap-x-8 gap-y-1 ${list ? 'mb-5' : 'shrink-0 px-6 pb-3'}`}>{notes.map((n, i) => <p key={i}>{n}</p>)}</div>}
      {list ? <KudosList filter={filter} onEdit={(k) => setOpen({ kind: 'edit', kudos: k })} onRemove={(k) => setOpen({ kind: 'remove', kudos: k })} />
        : <Suspense fallback={<p role="status" className="grid flex-1 place-items-center text-quiet">Drawing the garden…</p>}>
          <Scene garden={garden.data} island={chosen} person={person} onPerson={toPerson} onIsland={(id) => go({ island: id, person: undefined })} onThank={(to) => setOpen({ kind: 'thank', ...to })} onEdit={(k) => setOpen({ kind: 'edit', kudos: k })} onRemove={(k) => setOpen({ kind: 'remove', kudos: k })} onFailed={() => setFailed(true)} /></Suspense>}

      {open?.kind === 'thank' && <Thank garden={garden.data} {...open} onClose={close} onDone={async (id, name) => { await done(`Your thank-you to ${name} is planted`); if (!list) toPerson(id); }} />}
      {open?.kind === 'edit' && <Dialog title={`Change your note to ${open.kudos.to}`} onClose={close}>
        <Form submit="Save note" onCancel={close} action={async ({ note }) => { await saveChanges(`/kudos/${open.kudos.id}`, { note: open.kudos.note }, { note }); await done('Note saved'); }}>
          <Field label="Note" name="note" long defaultValue={open.kudos.note} hint={`Up to ${MAX_NOTE} characters`} /></Form></Dialog>}
      {open?.kind === 'remove' && <Confirm title="Remove this thank-you?" action="Remove" danger onClose={close} run={async () => { await api('DELETE', `/kudos/${open.kudos.id}`); await done('Removed'); }}>The flower {open.kudos.from} gave {open.kudos.to} goes from the garden and the list, for everyone.</Confirm>}
    </main>
  );
}

const KINDS: [KudosKind, string][] = [['thanks', 'For everyday help. Grows a flower or something good to eat.'], ['kudos', 'For work well done. Grows something finer.'], ['shout-out', 'For something big. Grows a sunflower or a beanstalk.']];
function Thank({ garden: { areas, people, me, shoutOutsLeft }, person, area, onClose, onDone }: { garden: GardenView; person?: string; area?: string; onClose: () => void; onDone: (id: string, name: string) => Promise<void> }) {
  const open = areas.filter((a) => a.thank), group = (a: { id: string }) => people.filter((p) => p.areaId === a.id && p.id !== me);
  // From a free plot, that island's people come first.
  const ordered = area ? open.toSorted((a, b) => Number(b.id === area) - Number(a.id === area)) : open;
  const [to, setTo] = useState(person && open.some((a) => group(a).some((p) => p.id === person)) ? person : ''), home = open.find((a) => a.id === people.find((p) => p.id === to)?.areaId);
  return <Dialog title="Thank someone" onClose={onClose}>
    <Form submit="Plant thank-you" onCancel={onClose} action={async ({ toId, kind, note }) => { await api('POST', '/kudos', { toId, kind, note }); await onDone(toId!, people.find((p) => p.id === toId)!.name); }}>
      <Field label="Who" name="toId" defaultValue={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose a person</option>
        {ordered.filter((a) => group(a).length).map((a) => <optgroup key={a.id} label={a.name}>{group(a).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>)}</Field>
      <fieldset><legend className="mb-1 font-medium">Kind</legend>{KINDS.map(([kind, what], i) => { const none = kind === 'shout-out' && !shoutOutsLeft; return <label key={kind} className={`flex gap-2.5 py-1.5 ${none ? 'text-quiet' : ''}`}>
        <input type="radio" name="kind" value={kind} defaultChecked={!i} disabled={none} className="mt-0.5 size-4 accent-(--slate)" /><span>{KIND_NAMES[kind]}<span className="block text-[13px] text-quiet">{what}{kind === 'shout-out' && (none ? ' None left until Monday.' : ` ${shoutOutsLeft} left this week.`)}</span></span></label>; })}</fieldset>
      <Field label="Note" name="note" long hint={`Optional, up to ${MAX_NOTE} characters. ${home ? `Everyone who can see ${home.name} can read it.` : 'Everyone who can see their island can read it.'}`} />
    </Form></Dialog>;
}

function KudosList({ filter, onEdit, onRemove }: { filter: object; onEdit: (k: KudosView) => void; onRemove: (k: KudosView) => void }) {
  const query = toQuery(filter), view = useQuery({ queryKey: ['kudos', query], queryFn: () => get<KudosListView>(`/kudos?${query}`), placeholderData: keepPreviousData });
  if (view.isPending) return <Loading />;
  if (view.error) return <Failed error={view.error} retry={view.refetch} />;
  const { kudos, total, areas, people, givers } = view.data, options = (list: { id: string; name: string }[]) => list.map((x) => ({ value: x.id, label: x.name }));
  return <>
    <div className="mb-5"><FilterBar filter={filter as never} keep={['view', 'island', 'person']} fields={[{ key: 'q', label: 'Search', type: 'search' }, { key: 'dates', label: 'Dates', type: 'dates' }, ...(areas.length > 1 ? [{ key: 'area', label: 'Area', many: true, options: options(areas) }] : []),
      { key: 'thanked', label: 'Thanked', many: true, options: options(people) }, { key: 'giver', label: 'From', many: true, options: options(givers) }, { key: 'kind', label: 'Kind', many: true, options: Object.entries(KIND_NAMES).map(([value, label]) => ({ value, label })) }]} /></div>
    {!kudos.length ? <Empty title={query ? 'No thank-yous match these filters' : 'Nobody has been thanked yet'}>{query ? 'Change or clear the filters to see more.' : 'Be the first: choose Thank someone.'}</Empty>
      : <div className={view.isPlaceholderData ? 'opacity-60' : ''}><TableBox label="Thank-yous">
        <thead><tr><th>Thanked</th><th>Note</th><th>Kind</th><th>From</th><th>When</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{kudos.map((k) => <tr key={k.id}><td><span className="font-medium whitespace-nowrap">{k.to}</span><span className="block text-[13px] text-quiet">{k.area || 'In no area'}</span></td><td className="min-w-[220px] wrap-anywhere">{k.note || <span className="text-quiet">No note</span>}</td>
          <td className="whitespace-nowrap">{KIND_NAMES[k.kind]}{k.golden && <span className="block text-[13px] text-quiet">Golden</span>}</td><td className="whitespace-nowrap">{k.from}</td><td className="whitespace-nowrap">{dateTime(k.at)}</td>
          <td className="num py-1!"><RowMenu label={`Actions for the thank-you from ${k.from} to ${k.to}`} items={[k.canEdit && { label: 'Change note', run: () => onEdit(k) }, k.canRemove && { label: 'Remove', danger: true, run: () => onRemove(k) }]} /></td></tr>)}</tbody>
      </TableBox>{total > kudos.length && <p className="mt-3 text-quiet">The latest {kudos.length} of {total}. Use the filters or export to Excel for the rest.</p>}</div>}
  </>;
}
