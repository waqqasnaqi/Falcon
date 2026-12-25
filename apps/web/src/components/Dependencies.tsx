import { useId, useState } from 'react';
import type { DependencyView, LineView, ProjectView } from '@falcon/shared';
import { api, messageOf } from '../api.ts';
import { EditCell } from './EditCell.tsx';
import { Button, Dialog, Field, Form, useNotify } from './ui.tsx';
import type { Saver } from './useSaver.ts';

type Choices = ProjectView['choices'];
export interface DependencyTools { planId: string; choices: Choices; run: Saver; reload: () => Promise<void>; /** Asks before moving a line just late enough for what it follows. */ moveLater: (line: Pick<LineView, 'id' | 'name'>) => void }

/** Work before and after a line. Used in the grid and in the line's details. */
export function Dependencies({ line, canWrite, tools }: { line: LineView; canWrite: boolean; tools: DependencyTools }) {
  const early = line.after.some((d) => d.early);
  return (
    <div className="grid gap-5">
      <section aria-label="Starts after">
        <h3 className="mb-1 font-semibold">Starts after</h3>
        <Links links={line.after} of={line.name} canWrite={canWrite} tools={tools} none="Nothing. It can start at any time." />
        {early && <p className="mt-1 flex flex-wrap items-center gap-x-3 text-warn"><span>It starts before that work has ended.</span>{canWrite && <button type="button" className="font-medium text-slate underline underline-offset-3" onClick={() => tools.moveLater(line)}>Move it later</button>}</p>}
        {canWrite && <AddLink label={`Work that comes before ${line.name}`} button="Add earlier work" taken={[line.id, ...line.after.map((d) => d.lineId)]} tools={tools} add={(id) => ({ lineId: line.id, afterId: id })} />}
      </section>
      <section aria-label="Followed by">
        <h3 className="mb-1 font-semibold">Followed by</h3>
        <Links links={line.before} of={line.name} canWrite={canWrite} tools={tools} none="Nothing is waiting for it." />
        {canWrite && <AddLink label={`Work that comes after ${line.name}`} button="Add later work" taken={[line.id, ...line.before.map((d) => d.lineId)]} tools={tools} add={(id) => ({ lineId: id, afterId: line.id })} />}
      </section>
    </div>
  );
}

function Links({ links, of, canWrite, tools, none }: { links: DependencyView[]; of: string; canWrite: boolean; tools: DependencyTools; none: string }) {
  if (!links.length) return <p className="text-quiet">{none}</p>;
  const path = `/plans/${tools.planId}/dependencies`;
  return <ul>{links.map((d) => (
    <li key={d.id} className="flex items-center gap-2 border-b border-line py-0.5">
      <span className="min-w-0 flex-1 truncate" title={d.name}>{d.name}{d.archived && <span className="text-quiet"> (archived)</span>}{d.early && <span className="sr-only">, starts too early</span>}</span>
      {canWrite ? <>
        <span className="flex w-32 shrink-0 items-center whitespace-nowrap text-quiet"><EditCell label={`Gap in days between ${of} and ${d.name}`} value={String(d.gapDays)} disabled={false} onSave={(to) => tools.run(api('PATCH', `${path}/${d.id}`, { changes: { gapDays: { from: d.gapDays, to } } }), 'Gap changed')} />days gap</span>
        <button type="button" className="px-1 text-bad underline underline-offset-3" aria-label={`Remove the link to ${d.name}`} onClick={() => tools.run(api('DELETE', `${path}/${d.id}`), 'Link removed')}>Remove</button>
      </> : d.gapDays !== 0 && <span className="text-quiet">{gapText(d.gapDays)}</span>}
    </li>))}</ul>;
}
const gapText = (days: number) => (days > 0 ? `${days} days later` : `overlaps by ${-days} days`);

function AddLink({ label, button, taken, tools, add }: { label: string; button: string; taken: string[]; tools: DependencyTools; add: (id: string) => { lineId: string; afterId: string } }) {
  const id = useId(), [chosen, setChosen] = useState(''), link = useLink(tools);
  const free = tools.choices.filter((c) => !taken.includes(c.id));
  if (!free.length) return null;
  return (
    <div className="mt-2 flex gap-2">
      <label htmlFor={id} className="sr-only">{label}</label>
      <select id={id} className="control min-w-0 flex-1" value={chosen} onChange={(e) => setChosen(e.target.value)}><option value="">Choose a line</option>
        {[...Map.groupBy(free, (c) => c.workstream)].map(([stream, lines]) => <optgroup key={stream} label={stream}>{lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</optgroup>)}</select>
      <Button disabled={!chosen} onClick={async () => { if (await link(add(chosen))) setChosen(''); }}>{button}</Button>
    </div>
  );
}

/** Links two lines. If the later one now starts too early, it offers to move it, which is asked about separately. */
function useLink(tools: DependencyTools) {
  const notify = useNotify();
  return async (v: { lineId: string; afterId: string; gapDays?: string }): Promise<boolean> => {
    try { await createLink(tools, v, notify); return true; } catch (e) { notify({ message: messageOf(e), bad: true }); return false; }
  };
}
async function createLink(tools: DependencyTools, v: { lineId: string; afterId: string; gapDays?: string }, notify: ReturnType<typeof useNotify>) {
  const { early } = await api<{ early: boolean }>('POST', `/plans/${tools.planId}/dependencies`, v);
  await tools.reload();
  const line = tools.choices.find((c) => c.id === v.lineId);
  notify(early && line ? { message: `Linked. ${line.name} now starts too early.`, action: { label: 'Move it later', run: () => tools.moveLater(line) } } : { message: 'Lines linked' });
}

/** Asked after an arrow is drawn from one bar to another. */
export function LinkDialog({ from, to, tools, onClose }: { from: string; to: string; tools: DependencyTools; onClose: () => void }) {
  const notify = useNotify(), name = (id: string) => tools.choices.find((c) => c.id === id)?.name ?? 'this line';
  return (
    <Dialog title={`Start ${name(to)} after ${name(from)}?`} description={`${name(to)} will wait until ${name(from)} has ended.`} onClose={onClose}>
      <Form submit="Link lines" onCancel={onClose} action={async (v) => { await createLink(tools, { lineId: to, afterId: from, gapDays: v.gapDays }, notify); onClose(); }}>
        <Field label="Gap in days" name="gapDays" inputMode="numeric" defaultValue="0" hint="Days to leave between them. Use a minus number to let them overlap." />
      </Form>
    </Dialog>
  );
}
