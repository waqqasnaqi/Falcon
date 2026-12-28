import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { canAccess, type CapabilityView, type CapacitySettings, type CountryView, type LeaveTypeView } from '@falcon/shared';
import { api, get, refresh } from '../api.ts';
import { AddHolidays, HolidayYears, WeekendDays, longDate, weekendText } from '../components/Holidays.tsx';
import { Button, Confirm, Dialog, ExportButton, Failed, Field, Form, Loading, RowMenu, TableBox, saveChanges, useAttempt, useNotify } from '../components/ui.tsx';
import { plural } from '../format.ts';
import { useAccess } from '../session.ts';

type Open = { kind: 'holidays' | 'weekend' } | { kind: 'country'; country?: { id: string; name: string; weekend: number[] } } | { kind: 'type'; type?: LeaveTypeView } | { kind: 'capability'; capability?: CapabilityView } | { kind: 'delete'; title: string; path: string; note?: string };

export function CapacitySettingsPage() {
  const access = useAccess();
  const view = useQuery({ queryKey: ['capacity-settings'], queryFn: () => get<CapacitySettings>('/capacity/settings') });
  const [open, setOpen] = useState<Open>();
  const [calendar, setCalendar] = useState('');
  const notify = useNotify(), attempt = useAttempt();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const s = view.data;
  const canWrite = canAccess(access, 'capacity.setup', 'write');
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); close(); notify({ message }); };
  const calendars: CountryView[] = [{ id: '', name: 'Standard calendar', weekend: s.weekend, people: s.withoutCountry }, ...s.countries];
  const shown = calendars.find((c) => c.id === calendar) ?? calendars[0]!;
  const holidays = s.holidays.filter((h) => (h.countryId ?? '') === shown.id), plans = s.followers[shown.id || 'standard'] ?? 0;
  return (
    <main className="mx-auto grid w-full max-w-[1000px] gap-10 px-6 py-8">
      <div className="flex items-center justify-between gap-4"><h1>Capacity settings</h1><ExportButton path="/capacity/settings" /></div>
      <section className="max-w-[640px] [&_form>div:last-child]:justify-start">
        <h2 className="mb-3">Rules</h2>
        <Form key={JSON.stringify([s.sprintDays, s.pastLeaveOpen])} submit="Save rules" action={async (v, data) => {
          await saveChanges('/capacity/settings', { sprintDays: s.sprintDays, pastLeaveOpen: s.pastLeaveOpen }, { sprintDays: Number(v.sprintDays), pastLeaveOpen: data.has('pastLeaveOpen') });
          await done('Rules saved');
        }}>
          <fieldset disabled={!canWrite} className="grid gap-5">
            <Field label="Working days in a sprint" name="sprintDays" inputMode="numeric" defaultValue={s.sprintDays} hint="Used for new PIs, and when sprints are reset" className="max-w-80" />
            <label className="flex items-start gap-2"><input type="checkbox" name="pastLeaveOpen" defaultChecked={s.pastLeaveOpen} className="mt-0.5 size-4 accent-(--slate)" />People can add and change their own leave after it has started</label>
          </fieldset>
        </Form>
      </section>
      <section>
        <div className="mb-1 flex items-center justify-between gap-4"><h2>Holidays and weekends</h2>{canWrite && <Button onClick={() => setOpen({ kind: 'country' })}>Add country</Button>}</div>
        <p className="mb-4 max-w-[75ch] text-quiet">{s.countries.length ? 'People follow their country. Anyone without one follows the standard calendar.' : 'Everyone follows this calendar. If people work in places with different holidays or weekends, add a country for each.'} A plan follows one of these calendars too, chosen on its Settings page, so a holiday also lowers its cost.</p>
        <div className={s.countries.length ? 'grid items-start gap-6 md:grid-cols-[260px_minmax(0,1fr)]' : ''}>
          {s.countries.length > 0 && <ul className="overflow-hidden rounded-[8px] border border-line bg-surface [&>li:last-child>button]:border-b-0">{calendars.map((c) => <li key={c.id}>
            <button type="button" aria-pressed={c.id === shown.id} onClick={() => setCalendar(c.id)} className={`flex w-full items-baseline justify-between gap-3 border-b border-line px-3 py-2 text-left hover:bg-raised ${c.id === shown.id ? 'bg-raised font-semibold' : 'text-slate'}`}><span className="min-w-0 truncate">{c.name}</span><span className="shrink-0 font-normal text-quiet">{plural(c.people, 'person', 'people')}</span></button></li>)}</ul>}
          <div className="min-w-0">
            <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-2"><div>{s.countries.length > 0 && <h3 className="font-semibold">{shown.name}</h3>}<p>Weekend: {weekendText(shown.weekend)}. <span className="text-quiet">{plans ? `${plural(plans, 'plan follows', 'plans follow')} this calendar.` : 'No plan follows this calendar.'}</span></p></div>
              {canWrite && <div className="flex items-center gap-2"><Button onClick={() => setOpen({ kind: 'holidays' })}>Add holidays</Button>
                {shown.id ? <RowMenu label={`Actions for ${shown.name}`} items={[{ label: 'Edit', run: () => setOpen({ kind: 'country', country: shown }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', title: `Delete ${shown.name}?`, note: 'Its holidays are deleted too. This works only when nobody is in it.', path: `/capacity/countries/${shown.id}` }) }]} /> : <Button onClick={() => setOpen({ kind: 'weekend' })}>Change weekend</Button>}</div>}</div>
            {!shown.people && shown.id && canAccess(access, 'capacity.setup') && <p className="mb-3 rounded-[5px] bg-raised px-3 py-2">Nobody is in {shown.name} yet. <Link to="/capacity/teams" className="text-slate underline underline-offset-3">Choose people on Teams</Link>, then select Set country.</p>}
            {!holidays.length && <p className="text-quiet">No holidays yet, so every weekday counts as a working day.</p>}
            <HolidayYears key={shown.id} holidays={holidays} onDelete={canWrite ? (h) => setOpen({ kind: 'delete', title: `Delete ${h.name} on ${longDate(h.date)}?`, path: `/capacity/holidays/${h.id}`, note: `Capacity${plans ? ' and the cost of plans that follow this calendar are' : ' is'} worked out again without it, except in closed PIs.` }) : undefined} />
          </div>
        </div>
      </section>
      <section>
        <div className="mb-1 flex items-center justify-between gap-4"><h2>Capabilities</h2>{canWrite && <Button onClick={() => setOpen({ kind: 'capability' })}>Add capability</Button>}</div>
        <p className="mb-4 max-w-[75ch] text-quiet">The kinds of work Availability is split by. Each person and each role in a plan has one. Choose them on People, and on a plan’s Teams and rates page.</p>
        {s.capabilities.length ? <TableBox label="Capabilities"><thead><tr><th>Capability</th><th className="num">People</th><th className="num">Plans</th>{canWrite && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{s.capabilities.map((c) => <tr key={c.id}><td className="font-medium">{c.name}{c.retired && <span className="font-normal text-quiet"> retired, kept where it is used</span>}</td><td className="num">{c.people}</td><td className="num">{c.plans}</td>
            {canWrite && <td className="num py-1!"><RowMenu label={`Actions for ${c.name}`} items={[{ label: 'Rename', run: () => setOpen({ kind: 'capability', capability: c }) },
              { label: c.retired ? 'Bring back' : 'Retire', run: () => void attempt(async () => { await saveChanges(`/capacity/capabilities/${c.id}`, { retired: c.retired }, { retired: !c.retired }); await done(c.retired ? `${c.name} can be chosen again` : `${c.name} retired`); }) },
              { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', title: `Delete ${c.name}?`, path: `/capacity/capabilities/${c.id}`, note: 'This works only while no person, plan or saved version uses it. Retire it to stop it being chosen.' }) }]} /></td>}</tr>)}</tbody></TableBox> : <p className="text-quiet">No capabilities yet, so Availability shows everyone under Not set.</p>}
      </section>
      <section>
        <div className="mb-3 flex items-center justify-between"><h2>Leave types</h2>{canWrite && <Button onClick={() => setOpen({ kind: 'type' })}>Add leave type</Button>}</div>
        <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table"><thead><tr><th>Type</th><th className="num">Longest booking</th>{canWrite && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{s.types.map((t) => <tr key={t.id}><td className="font-medium">{t.name}</td><td className="num">{plural(t.maxDays, 'calendar day')}</td>{canWrite && <td className="num py-1!"><RowMenu label={`Actions for ${t.name}`} items={[{ label: 'Edit', run: () => setOpen({ kind: 'type', type: t }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', title: `Delete ${t.name}?`, path: `/capacity/leave-types/${t.id}` }) }]} /></td>}</tr>)}</tbody></table></div>
      </section>
      {open?.kind === 'holidays' && <AddHolidays to={s.countries.length ? (shown.id ? shown.name : 'the standard calendar') : undefined} path="/capacity/holidays" extra={{ countryId: shown.id }} onClose={close} onDone={done} />}
      {open?.kind === 'weekend' && <Dialog title="Change the weekend" description={`For ${s.countries.length ? 'everyone without a country' : 'everyone'}. Standard sprints also skip these days.`} onClose={close}>
        <Form submit="Save weekend" onCancel={close} action={async (_, data) => { await saveChanges('/capacity/settings', { weekend: s.weekend }, { weekend: data.getAll('weekend').map(Number) }); await done('Weekend saved'); }}><WeekendDays value={s.weekend} /></Form></Dialog>}
      {open?.kind === 'country' && <Dialog title={open.country ? `Edit ${open.country.name}` : 'Add country'} description={open.country ? undefined : 'Or a region, where holidays differ within a country.'} onClose={close}>
        <Form submit={open.country ? 'Save country' : 'Add country'} onCancel={close} action={async ({ name, copyFrom }, data) => {
          const next = { name, weekend: data.getAll('weekend').map(Number) };
          if (open.country) await saveChanges(`/capacity/countries/${open.country.id}`, { ...open.country }, next); else setCalendar((await api<{ id: string }>('POST', '/capacity/countries', { ...next, copyFrom })).id);
          await done(open.country ? 'Country saved' : `${name} added`);
        }}>
          <Field label="Name" name="name" defaultValue={open.country?.name} />
          <WeekendDays value={open.country?.weekend ?? s.weekend} />
          {!open.country && s.holidays.length > 0 && <Field label="Copy holidays from" name="copyFrom" defaultValue=""><option value="">None, start empty</option><option value="standard">Standard calendar</option>{s.countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>}
        </Form></Dialog>}
      {open?.kind === 'capability' && <Dialog title={open.capability ? `Rename ${open.capability.name}` : 'Add capability'} onClose={close}>
        <Form submit={open.capability ? 'Save name' : 'Add capability'} onCancel={close} action={async ({ name }) => { if (open.capability) await saveChanges(`/capacity/capabilities/${open.capability.id}`, { name: open.capability.name }, { name }); else await api('POST', '/capacity/capabilities', { name }); await done(open.capability ? 'Capability renamed' : `${name} added`); }}>
          <Field label="Name" name="name" defaultValue={open.capability?.name} /></Form></Dialog>}
      {open?.kind === 'type' && <Dialog title={open.type ? `Edit ${open.type.name}` : 'Add leave type'} onClose={close}>
        <Form submit={open.type ? 'Save leave type' : 'Add leave type'} onCancel={close} action={async ({ name, maxDays }) => { if (open.type) await saveChanges(`/capacity/leave-types/${open.type.id}`, { ...open.type }, { name, maxDays: Number(maxDays) }); else await api('POST', '/capacity/leave-types', { name, maxDays }); await done(open.type ? 'Leave type saved' : `${name} added`); }}>
          <Field label="Name" name="name" defaultValue={open.type?.name} /><Field label="Longest booking (calendar days)" name="maxDays" inputMode="numeric" defaultValue={open.type?.maxDays ?? 60} hint="Catches mistyped dates" /></Form></Dialog>}
      {open?.kind === 'delete' && <Confirm title={open.title} action="Delete" danger onClose={close} run={async () => { await api('DELETE', open.path); await done('Deleted'); }}>{open.note ?? 'Capacity is worked out again without it, except in closed PIs.'}</Confirm>}
    </main>
  );
}
