import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { WorkspaceView } from '@falcon/shared';
import { api, get, refresh } from '../api.ts';
import { Button, Confirm, Dialog, ExportButton, Failed, Field, Form, Loading, RowMenu, saveChanges, useNotify } from '../components/ui.tsx';
import { monthName, plural } from '../format.ts';

const MONTHS = Array.from({ length: 12 }, (_, i) => monthName(`2027-${String(i + 1).padStart(2, '0')}`, 'long'));
type Type = WorkspaceView['types'][number];
type Open = { kind: 'type'; type?: Type } | { kind: 'delete'; type: Type };

export function WorkspaceSettings() {
  const view = useQuery({ queryKey: ['workspace'], queryFn: () => get<WorkspaceView>('/settings') });
  const [open, setOpen] = useState<Open>();
  const [month, setMonth] = useState<number>();
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { timeZone, startMonth, timeZones, yearlyPlans, types } = view.data;
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); close(); setMonth(undefined); notify({ message }); };
  const moving = month !== undefined && month !== startMonth;
  return (
    <main className="grid w-full max-w-[760px] gap-10 px-6 pt-5 pb-10">
      <div className="flex items-start justify-between gap-4"><div className="min-w-0 max-sm:flex-1"><h1>Settings</h1><p className="text-quiet">These apply to everyone. Holidays and weekends are under Capacity, Settings.</p></div><ExportButton path="/settings" /></div>
      <section className="[&_form>div:last-child]:justify-start">
        <h2 className="mb-3">Dates</h2>
        <Form key={`${timeZone} ${startMonth}`} submit="Save settings" action={async (v) => { await saveChanges('/settings', { timeZone, startMonth }, { timeZone: v.timeZone, startMonth: Number(v.startMonth) }); await done('Settings saved'); }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Time zone" name="timeZone" defaultValue={timeZone} hint="Decides when a day starts, and so what is overdue">{timeZones.map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}</Field>
            <Field label="Financial year starts in" name="startMonth" defaultValue={startMonth} onChange={(e) => setMonth(Number(e.target.value))} hint="Quarters and years follow it everywhere">{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</Field>
          </div>
          {moving && yearlyPlans > 0 && <p className="rounded-[5px] bg-raised px-3 py-2">{plural(yearlyPlans, 'plan has', 'plans have')} yearly rates. A yearly rate is divided by the working days in its financial year, so {yearlyPlans === 1 ? 'its cost changes' : 'their costs change'} a little.</p>}
        </Form>
      </section>
      <section>
        <div className="mb-1 flex items-center justify-between"><h2>Worker types</h2><Button onClick={() => setOpen({ kind: 'type' })}>Add type</Button></div>
        <p className="mb-3 max-w-[70ch] text-quiet">How people are employed. Used for people in the directory and for the roles in every plan.</p>
        <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table"><thead><tr><th>Type</th><th className="num">People</th><th className="num">Plans</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{types.map((t) => <tr key={t.id}><td className="font-medium">{t.name}</td><td className="num">{t.people}</td><td className="num">{t.plans}</td>
            <td className="num py-1!"><RowMenu label={`Actions for ${t.name}`} items={[{ label: 'Rename', run: () => setOpen({ kind: 'type', type: t }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', type: t }) }]} /></td></tr>)}</tbody></table></div>
      </section>
      {open?.kind === 'type' && <Dialog title={open.type ? `Rename ${open.type.name}` : 'Add worker type'} onClose={close}>
        <Form submit={open.type ? 'Save name' : 'Add type'} onCancel={close} action={async ({ name }) => { if (open.type) await saveChanges(`/worker-types/${open.type.id}`, { name: open.type.name }, { name }); else await api('POST', '/worker-types', { name }); await done(open.type ? 'Name saved' : `${name} added`); }}>
          <Field label="Name" name="name" defaultValue={open.type?.name} {...(open.type && { hint: 'Changes everywhere it is used, including older plans' })} /></Form></Dialog>}
      {open?.kind === 'delete' && <Confirm title={`Delete ${open.type.name}?`} action="Delete type" danger onClose={close} run={async () => { await api('DELETE', `/worker-types/${open.type.id}`); await done(`${open.type.name} deleted`); }}>This works only when no person, plan or saved version uses it.</Confirm>}
    </main>
  );
}
