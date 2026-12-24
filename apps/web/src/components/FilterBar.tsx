import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Button } from './ui.tsx';

type Option = string | { value: string; label: string };
export interface FilterField { key: string; label: string; type?: 'search' | 'date' | 'number'; options?: readonly Option[]; all?: string; /** Kept behind "More filters" until used. */ more?: boolean; /** Changes the view rather than what is included, so clearing filters leaves it. */ view?: boolean }

/** The one filter bar used on every page. Filters live in the page address, so a view can be shared or bookmarked. */
export function FilterBar({ filter, fields, keep = [] }: { filter: Record<string, string | undefined>; fields: FilterField[]; /** Choices made elsewhere on the page, which are not filters. */ keep?: string[] }) {
  const navigate = useNavigate();
  /** On a phone the filters fold away, so the page starts with its content. */
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const views = [...keep, ...fields.filter((f) => f.view).map((f) => f.key)];
  const active = Object.entries(filter).filter(([k, v]) => v && !views.includes(k)).length;
  const extra = fields.some((f) => f.more);
  const expanded = more || fields.some((f) => f.more && filter[f.key]);
  const set = useCallback((change: Record<string, string>) => navigate({
    to: '.', replace: true,
    search: ((old: Record<string, string>) => Object.fromEntries(Object.entries({ ...old, ...change }).filter(([, v]) => v))) as never,
  }), [navigate]);
  return (
    <search className={`flex flex-wrap items-end gap-2 ${open ? 'max-sm:w-full' : ''}`}>
      <Button className="sm:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>{active ? `Filters (${active})` : 'Filters'}</Button>
      <div className={`flex-wrap items-end gap-2 max-sm:w-full max-sm:grid-cols-2 sm:flex ${open ? 'max-sm:grid' : 'max-sm:hidden'}`}>
      {fields.filter((f) => !f.more || expanded).map((f) => (
        <label key={f.key} className="grid gap-1 text-[13px] text-quiet">{f.label}
          {f.options ? (
            <select className="control w-36! max-sm:w-full!" value={filter[f.key] ?? ''} onChange={(e) => set({ [f.key]: e.target.value })}>
              <option value="">{f.all ?? 'All'}</option>
              {f.options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o)).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : f.type === 'date' ? <DateInput value={filter[f.key]} onChange={(v) => set({ [f.key]: v })} /> : <SearchInput number={f.type === 'number'} value={filter[f.key]} onChange={(v) => set({ [f.key]: v })} />}
        </label>
      ))}
      {extra && !expanded && <Button variant="quiet" onClick={() => setMore(true)}>More filters</Button>}
      </div>
      {active > 0 && <Button variant="quiet" onClick={() => set(Object.fromEntries(Object.keys(filter).filter((k) => !views.includes(k)).map((k) => [k, ''])))}>Clear filters</Button>}
    </search>
  );
}

function SearchInput({ value = '', number = false, onChange }: { value?: string; number?: boolean; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  useEffect(() => {
    if (draft.trim() === value) return;
    const timer = setTimeout(() => onChange(draft.trim()), 250);
    return () => clearTimeout(timer);
  }, [draft]); // Only typing starts the timer; a refresh behind it must not.
  return <input type={number ? 'text' : 'search'} inputMode={number ? 'decimal' : undefined} className={`control ${number ? 'w-28!' : 'w-40!'} max-sm:w-full!`} value={draft} onChange={(e) => setDraft(e.target.value)} />;
}
/** Waits for a full year: browsers report a half-typed year as a valid date. */
function DateInput({ value = '', onChange }: { value?: string; onChange: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return <input type="date" className="control w-36! max-sm:w-full!" value={draft} onChange={(e) => { setDraft(e.target.value); if (!e.target.value || e.target.value >= '1990') onChange(e.target.value); }} />;
}
