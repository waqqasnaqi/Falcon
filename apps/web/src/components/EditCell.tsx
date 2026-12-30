import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

interface Props { label: string; value: string; disabled: boolean; type?: 'text' | 'date'; options?: readonly (string | { value: string; label: string })[]; placeholder?: string; onSave: (to: string) => Promise<boolean> }

/** Saves on Enter or when focus leaves; Escape cancels. A refused value goes back to the saved one. */
export function EditCell({ label, value, disabled, type = 'text', options, placeholder, onSave }: Props) {
  const [draft, setDraft] = useState(value);
  const [state, setState] = useState<'busy' | 'saved'>(), busy = state === 'busy';
  const cancelled = useRef(false);
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setDraft(value); }, [value]);

  const commit = async (next: string) => {
    editing.current = false;
    if (cancelled.current || next === value) { cancelled.current = false; setDraft(value); return; }
    setState('busy');
    const saved = await onSave(next);
    setState(saved ? 'saved' : undefined);
    if (!saved) setDraft(value);
  };
  const shared = { 'aria-label': label, 'aria-busy': busy, disabled, className: `cell ${busy ? 'opacity-60' : state === 'saved' ? 'saved' : ''}`, onAnimationEnd: () => setState(undefined) };
  if (options) return (
    <select {...shared} value={draft} onChange={(e) => { setDraft(e.target.value); void commit(e.target.value); }}>
      {options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o)).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Saving may open a dialog, and the same key press must not then land on its Close button.
    if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
    if (e.key === 'Escape') { cancelled.current = true; e.currentTarget.blur(); }
  };
  return <input {...shared} type={type} placeholder={placeholder} value={draft} title={type === 'text' ? draft : undefined} onFocus={() => { editing.current = true; }}
    onChange={(e) => setDraft(e.target.value)} onBlur={(e) => void commit(e.target.value.trim())} onKeyDown={onKeyDown} />;
}
