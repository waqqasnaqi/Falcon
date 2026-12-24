import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useParams, useSearch } from '@tanstack/react-router';
import { canAccess, hasPermission, type HistoryView, type VersionView } from '@falcon/shared';
import { api, get, refresh, toQuery } from '../api.ts';
import { Changes, actionName, sentence } from '../components/Changes.tsx';
import { FilterBar } from '../components/FilterBar.tsx';
import { Button, Confirm, Dialog, Failed, Field, Form, Loading, useNotify, ExportButton } from '../components/ui.tsx';
import { dateTime } from '../format.ts';
import { useAccess } from '../session.ts';

export function History() {
  const { plan: planId } = useParams({ from: '/plans/$plan/history' });
  const filter = useSearch({ from: '/plans/$plan/history' });
  const query = toQuery(filter);
  const access = useAccess();
  const view = useQuery({ queryKey: ['history', planId, query], queryFn: () => get<HistoryView>(`/plans/${planId}/history?${query}`), placeholderData: keepPreviousData });
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState<VersionView>();
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { versions, entries, users, records, actions } = view.data;
  const canWrite = canAccess(access, 'plan.audit', 'write');
  const canRestore = canWrite && hasPermission(access, 'delete-plan');
  return (
    <main className="mx-auto grid w-full max-w-[1180px] gap-10 px-6 py-8">
      <div className="flex items-center justify-between gap-4"><h1>History</h1><ExportButton path={`/plans/${planId}/history?${query}`} /></div>
      <section>
        <div className="mb-3 flex items-center justify-between"><h2>Saved versions</h2>{canWrite && <Button onClick={() => setSaving(true)}>Save version</Button>}</div>
        {versions.length ? <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
          <thead><tr><th>Version</th><th>Saved</th><th>By</th><th className="num">Lines</th>{canRestore && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{versions.map((v) => <tr key={v.id}><td className="font-medium">{v.name}</td><td>{dateTime(v.createdAt)}</td><td>{v.createdBy}</td><td className="num">{v.lineCount}</td>
            {canRestore && <td className="num"><button type="button" aria-label={`Restore ${v.name}`} className="text-slate underline underline-offset-3" onClick={() => setRestoring(v)}>Restore</button></td>}</tr>)}</tbody></table></div>
          : <p className="text-quiet">{canWrite ? 'Save a version before a big change or once a plan is approved, so you can come back to it.' : 'No versions saved yet.'}</p>}
      </section>
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-4"><h2>Changes</h2>
          <FilterBar filter={filter} fields={[{ key: 'user', label: 'Changed by', many: true, options: users }, { key: 'record', label: 'What', many: true, options: records.map((r) => ({ value: r, label: sentence(r) })) }, { key: 'action', label: 'Change', many: true, options: actions.map((a) => ({ value: a, label: actionName(a) })) }, { key: 'dates', label: 'Dates', type: 'dates' }]} /></div>
        <Changes entries={entries} />
        {entries.length === 300 && <p className="mt-2 text-quiet">Showing the latest 300. Use the filters to find older ones.</p>}
      </section>
      {saving && <Dialog title="Save version" description="Keeps the whole plan as it is now." onClose={() => setSaving(false)}>
        <Form submit="Save version" onCancel={() => setSaving(false)} action={async (v) => { await api('POST', `/plans/${planId}/versions`, v); await refresh(); setSaving(false); notify({ message: 'Version saved' }); }}><Field label="Name" name="name" placeholder="Approved by steering group" /></Form></Dialog>}
      {restoring && <Confirm title={`Restore ${restoring.name}?`} action="Restore version" anyway="Restore anyway" onClose={() => setRestoring(undefined)} run={async (confirmed) => { await api('POST', `/plans/${planId}/versions/${restoring.id}/restore`, { confirmed }); await refresh(); notify({ message: `${restoring.name} restored` }); }}>
        The plan's work, teams, people assignments, rates and milestones go back to how they were on {dateTime(restoring.createdAt)}. Actuals stay as recorded. What you have now is saved as a version first, so you can undo this.</Confirm>}
    </main>
  );
}
