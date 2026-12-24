import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useParams, useSearch } from '@tanstack/react-router';
import { canAccess, hasPermission, type HistoryEntry, type HistoryView, type VersionView } from '@falcon/shared';
import { api, get, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { Button, Confirm, Dialog, Failed, Field, Form, Loading, useNotify, ExportButton } from '../components/ui.tsx';
import { date, dateTime, moneyExact } from '../format.ts';
import { useAccess } from '../session.ts';

const DONE: Record<string, string> = { create: 'added', change: 'changed', delete: 'deleted', archive: 'archived', restore: 'restored', duplicate: 'created as a copy', commit: 'committed', uncommit: 'uncommitted', save: 'saved' };
const FIELD: Record<string, string> = { startDate: 'Start', endDate: 'End', targetDate: 'Date', costExcluded: 'Excluded from cost', costGroup: 'Cost group', yearlyIncrease: 'Yearly increase %', unit: 'Charged by', inside: 'Inside' };
const sentence = (key: string) => FIELD[key] ?? key[0]!.toUpperCase() + key.slice(1);
const show = (v: unknown) => (v === null || v === '' || v === undefined ? 'nothing' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : /^\d{4}-\d\d-\d\d$/.test(String(v)) ? date(String(v)) : String(v));

function Detail({ entry }: { entry: HistoryEntry }) {
  const changes = entry.costs ?? entry.changes ?? {};
  const pairs = Object.entries(changes).filter((c): c is [string, { from: unknown; to: unknown }] => !!c[1] && typeof c[1] === 'object' && 'to' in (c[1] as object));
  if (pairs.length) return <>{pairs.map(([k, c]) => <div key={k}>{sentence(k)}: {show(c.from)} to <strong className="font-medium">{show(c.to)}</strong></div>)}</>;
  if (entry.record === 'rate' && entry.costs?.amount) return <>{String(entry.costs.currency)} {moneyExact(String(entry.costs.amount))} per {String(entry.costs.unit)} from {show(entry.costs.startDate)}</>;
  if (changes.copiedFrom) return <>Copied from {String(changes.copiedFrom)}</>;
  return null;
}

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
  const { versions, entries, users, records } = view.data;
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
          <FilterBar filter={filter} fields={[{ key: 'user', label: 'Changed by', options: users }, { key: 'record', label: 'What', options: records.map((r) => ({ value: r, label: sentence(r) })) }, { key: 'from', label: 'From', type: 'date' }, { key: 'to', label: 'To', type: 'date' }]} /></div>
        {entries.length ? <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead>
          <tbody>{entries.map((e) => <tr key={e.id}><td className="whitespace-nowrap">{dateTime(e.at)}</td><td>{e.username}</td><td>{sentence(e.record)} <strong className="font-medium">{e.costs?.item ? `${String(e.costs.item)} on ${e.label}` : e.label}</strong> {DONE[e.action] ?? e.action}</td><td><Detail entry={e} /></td></tr>)}</tbody></table></div>
          : <p className="text-quiet">No changes match these filters.</p>}
        {entries.length === 300 && <p className="mt-2 text-quiet">Showing the latest 300. Use the filters to find older ones.</p>}
      </section>
      {saving && <Dialog title="Save version" description="Keeps the whole plan as it is now." onClose={() => setSaving(false)}>
        <Form submit="Save version" onCancel={() => setSaving(false)} action={async (v) => { await api('POST', `/plans/${planId}/versions`, v); await refresh(); setSaving(false); notify({ message: 'Version saved' }); }}><Field label="Name" name="name" placeholder="Approved by steering group" /></Form></Dialog>}
      {restoring && <Confirm title={`Restore ${restoring.name}?`} action="Restore version" anyway="Restore anyway" onClose={() => setRestoring(undefined)} run={async (confirmed) => { await api('POST', `/plans/${planId}/versions/${restoring.id}/restore`, { confirmed }); await refresh(); notify({ message: `${restoring.name} restored` }); }}>
        The plan's work, teams, people assignments, rates and milestones go back to how they were on {dateTime(restoring.createdAt)}. Actuals stay as recorded. What you have now is saved as a version first, so you can undo this.</Confirm>}
    </main>
  );
}
