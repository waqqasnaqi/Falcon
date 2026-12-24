import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { parseMoney, type MoneyValue } from '@falcon/shared';
import { money, moneyExact } from '../format.ts';

interface Props {
  label: string; entry?: MoneyValue; /** In the plan currency. */ shown: string | null; currency: string; missing: boolean; at: string;
  /** `from` is what the cell held when typing began, so a value saved by someone else meanwhile is never overwritten. */
  onSave: (from: MoneyValue | null, to: MoneyValue | null) => Promise<boolean>; onPaste: (block: string[][]) => void; onBad: (text: string) => void; onMove: (rows: number) => void;
}
/** One recorded amount. Shows it rounded, and as it was typed while being edited. Enter and the arrow keys move up and down. */
export function ActualCell({ label, entry, shown, currency, missing, at, onSave, onPaste, onBad, onMove }: Props) {
  const typed = entry ? (entry.currency === currency ? entry.amount : `${entry.currency} ${entry.amount}`) : '';
  /** Set only once someone types. A cell that merely has focus never saves. */
  const [draft, setDraft] = useState<string>();
  const [focused, setFocused] = useState(false);
  const start = useRef<MoneyValue | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'bad'>('idle');
  const cancelled = useRef(false);
  const commit = async () => {
    const text = draft?.trim();
    if (cancelled.current || text === undefined || text === typed) { cancelled.current = false; setDraft(undefined); setState('idle'); return; }
    const to = parseMoney(text, currency);
    if (to === undefined) { setState('bad'); onBad(text); return; }
    setState('busy');
    await onSave(start.current, to);
    setState('idle'); setDraft(undefined);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { cancelled.current = true; e.currentTarget.blur(); }
    if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); onMove(1); if (e.key === 'Enter') e.currentTarget.blur(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); onMove(-1); }
  };
  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n$/, '');
    if (!/[\t\n]/.test(text)) return;
    e.preventDefault();
    cancelled.current = true;
    e.currentTarget.blur();
    onPaste(text.split('\n').map((row) => row.split('\t')));
  };
  return <input data-cell={at} aria-label={label} aria-invalid={state === 'bad'} aria-busy={state === 'busy'} inputMode="text" autoComplete="off" value={draft ?? (focused ? typed : shown === null ? '' : money(shown))} title={shown === null ? undefined : entry && entry.currency !== currency ? `Recorded as ${entry.currency} ${moneyExact(entry.amount)}` : moneyExact(shown)}
    className={`cell h-[26px]! px-1.5! text-right font-medium ${missing ? 'border-dashed! border-warn!' : 'border-line!'} ${state === 'bad' ? 'border-bad! text-bad' : ''} ${state === 'busy' ? 'opacity-60' : ''}`}
    onFocus={(e) => { setFocused(true); const field = e.currentTarget; requestAnimationFrame(() => { if (document.activeElement === field) field.select(); }); }}
    onChange={(e) => { if (draft === undefined) start.current = entry ?? null; setDraft(e.target.value); setState('idle'); }} onBlur={() => { setFocused(false); void commit(); }} onKeyDown={onKeyDown} onPaste={paste} />;
}
