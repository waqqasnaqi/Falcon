import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import type { WorkspaceHistoryView } from '@falcon/shared';
import { get, toQuery } from '../api.ts';
import { Changes, actionName, sentence } from '../components/Changes.tsx';
import { FilterBar } from '../components/FilterBar.tsx';
import { ExportButton, Failed, Loading } from '../components/ui.tsx';

export function WorkspaceHistory() {
  const filter = useSearch({ from: '/history' });
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['workspace-history', query], queryFn: () => get<WorkspaceHistoryView>(`/history?${query}`), placeholderData: keepPreviousData });
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { entries, total, users, records, actions, plans } = view.data;
  return (
    <main className="w-full max-w-[1600px] px-6 pt-5 pb-10">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4"><div className="min-w-0 max-sm:flex-1"><h1>History</h1><p className="text-quiet">Every change in Falcon, in plans and outside them. Kept for good, and nobody can edit it.</p></div><ExportButton path={`/history?${query}`} /></div>
      <div className="mb-5"><FilterBar filter={filter} fields={[
        { key: 'user', label: 'Changed by', many: true, options: users }, { key: 'plan', label: 'Plan', many: true, options: [{ value: 'none', label: 'Outside plans' }, ...plans.map((p) => ({ value: p.id, label: p.name }))] },
        { key: 'record', label: 'What', many: true, options: records.map((r) => ({ value: r, label: sentence(r) })) }, { key: 'action', label: 'Change', many: true, options: actions.map((a) => ({ value: a, label: actionName(a) })) }, { key: 'dates', label: 'Dates', type: 'dates' }]} /></div>
      <div className={view.isPlaceholderData ? 'stale' : ''}><Changes entries={entries} plans /></div>
      {total > entries.length && <p className="mt-2 text-quiet">Showing the latest {entries.length} of {total}. Use the filters to find older ones, or export them all to Excel.</p>}
    </main>
  );
}
