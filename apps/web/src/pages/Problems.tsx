import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import type { ProblemKind, ProblemsView, ProblemView } from '@falcon/shared';
import { api, get, messageOf, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { Button, Empty, ExportButton, Failed, Loading, TableBox, useNotify } from '../components/ui.tsx';
import { dateTime } from '../format.ts';

const KINDS: Record<ProblemKind, string> = { request: 'On the server', browser: 'In someone’s browser', copy: 'Safety copies', disk: 'Disk space', stop: 'Stopping' };

export function Problems() {
  const filter = useSearch({ from: '/problems' });
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['problems', query], queryFn: () => get<ProblemsView>(`/problems?${query}`), placeholderData: keepPreviousData, refetchInterval: 60_000 });
  const notify = useNotify();
  const [busy, setBusy] = useState<string>();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { problems, alerts } = view.data;
  const work = async (name: string, done: string, run: () => Promise<unknown>) => { setBusy(name); try { await run(); notify({ message: done }); } catch (e) { notify({ message: messageOf(e), bad: true }); } finally { setBusy(undefined); await refresh(); } };
  const filtered = !!(filter.kind || filter.dates || filter.from || filter.to);
  return (
    <main className="w-full max-w-[1600px] px-6 pt-5 pb-10">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 max-sm:flex-1"><h1>Problems</h1><p className="max-w-[72ch] text-quiet">What went wrong inside Falcon, newest first. Repeats are counted together, and anything not seen for 90 days is cleared.</p></div>
        <ExportButton path={`/problems?${query}`} />
      </div>
      <section aria-label="Alerts" className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[8px] border border-line bg-surface px-4 py-3">
        {alerts.to ? <>
          <p className="max-w-[80ch]">New problems are sent to <strong className="font-semibold">{alerts.to}</strong>.
            {alerts.error ? <span className="block text-bad">The last alert did not arrive: {alerts.error}. Falcon tries again within the hour.</span> : alerts.lastAt && <span className="block text-quiet">Last sent {dateTime(alerts.lastAt)}</span>}</p>
          <Button disabled={!!busy} onClick={() => work('test', 'Test alert sent', () => api('POST', '/problems/test'))}>{busy === 'test' ? 'Sending…' : 'Send a test alert'}</Button>
        </> : <p className="max-w-[80ch]"><strong className="block font-semibold text-warn">Nobody is told about new problems</strong>They appear only on this page. To send them to Slack, Teams or Google Chat, set <code>ALERT_WEBHOOK_URL</code> on the server to the address of an incoming webhook, then restart Falcon.</p>}
      </section>
      <div className="mb-5"><FilterBar filter={filter} fields={[
        { key: 'show', label: 'Show', all: 'Not fixed', options: [{ value: 'fixed', label: 'Fixed' }, { value: 'all', label: 'All' }] },
        { key: 'kind', label: 'Where', many: true, options: Object.entries(KINDS).map(([value, label]) => ({ value, label })) }, { key: 'dates', label: 'Dates', type: 'dates' }]} /></div>
      {!problems.length ? <Empty title={filtered ? 'No problems match these filters' : filter.show === 'fixed' ? 'Nothing has been marked as fixed' : 'No problems'}>{filtered ? 'Change or clear the filters to see more.' : filter.show ? '' : 'Everything Falcon keeps an eye on is working.'}</Empty>
        : <div className={view.isPlaceholderData ? 'stale' : ''}><TableBox label="Problems">
          <thead><tr><th className="num">Number</th><th>What happened</th><th className="num">Times</th><th>First</th><th>Last</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{problems.map((p) => <Row key={p.id} p={p} busy={!!busy} fix={() => work(`fix ${p.id}`, 'Marked as fixed', () => api('POST', `/problems/${p.id}/fixed`))} />)}</tbody>
        </TableBox></div>}
    </main>
  );
}

function Row({ p, busy, fix }: { p: ProblemView; busy: boolean; fix: () => void }) {
  return <tr>
    <td className="num text-quiet">{p.id}</td>
    <td className="min-w-[280px]"><strong className="font-medium">{p.title}</strong><span className="block text-quiet">{KINDS[p.kind]}</span>
      {p.detail && <details className="mt-1"><summary className="text-slate underline underline-offset-3">Technical detail</summary><pre tabIndex={0} aria-label={`Technical detail of problem ${p.id}`} className="mt-2 max-h-64 max-w-[90ch] overflow-auto rounded-[5px] bg-ground p-3 text-[12px] whitespace-pre-wrap">{p.detail}</pre></details>}</td>
    <td className="num">{p.times}</td><td className="whitespace-nowrap">{dateTime(p.firstAt)}</td><td className="whitespace-nowrap">{dateTime(p.lastAt)}</td>
    <td className="num whitespace-nowrap">{p.fixedAt ? <span className="text-quiet">Fixed {dateTime(p.fixedAt)}</span> : <button type="button" disabled={busy} aria-label={`Mark as fixed, problem ${p.id}`} className="text-slate underline underline-offset-3" onClick={fix}>Mark as fixed</button>}</td>
  </tr>;
}
