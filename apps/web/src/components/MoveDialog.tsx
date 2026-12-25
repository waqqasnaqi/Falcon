import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LineView, MovedLine, MovePreview } from '@falcon/shared';
import { api, messageOf } from '../api.ts';
import { date, dateRange, money, plural } from '../format.ts';
import { lengthOf, type Dates } from '../timeline.ts';
import { Button, Dialog, Loading } from './ui.tsx';

const SHOWN = 6;
/** Asks before a line moves, with everything the move would change. Without dates, the line moves just late enough for the work it follows. */
export function MoveDialog({ planId, line, to, currency, onClose, onMoved }: { planId: string; line: LineView; to?: Dates; currency: string; onClose: () => void; onMoved: (moved: MovedLine[]) => Promise<void> }) {
  const path = `/plans/${planId}/lines/${line.id}/move`;
  const preview = useQuery({ queryKey: ['move', line.id, to], queryFn: () => api<MovePreview>('POST', `${path}/preview`, { ...(to && { to }) }), gcTime: 0, staleTime: Infinity, retry: false });
  const [alone, setAlone] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const v = preview.data, together = !!v?.following.length && !v.blocked && !alone;
  const go = async () => {
    setBusy(true); setError(undefined);
    try {
      const { moved } = await api<{ moved: MovedLine[] }>('POST', path, { from: v!.line.from, to: v!.line.to, ...(together && { following: v!.following.map(({ id, to }) => ({ id, to })) }) });
      await onMoved(moved);
    } catch (e) { setError(messageOf(e)); setBusy(false); await preview.refetch(); }
  };
  const row = (name: string, now: ReactNode, next: ReactNode, same: boolean) => <tr key={name}><th scope="row">{name}</th><td>{now}</td><td className={same ? 'text-quiet' : 'font-semibold'}>{same ? 'No change' : next}</td></tr>;
  const cost = v?.costs && (together ? v.costs.together : v.costs.alone), difference = v?.costs ? Number(cost) - Number(v.costs.now) : 0;
  return (
    <Dialog title={`Change the dates of ${line.name}?`} onClose={onClose}>
      {preview.error ? <p role="alert" className="rounded-[5px] bg-bad-soft px-3 py-2 text-bad">{messageOf(preview.error)}</p> : !v ? <Loading /> : <>
        <table className="table"><thead><tr><th><span className="sr-only">Detail</span></th><th>Now</th><th>After</th></tr></thead><tbody>
          {row('Starts', date(v.line.from.startDate), date(v.line.to.startDate), v.line.from.startDate === v.line.to.startDate)}
          {row('Ends', date(v.line.from.endDate), date(v.line.to.endDate), v.line.from.endDate === v.line.to.endDate)}
          {row('Length', plural(lengthOf(v.line.from), 'day'), plural(lengthOf(v.line.to), 'day'), lengthOf(v.line.from) === lengthOf(v.line.to))}
          {v.costs && row('Plan cost', `${currency} ${money(v.costs.now)}`, <>{currency} {money(cost!)}<span className="block font-normal text-quiet">{money(String(Math.abs(difference)))} {difference > 0 ? 'more' : 'less'}</span></>, Math.abs(difference) < 0.005)}
        </tbody></table>
        {v.following.length > 0 && <div className="mt-4 rounded-[6px] bg-raised p-4">
          {v.blocked ? <><p className="font-medium">{plural(v.following.length, 'line')} after it cannot move too</p><p className="mt-1 text-quiet">{v.blocked}. You can move this line alone, and Falcon will mark what then starts too early.</p></> : <>
            <label className="flex items-start gap-2.5 font-medium"><input type="checkbox" checked={!alone} onChange={(e) => setAlone(!e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-(--slate)" />Also move the {v.following.length === 1 ? 'line' : `${v.following.length} lines`} after it</label>
            {alone ? <p className="mt-2 text-quiet">{v.following.length === 1 ? 'It stays where it is, and is' : 'They stay where they are, and are'} marked as starting too early.</p>
              : <ul className="mt-2 grid gap-1.5">{v.following.slice(0, SHOWN).map((m) => <li key={m.id}>{m.name}<span className="block text-[13px] text-quiet">{dateRange(m.to.startDate, m.to.endDate)}, was {dateRange(m.from.startDate, m.from.endDate)}</span></li>)}
                {v.following.length > SHOWN && <li className="text-quiet">and {v.following.length - SHOWN} more</li>}</ul>}</>}
        </div>}
      </>}
      {error && <p role="alert" className="mt-4 rounded-[5px] bg-bad-soft px-3 py-2 text-bad">{error}</p>}
      <div className="mt-5 flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button>{v && <Button variant="main" disabled={busy} onClick={go}>{together ? `Move ${v.following.length + 1} lines` : 'Change dates'}</Button>}</div>
    </Dialog>
  );
}
