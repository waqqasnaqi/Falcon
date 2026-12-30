import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BackupView, RestoreReport, SafetyCopy } from '@falcon/shared';
import { api, download, get, messageOf, queryClient, refresh } from '../api.ts';
import { Button, Confirm, Failed, Loading, useNotify } from '../components/ui.tsx';
import { dateTime } from '../format.ts';

const REASON: Record<string, string> = { start: 'Falcon started', stop: 'Falcon stopped', daily: 'Daily copy', manual: 'Made by hand', 'before-restore': 'Before a restore', 'before-upgrade': 'Before an upgrade' };
const size = (bytes: number) => (bytes < 1_048_576 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);
interface Checked { title: string; report: RestoreReport; run: () => Promise<unknown> }

export function Backup() {
  const view = useQuery({ queryKey: ['backup'], queryFn: () => get<BackupView>('/backup') });
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<{ about: string; message: string }>();
  const [checked, setChecked] = useState<Checked>();
  const input = useRef<HTMLInputElement>(null);
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { copies, folder } = view.data;
  const work = async (name: string, about: string, run: () => Promise<unknown>) => { setBusy(name); setProblem(undefined); try { await run(); } catch (e) { setProblem({ about, message: messageOf(e) }); } finally { setBusy(undefined); } };
  const check = (name: string, title: string, about: string, path: string, body?: File) => work(name, about, async () =>
    setChecked({ title, report: await api<RestoreReport>('POST', `${path}/check`, body), run: () => api('POST', `${path}/restore`, body) }));
  const failed = (about: string) => problem?.about === about && <div role="alert" className="mt-4 max-w-[80ch] rounded-[5px] bg-bad-soft px-3 py-2 whitespace-pre-line text-bad"><strong className="block font-semibold">Nothing was changed</strong>{problem.message}</div>;
  return (
    <main className="grid w-full max-w-[1000px] gap-10 px-6 pt-5 pb-10">
      <div className="min-w-0 max-sm:flex-1"><h1>Backup</h1><p className="mt-1 max-w-[68ch] text-quiet">Every save is written to disk before Falcon says it is saved, so stopping the server loses nothing. Backups protect you if the disk is lost or a change needs undoing.</p></div>
      <section>
        <h2>Back up and restore with Excel</h2>
        <p className="mt-1 mb-4 max-w-[68ch] text-quiet">One workbook holds every plan, person, rate, saved version and the full history. Keep it somewhere private: it includes pay rates and contact details. It never includes passwords or permissions.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="main" disabled={!!busy} onClick={() => work('file', 'excel', async () => { await download('/backup/file'); notify({ message: 'Backup downloaded' }); })}>{busy === 'file' ? 'Preparing…' : 'Download backup'}</Button>
          <Button disabled={!!busy} onClick={() => input.current?.click()}>{busy === 'upload' ? 'Checking…' : 'Restore from Excel'}</Button>
          <input ref={input} type="file" accept=".xlsx" className="hidden" aria-label="Backup file" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void check('upload', `Restore ${file.name}?`, 'excel', '/backup', file); }} />
        </div>
        {failed('excel')}
      </section>
      <section>
        <div className="flex flex-wrap items-start justify-between gap-4"><div><h2>Safety copies on the server</h2>
          <p className="mt-1 max-w-[68ch] text-quiet">Made whenever Falcon starts, stops or restores, and once a day while it runs. They are kept in <code className="break-all">{folder}</code>. Copy that folder to another disk as well.</p></div>
          <Button disabled={!!busy} onClick={() => work('copy', 'copies', async () => { await api('POST', '/backup/copies'); await view.refetch(); notify({ message: 'Safety copy made' }); })}>{busy === 'copy' ? 'Copying…' : 'Make a copy now'}</Button></div>
        {failed('copies')}
        {copies.length ? <div className="relative mt-4 overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
          <thead><tr><th>Made</th><th>Why</th><th className="num">Size</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{copies.map((c: SafetyCopy) => <tr key={c.name}><td className="whitespace-nowrap">{dateTime(c.at)}</td><td>{REASON[c.reason] ?? c.reason}</td><td className="num whitespace-nowrap">{size(c.size)}</td>
            <td className="num"><button type="button" disabled={!!busy} aria-label={`Restore the copy made ${dateTime(c.at)}`} className="text-slate underline underline-offset-3" onClick={() => check(c.name, `Go back to ${dateTime(c.at)}?`, 'copies', `/backup/copies/${c.name}`)}>{busy === c.name ? 'Checking…' : 'Restore'}</button></td></tr>)}</tbody></table></div>
          : <p className="mt-4 text-quiet">None yet. The first is made when Falcon next stops or starts.</p>}
      </section>
      {checked && <Confirm title={checked.title} action="Replace everything" danger onClose={() => setChecked(undefined)} run={async () => { await checked.run(); await queryClient.cancelQueries(); await refresh(); notify({ message: 'Restored. The previous data is in the newest safety copy.' }); }}>
        <Report report={checked.report} />
      </Confirm>}
    </main>
  );
}

function Report({ report: r }: { report: RestoreReport }) {
  const rows = r.tables.filter((t) => t.now || t.then);
  return (
    <div className="grid gap-3">
      <p>The file was checked and can be restored. All plans and people are replaced for everyone. A safety copy of what you have now is made first, so you can come back.</p>
      {r.notes.map((n) => <p key={n} className="rounded-[5px] bg-bad-soft px-3 py-2 text-bad">{n}</p>)}
      <div className="relative max-h-64 overflow-auto rounded-[6px] border border-line text-ink" tabIndex={0} role="region" aria-label="What changes"><table className="table">
        <thead><tr><th>Records</th><th className="num">Now</th><th className="num">After</th></tr></thead>
        <tbody>{rows.map((t) => <tr key={t.name}><td>{t.name}</td><td className="num">{t.now}</td><td className={`num ${t.now === t.then ? '' : 'font-semibold'}`}>{t.then}</td></tr>)}</tbody></table></div>
      <p>History is never removed.{r.historyAdded > 0 && ` ${r.historyAdded} older ${r.historyAdded === 1 ? 'entry is' : 'entries are'} added.`} Logins and permissions stay as they are.{r.missingLogins.length > 0 && ` These logins are not here, so add them again under Users: ${r.missingLogins.join(', ')}.`}</p>
    </div>
  );
}
