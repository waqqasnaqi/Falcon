import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { canAccess, type CapacitySettings, type HolidayReport, type LeaveTypeView } from '@falcon/shared';
import { api, get, refresh } from '../api.ts';
import { Button, Confirm, Dialog, ExportButton, Failed, Field, Form, Loading, RowMenu, saveChanges, useNotify } from '../components/ui.tsx';
import { localToday, plural } from '../format.ts';
import { useAccess } from '../session.ts';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
type Open = { kind: 'holidays' } | { kind: 'type'; type?: LeaveTypeView } | { kind: 'delete'; title: string; path: string };
const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

export function CapacitySettingsPage() {
  const access = useAccess();
  const view = useQuery({ queryKey: ['capacity-settings'], queryFn: () => get<CapacitySettings>('/capacity/settings') });
  const [open, setOpen] = useState<Open>();
  const [report, setReport] = useState<HolidayReport>();
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const s = view.data;
  const canWrite = canAccess(access, 'capacity.setup', 'write');
  const close = () => { setOpen(undefined); setReport(undefined); };
  const done = async (message: string) => { await refresh(); close(); notify({ message }); };
  const years = [...Map.groupBy(s.holidays, (h) => h.date.slice(0, 4))].sort(([a], [b]) => b.localeCompare(a));
  const thisYear = localToday().slice(0, 4);
  return (
    <main className="mx-auto grid w-full max-w-[1000px] gap-10 px-6 py-8">
      <div className="flex items-center justify-between gap-4"><h1>Capacity settings</h1><ExportButton path="/capacity/settings" /></div>
      <section className="max-w-[640px] [&_form>div:last-child]:justify-start">
        <h2 className="mb-3">Working time</h2>
        <Form key={JSON.stringify([s.weekend, s.sprintDays, s.pastLeaveOpen])} submit="Save working time" action={async (v, data) => {
          await saveChanges('/capacity/settings', { weekend: s.weekend, sprintDays: s.sprintDays, pastLeaveOpen: s.pastLeaveOpen }, { weekend: data.getAll('weekend').map(Number), sprintDays: Number(v.sprintDays), pastLeaveOpen: data.has('pastLeaveOpen') });
          await done('Working time saved');
        }}>
          <fieldset disabled={!canWrite} className="grid gap-5">
            <div role="group" aria-labelledby="weekend"><p id="weekend" className="mb-1.5 font-medium">Weekend</p><div className="flex flex-wrap gap-x-5 gap-y-2">{WEEKDAYS.map((d, i) => <label key={d} className="flex items-center gap-2"><input type="checkbox" name="weekend" value={i + 1} defaultChecked={s.weekend.includes(i + 1)} className="size-4 accent-(--slate)" />{d}</label>)}</div></div>
            <Field label="Working days in a sprint" name="sprintDays" inputMode="numeric" defaultValue={s.sprintDays} hint="Used for new PIs, and when sprints are reset" className="max-w-80" />
            <label className="flex items-start gap-2"><input type="checkbox" name="pastLeaveOpen" defaultChecked={s.pastLeaveOpen} className="mt-0.5 size-4 accent-(--slate)" />People can add and change their own leave after it has started</label>
          </fieldset>
        </Form>
      </section>
      <section>
        <div className="mb-3 flex items-center justify-between"><h2>Holidays</h2>{canWrite && <Button onClick={() => setOpen({ kind: 'holidays' })}>Add holidays</Button>}</div>
        {!years.length && <p className="text-quiet">None yet, so every weekday counts as a working day. These are separate from each plan's own calendar, which is used for costs.</p>}
        {years.map(([year, list]) => <details key={year} open={year >= thisYear} className="mb-2 rounded-[8px] border border-line bg-surface"><summary className="px-3 py-2 font-medium">{year} <span className="font-normal text-quiet">{plural(list.length, 'holiday')}</span></summary>
          <ul>{list.map((h) => <li key={h.date} className="flex items-center justify-between gap-3 border-t border-line py-1 pr-2 pl-3"><span className="grid flex-1 gap-x-4 py-1 sm:grid-cols-[13rem_1fr]"><span className="text-quiet">{longDate(h.date)}</span>{h.name}</span>
            {canWrite && <Button variant="quiet" className="h-7! px-2!" aria-label={`Delete ${h.name} on ${longDate(h.date)}`} onClick={() => setOpen({ kind: 'delete', title: `Delete ${h.name}?`, path: `/capacity/holidays/${h.date}` })}>Delete</Button>}</li>)}</ul></details>)}
      </section>
      <section>
        <div className="mb-3 flex items-center justify-between"><h2>Leave types</h2>{canWrite && <Button onClick={() => setOpen({ kind: 'type' })}>Add leave type</Button>}</div>
        <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table"><thead><tr><th>Type</th><th className="num">Longest booking</th>{canWrite && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{s.types.map((t) => <tr key={t.id}><td className="font-medium">{t.name}</td><td className="num">{plural(t.maxDays, 'calendar day')}</td>{canWrite && <td className="num py-1!"><RowMenu label={`Actions for ${t.name}`} items={[{ label: 'Edit', run: () => setOpen({ kind: 'type', type: t }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', title: `Delete ${t.name}?`, path: `/capacity/leave-types/${t.id}` }) }]} /></td>}</tr>)}</tbody></table></div>
      </section>
      {open?.kind === 'holidays' && <Dialog title="Add holidays" description="One on each line: the date, then the name. You can paste a whole year." onClose={close}>
        {report ? <div className="grid gap-4"><p>{plural(report.added, 'holiday')} added. {plural(report.skipped.length, 'line was', 'lines were')} left out:</p><ul className="grid gap-2">{report.skipped.map((x, i) => <li key={i} className="border-b border-line pb-2"><span className="block font-medium">{x.line}</span><span className="text-bad">{x.reason}</span></li>)}</ul><Button className="justify-self-end" onClick={close}>Done</Button></div>
          : <Form submit="Add holidays" onCancel={close} action={async (v) => { const r = await api<HolidayReport>('POST', '/capacity/holidays', v); if (!r.skipped.length) return done(`${plural(r.added, 'holiday')} added`); await refresh(); setReport(r); }}>
            <Field label="Holidays" name="lines" long hint={'Such as 2 Dec 2027, National Day'} /></Form>}
      </Dialog>}
      {open?.kind === 'type' && <Dialog title={open.type ? `Edit ${open.type.name}` : 'Add leave type'} onClose={close}>
        <Form submit={open.type ? 'Save leave type' : 'Add leave type'} onCancel={close} action={async ({ name, maxDays }) => { if (open.type) await saveChanges(`/capacity/leave-types/${open.type.id}`, { ...open.type }, { name, maxDays: Number(maxDays) }); else await api('POST', '/capacity/leave-types', { name, maxDays }); await done(open.type ? 'Leave type saved' : `${name} added`); }}>
          <Field label="Name" name="name" defaultValue={open.type?.name} /><Field label="Longest booking (calendar days)" name="maxDays" inputMode="numeric" defaultValue={open.type?.maxDays ?? 60} hint="Catches mistyped dates" /></Form></Dialog>}
      {open?.kind === 'delete' && <Confirm title={open.title} action="Delete" danger onClose={close} run={async () => { await api('DELETE', open.path); await done('Deleted'); }}>Capacity is worked out again without it, except in closed PIs.</Confirm>}
    </main>
  );
}
