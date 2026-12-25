import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useParams, useSearch } from '@tanstack/react-router';
import { MILESTONE_STATUSES, canAccess, type MilestoneView, type MilestonesView, type PersonName } from '@falcon/shared';
import { api, get, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { Button, Confirm, Dialog, Empty, ExportButton, Failed, Field, Form, Loading, RowMenu, StatusDot, saveChanges, useNotify } from '../components/ui.tsx';
import { date } from '../format.ts';
import { useAccess } from '../session.ts';

export function Milestones() {
  const { plan: planId } = useParams({ from: '/plans/$plan/milestones' });
  const filter = useSearch({ from: '/plans/$plan/milestones' });
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['milestones', planId, query], queryFn: () => get<MilestonesView>(`/plans/${planId}/milestones?${query}`), placeholderData: keepPreviousData });
  const canWrite = canAccess(useAccess(), 'plan.milestones', 'write');
  const [open, setOpen] = useState<'new' | MilestoneView>();
  const [deleting, setDeleting] = useState<MilestoneView>();
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { milestones, total, lines, owners } = view.data;
  const done = async (message: string) => { await refresh(); setOpen(undefined); notify({ message }); };
  return (
    <main className="mx-auto w-full max-w-[1280px] px-6 py-8">
      <div className="mb-4 flex items-center justify-between gap-4">
        <h1>Milestones</h1>
        <div className="flex gap-2"><ExportButton path={`/plans/${planId}/milestones?${query}`} />{canWrite && <Button variant="main" onClick={() => setOpen('new')}>Add milestone</Button>}</div>
      </div>
      {total > 0 && <div className="mb-5"><FilterBar filter={filter} fields={[
            { key: 'q', label: 'Search', type: 'search' }, { key: 'status', label: 'Status', many: true, options: MILESTONE_STATUSES }, { key: 'overdue', label: 'Due', options: [{ value: 'yes', label: 'Overdue only' }] },
            ...(owners.length ? [{ key: 'owner', label: 'Owner', many: true, options: owners.map((o) => ({ value: o.id, label: o.name })) }] : []),
            { key: 'workstream', label: 'Workstream', many: true, options: [...new Set(lines.map((l) => l.workstream))] }, { key: 'line', label: 'Line', many: true, more: true, options: lines.map((l) => ({ value: l.id, label: l.name })) }, { key: 'dates', label: 'Dates', type: 'dates', plan: view.data.plan }]} /></div>}
      {!milestones.length ? <Empty title={total ? 'No milestones match these filters' : 'No milestones yet'}>{total ? 'Change or clear the filters to see more.' : 'Add the dates that matter. Link one to a line and it also appears on the project plan.'}</Empty> : (
        <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
          <thead><tr><th>Date</th><th>Milestone</th><th>Status</th><th>Owner</th><th>Line</th><th>Notes</th>{canWrite && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{milestones.map((m) => (
            <tr key={m.id}>
              <td className="whitespace-nowrap">{date(m.targetDate)}{m.overdue && <span className="block text-[13px] text-bad">Overdue</span>}</td>
              <td className="font-medium">{m.name}</td><td><span className="inline-flex items-center gap-2 whitespace-nowrap"><StatusDot status={m.status} />{m.status}</span></td>
              <td>{m.ownerName}</td><td>{m.lineName}{m.workstream && <span className="block text-[13px] text-quiet">{m.workstream}</span>}</td><td className="max-w-[36ch] whitespace-pre-line">{m.notes}</td>
              {canWrite && <td className="num py-1!"><RowMenu label={`Actions for ${m.name}`} items={[{ label: 'Edit', run: () => setOpen(m) }, { label: 'Delete', danger: true, run: () => setDeleting(m) }]} /></td>}
            </tr>))}</tbody></table></div>
      )}
      {open && <MilestoneDialog planId={planId} view={view.data} milestone={open === 'new' ? undefined : open} onClose={() => setOpen(undefined)} onDone={done} />}
      {deleting && <Confirm title={`Delete ${deleting.name}?`} action="Delete milestone" danger onClose={() => setDeleting(undefined)} run={async () => { await api('DELETE', `/plans/${planId}/milestones/${deleting.id}`); await done('Milestone deleted'); }}>It will also disappear from the project plan.</Confirm>}
    </main>
  );
}

export function MilestoneDialog({ planId, view, milestone: m, onClose, onDone }: { planId: string; view: MilestonesView; milestone?: MilestoneView; onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const people = useQuery({ queryKey: ['person-names'], queryFn: () => get<PersonName[]>('/people/names') });
  // Keep the current line and owner on offer even if the line is archived or the person has left.
  const lines = m?.lineId && !view.lines.some((l) => l.id === m.lineId) ? [{ id: m.lineId, name: `${m.lineName} (archived)`, workstream: '' }, ...view.lines] : view.lines;
  if (people.isPending) return null;
  return (
    <Dialog title={m ? 'Edit milestone' : 'Add milestone'} onClose={onClose}>
      <Form submit={m ? 'Save milestone' : 'Add milestone'} onCancel={onClose} action={async (v) => {
        if (m) await saveChanges(`/plans/${planId}/milestones/${m.id}`, { ...m }, v); else await api('POST', `/plans/${planId}/milestones`, v);
        await onDone(m ? 'Milestone saved' : 'Milestone added');
      }}>
        <Field label="Name" name="name" defaultValue={m?.name} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Target date" name="targetDate" type="date" min={view.plan.startDate} max={view.plan.endDate} defaultValue={m?.targetDate} />
          <Field label="Status" name="status" defaultValue={m?.status ?? 'Planned'}>{MILESTONE_STATUSES.map((s) => <option key={s}>{s}</option>)}</Field>
        </div>
        <Field label="Line" name="lineId" defaultValue={m?.lineId ?? ''}><option value="">Not linked</option>{lines.map((l) => <option key={l.id} value={l.id}>{l.workstream && `${l.workstream}: `}{l.name}</option>)}</Field>
        <Field label="Owner" name="ownerId" defaultValue={m?.ownerId ?? ''} hint={people.data?.length ? undefined : 'Owners come from the people directory, which is empty'}><option value="">No owner</option>{people.data?.filter((p) => p.active || p.id === m?.ownerId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field>
        <Field label="Notes" name="notes" long defaultValue={m?.notes} />
      </Form>
    </Dialog>
  );
}
