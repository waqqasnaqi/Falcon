import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { canAccess, hasPermission, type PiView, type PisView } from '@falcon/shared';
import { api, get, refresh } from '../api.ts';
import { Button, Confirm, Dialog, Empty, ExportButton, Failed, Field, Form, Loading, RowMenu, StatusDot, saveChanges, useAttempt, useNotify } from '../components/ui.tsx';
import { date, dateRange, localToday, plural } from '../format.ts';
import { useAccess } from '../session.ts';

type Open = { kind: 'pi'; pi?: PiView } | { kind: 'sprints' | 'reset' | 'close' | 'delete'; pi: PiView };
const ORDER = ['Active', 'Draft', 'Closed'];
const time = (iso: string) => Date.parse(iso) / 86_400_000;

export function Pis() {
  const access = useAccess();
  const view = useQuery({ queryKey: ['pis'], queryFn: () => get<PisView>('/capacity/pis') });
  const [open, setOpen] = useState<Open>();
  const notify = useNotify();
  const attempt = useAttempt();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { sprintDays } = view.data;
  const pis = view.data.pis.toSorted((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const canWrite = canAccess(access, 'capacity.pi', 'write'), canManage = canWrite && hasPermission(access, 'manage-pi');
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); close(); notify({ message }); };
  const setStatus = (pi: PiView, status: string) => attempt(async () => { await api('POST', `/capacity/pis/${pi.id}/status`, { status }); await done(status === 'Closed' ? `${pi.name} closed` : pi.status === 'Closed' ? `${pi.name} reopened` : `${pi.name} is active`); });
  const pi = open?.pi;
  return (
    <main className="mx-auto grid w-full max-w-[1180px] gap-10 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4"><h1>PIs and sprints</h1><div className="flex gap-2"><ExportButton path="/capacity/pis" />{canWrite && <Button variant="main" onClick={() => setOpen({ kind: 'pi' })}>Add PI</Button>}</div></div>
      {!pis.length && <Empty title="No PIs yet">{canWrite ? `Add a PI with its dates, and Falcon divides it into sprints of ${sprintDays} working days.` : 'A capacity manager can add them.'} Without one, capacity is still shown by day, month and quarter.</Empty>}
      {pis.map((p) => (
        <section key={p.id} aria-label={p.name}>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="flex items-center gap-2">{p.name}<span className="flex items-center gap-1.5 text-[14px] font-normal text-quiet"><StatusDot status={p.status} />{p.status}</span></h2>
              <p className="text-quiet">{dateRange(p.startDate, p.endDate)}, {p.activeCapacity}% active capacity{p.customised && ', with its own sprint dates'}</p>{p.description && <p className="mt-1 max-w-[75ch]">{p.description}</p>}</div>
            <div className="flex items-center gap-2">
              <Link to="/capacity/days" search={{ pi: p.id, by: 'sprint' }} className="text-slate underline underline-offset-3">See capacity</Link>
              {canManage && p.status === 'Draft' && <Button onClick={() => setStatus(p, 'Active')}>Activate</Button>}
              {canManage && p.status === 'Active' && <Button onClick={() => setOpen({ kind: 'close', pi: p })}>Close PI</Button>}
              {canManage && p.status === 'Closed' && <Button onClick={() => setStatus(p, 'Active')}>Reopen</Button>}
              {canWrite && p.status !== 'Closed' && <RowMenu label={`Actions for ${p.name}`} items={[{ label: 'Edit PI', run: () => setOpen({ kind: 'pi', pi: p }) }, { label: 'Edit sprints', run: () => setOpen({ kind: 'sprints', pi: p }) }, p.customised && { label: 'Reset sprints', run: () => setOpen({ kind: 'reset', pi: p }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', pi: p }) }]} />}
            </div>
          </div>
          <SprintStrip pi={p} />
          <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
            <thead><tr><th>Sprint</th><th>Dates</th><th className="num">Working days</th><th className="num">Active capacity</th><th className="num">People changed</th></tr></thead>
            <tbody>{p.sprints.map((s) => <tr key={s.id}><td className="font-medium">{s.name}</td><td className="whitespace-nowrap">{dateRange(s.startDate, s.endDate)}</td><td className="num">{s.workingDays}</td><td className={`num ${s.activeCapacity === null ? 'text-quiet' : ''}`}>{s.activeCapacity ?? p.activeCapacity}%</td><td className="num">{s.overrides || <span className="text-quiet">0</span>}</td></tr>)}</tbody></table></div>
        </section>))}
      {open?.kind === 'pi' && <Dialog title={pi ? `Edit ${pi.name}` : 'Add PI'} description={pi ? (pi.customised ? 'It has its own sprint dates, so they stay where they are.' : 'If you change the dates, its sprints follow.') : `Falcon divides it into sprints of ${sprintDays} working days. You can rearrange them afterwards.`} onClose={close}>
        <Form submit={pi ? 'Save PI' : 'Add PI'} anyway="Remove them and save" onCancel={close} action={async (v, _, confirmed) => {
          if (pi) await saveChanges(`/capacity/pis/${pi.id}`, { ...pi }, { ...v, activeCapacity: v.activeCapacity === String(pi.activeCapacity) ? pi.activeCapacity : v.activeCapacity }, { confirmed }); else await api('POST', '/capacity/pis', v);
          await done(pi ? 'PI saved' : `${v.name} added`);
        }}>
          <Field label="Name" name="name" defaultValue={pi?.name} />
          <div className="grid grid-cols-2 gap-4"><Field label="Start date" name="startDate" type="date" defaultValue={pi?.startDate} /><Field label="End date" name="endDate" type="date" defaultValue={pi?.endDate} /></div>
          <Field label="Active capacity (%)" name="activeCapacity" inputMode="decimal" defaultValue={pi?.activeCapacity ?? 100} hint="How much of a working day goes to planned work, once meetings and support are taken out" />
          <Field label="Description" name="description" long defaultValue={pi?.description} />
        </Form></Dialog>}
      {open?.kind === 'sprints' && <SprintsDialog pi={open.pi} onClose={close} onDone={() => done('Sprints saved')} />}
      {open?.kind === 'reset' && <Confirm title={`Reset the sprints of ${pi!.name}?`} action="Reset sprints" anyway="Remove them and reset" onClose={close} run={async (confirmed) => { await api('POST', `/capacity/pis/${pi!.id}/reset`, { confirmed }); await done('Sprints reset'); }}>They go back to {sprintDays} working days each. Changes made for people stay with the sprint in the same position.</Confirm>}
      {open?.kind === 'close' && <Confirm title={`Close ${pi!.name}?`} action="Close PI" onClose={close} run={async () => { await api('POST', `/capacity/pis/${pi!.id}/status`, { status: 'Closed' }); await done(`${pi!.name} closed`); }}>{localToday() <= pi!.endDate ? `It does not end until ${date(pi!.endDate)}. ` : ''}Its capacity figures are kept as they are now, so later leave or team changes do not alter them. You can reopen it.</Confirm>}
      {open?.kind === 'delete' && <Confirm title={`Delete ${pi!.name}?`} action="Delete" danger onClose={close} run={async () => { await api('DELETE', `/capacity/pis/${pi!.id}`); await done(`${pi!.name} deleted`); }}>Its {plural(pi!.sprints.length, 'sprint')} go too. People, leave and teams are not affected.</Confirm>}
    </main>
  );
}

function SprintStrip({ pi }: { pi: PiView }) {
  const [from, length, today] = [time(pi.startDate), time(pi.endDate) + 1 - time(pi.startDate), localToday()];
  const at = (iso: string) => `${((time(iso) - from) / length) * 100}%`;
  return (
    <div aria-hidden className="relative mb-3 h-8 max-sm:hidden">
      {pi.sprints.map((s) => <span key={s.id} title={`${s.name}, ${dateRange(s.startDate, s.endDate)}`} className="absolute inset-y-0 flex items-center overflow-hidden rounded-[4px] bg-bar/45 px-2 text-[13px] whitespace-nowrap" style={{ left: at(s.startDate), width: `calc(${((time(s.endDate) + 1 - time(s.startDate)) / length) * 100}% - 2px)` }}>{time(s.endDate) - time(s.startDate) > 6 && s.name}</span>)}
      {today >= pi.startDate && today <= pi.endDate && <span className="absolute -inset-y-1 w-0.5 bg-eye" style={{ left: at(today) }} />}
    </div>
  );
}

function SprintsDialog({ pi, onClose, onDone }: { pi: PiView; onClose: () => void; onDone: () => Promise<void> }) {
  const tidy = pi.sprints.map(({ id, name, startDate, endDate, activeCapacity }) => ({ id: id as string | null, name, startDate, endDate, activeCapacity: activeCapacity as number | string | null }));
  const [rows, setRows] = useState(tidy.map((s, i) => ({ ...s, key: i })));
  const set = (key: number, change: object) => setRows(rows.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const add = () => setRows([...rows, { key: Math.max(-1, ...rows.map((r) => r.key)) + 1, id: null, name: `Sprint ${rows.length + 1}`, startDate: '', endDate: '', activeCapacity: null }]);
  return (
    <Dialog side title={`Sprints in ${pi.name}`} description={`${dateRange(pi.startDate, pi.endDate)}. Sprints cannot overlap, but there can be days between them.`} onClose={onClose}>
      <Form submit="Save sprints" anyway="Remove them and save" onCancel={onClose} action={async (_, __, confirmed) => {
        await saveChanges(`/capacity/pis/${pi.id}`, { sprints: tidy }, { sprints: rows.map(({ key: _k, ...r }) => ({ ...r, activeCapacity: r.activeCapacity === '' || r.activeCapacity === null ? null : Number(r.activeCapacity) })) }, { confirmed });
        await onDone();
      }}>
        <div className="grid gap-4">{rows.map((r) => (
          <fieldset key={r.key} className="grid grid-cols-2 items-end gap-2 border-b border-line pb-4 sm:grid-cols-[1fr_9rem_9rem_5rem_auto] sm:border-0 sm:pb-0"><legend className="sr-only">{r.name}</legend>
            <label className="grid gap-1 text-[13px] text-quiet">Name<input className="control" value={r.name} onChange={(e) => set(r.key, { name: e.target.value })} /></label>
            <label className="grid gap-1 text-[13px] text-quiet">From<input type="date" className="control" value={r.startDate} onChange={(e) => set(r.key, { startDate: e.target.value })} /></label>
            <label className="grid gap-1 text-[13px] text-quiet">To<input type="date" className="control" value={r.endDate} onChange={(e) => set(r.key, { endDate: e.target.value })} /></label>
            <label className="grid gap-1 text-[13px] text-quiet">Active %<input inputMode="decimal" className="control" placeholder={String(pi.activeCapacity)} value={r.activeCapacity ?? ''} onChange={(e) => set(r.key, { activeCapacity: e.target.value })} /></label>
            <Button variant="quiet" aria-label={`Remove ${r.name}`} className="px-2!" onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>Remove</Button>
          </fieldset>))}</div>
        <Button className="justify-self-start" onClick={add}>Add sprint</Button>
      </Form>
    </Dialog>
  );
}
