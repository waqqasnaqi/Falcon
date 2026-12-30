import { createContext, useCallback, useContext, useId, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { Dialog as D, DropdownMenu as M } from 'radix-ui';
import { ApiFailure, api, download, messageOf, queryClient } from '../api.ts';

const VARIANTS = {
  main: 'bg-slate text-on-slate hover:bg-slate-strong',
  plain: 'border border-line bg-surface hover:bg-raised',
  quiet: 'text-slate hover:bg-raised',
  danger: 'text-bad hover:bg-bad-soft',
};
export function Button({ variant = 'plain', busy, className = '', ...props }: ComponentProps<'button'> & { variant?: keyof typeof VARIANTS; /** Waiting for the server. It cannot be pressed again, and shows a moving line if that takes a while. */ busy?: boolean }) {
  return <button type="button" aria-busy={busy} disabled={busy} {...props} className={`btn inline-flex h-9 items-center justify-center rounded-[5px] px-3.5 font-medium whitespace-nowrap ${VARIANTS[variant]} ${className}`} />;
}

/** The page as it is shown now, filters included, as an Excel file. */
export function ExportButton({ path }: { path: string }) {
  const [busy, setBusy] = useState(false);
  const notify = useNotify();
  const run = async () => { setBusy(true); try { await download(`/excel${path}`); notify({ message: 'Excel file downloaded' }); } catch (e) { notify({ message: messageOf(e), bad: true }); } finally { setBusy(false); } };
  return <Button busy={busy} aria-label="Export to Excel" onClick={run}>Export<span className="max-sm:hidden">&nbsp;to Excel</span></Button>;
}
const needsConfirming = (e: unknown) => e instanceof ApiFailure && ['over-allocated', 'overrides-lost'].includes(e.body.code);

/* Forms: fields find their own error by name, whichever side of the network raised it. */
const Errors = createContext<Record<string, string>>({});
/** Matches nested paths too, so 'rate.amount' reaches the 'amount' field. */
const fieldError = (errors: Record<string, string>, name: string) => errors[name] ?? Object.entries(errors).find(([k]) => k.endsWith(`.${name}`))?.[1];
type FieldProps = { label: string; name: string; hint?: string; children?: ReactNode; long?: boolean } & Omit<ComponentProps<'input'>, 'name'>;
export function Field({ label, name, hint, children, long, className = '', ...input }: FieldProps) {
  const id = useId();
  const error = fieldError(useContext(Errors), name);
  const note = error ?? hint;
  const shared = { id, name, className: 'control', 'aria-invalid': !!error, 'aria-describedby': note ? `${id}-note` : undefined };
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block font-medium">{label}</label>
      {children ? <select {...shared} defaultValue={input.defaultValue} onChange={input.onChange as never}>{children}</select> : long ? <textarea {...shared} rows={3} defaultValue={input.defaultValue} className="control h-auto! py-2" /> : <input {...shared} {...input} />}
      {note && <p id={`${id}-note`} className={`mt-1 text-[13px] ${error ? 'text-bad' : 'text-quiet'}`}>{note}</p>}
    </div>
  );
}

/** The change format the server expects: only what differs, with the value the person was looking at. */
export function changesBetween(before: Record<string, unknown>, after: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(after).filter(([k, v]) => JSON.stringify(v ?? '') !== JSON.stringify(before[k] ?? '')).map(([k, v]) => [k, { from: before[k] ?? '', to: v }]));
}
/** Sends an edit, or nothing if nothing changed. */
export async function saveChanges(path: string, before: Record<string, unknown>, after: Record<string, unknown>, extra: object = {}) {
  const changes = changesBetween(before, after);
  if (Object.keys(changes).length) await api('PATCH', path, { changes, ...extra });
}

export type Values = Record<string, string>;
/** `anyway` labels the button after the server asks for confirmation. Changing anything asks again. */
export function Form({ action, submit, anyway, children, onCancel }: { action: (values: Values, data: FormData, confirmed: boolean) => Promise<unknown>; submit: string; anyway?: string; children: ReactNode; onCancel?: () => void }) {
  const [failure, setFailure] = useState<{ message: string; fields: Record<string, string> }>();
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setFailure(undefined);
    try {
      await action(Object.fromEntries([...data].map(([k, v]) => [k, String(v)])), data, asked);
    } catch (error) {
      setAsked(!!anyway && needsConfirming(error));
      const conflicts = error instanceof ApiFailure ? error.body.conflicts : undefined;
      if (error instanceof ApiFailure && error.body.code === 'conflict' && !conflicts) { void queryClient.invalidateQueries(); setFailure({ message: `${error.message} Close this and open it again to see them.`, fields: {} }); return; }
      if (conflicts) {
        void queryClient.invalidateQueries();
        setFailure({ message: 'Someone else changed this first, so nothing was saved. Close this and open it again to see their change.', fields: Object.fromEntries(conflicts.map((c) => [c.field, 'Changed by someone else'])) });
        return;
      }
      setFailure({ message: messageOf(error), fields: (error instanceof ApiFailure && error.body.fields) || {} });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Errors value={failure?.fields ?? {}}>
      <form onSubmit={onSubmit} onChange={() => setAsked(false)} noValidate className="grid gap-4">
        {children}
        {failure && <p role="alert" className="rounded-[5px] bg-bad-soft px-3 py-2 whitespace-pre-line text-bad">{failure.message}</p>}
        <div className="flex justify-end gap-2">
          {onCancel && <Button onClick={onCancel}>Cancel</Button>}
          <Button type="submit" variant="main" busy={busy}>{asked ? anyway : submit}</Button>
        </div>
      </form>
    </Errors>
  );
}

export function Dialog({ title, description, onClose, children, side = false }: { title: string; description?: string; onClose: () => void; children: ReactNode; side?: boolean }) {
  return (
    <D.Root open onOpenChange={(open) => !open && onClose()}>
      <D.Portal>
        <D.Overlay className="fade-in fixed inset-0 z-40 bg-[rgb(10_20_28/.45)]" />
        {/* Starts in the first field of a form rather than on Close. */}
        <D.Content onOpenAutoFocus={(e) => { const first = side ? null : (e.currentTarget as HTMLElement).querySelector<HTMLElement>('form :is(input, select, textarea):not([type=hidden], :disabled)'); if (first) { e.preventDefault(); first.focus(); } }} {...(!description && { 'aria-describedby': undefined })} className={side
          ? 'panel-in fixed inset-y-0 right-0 z-50 w-full max-w-[620px] overflow-y-auto bg-surface p-6 shadow-panel'
          : 'dialog-in fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-[480px] -translate-1/2 overflow-y-auto rounded-[8px] bg-surface p-6 shadow-panel'}>
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <D.Title className="text-[18px]">{title}</D.Title>
              {description && <D.Description className="mt-1 text-quiet">{description}</D.Description>}
            </div>
            <D.Close className="-mt-1 -mr-2 rounded-[5px] px-2 py-1 text-quiet hover:bg-raised">Close</D.Close>
          </div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** One choice out of a few, always visible. */
export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-[5px] border border-line bg-surface p-0.5">
      {options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)} className={`h-[30px] rounded-[4px] px-3 whitespace-nowrap transition-colors ${v === value ? 'bg-slate font-medium text-on-slate' : 'text-quiet hover:bg-raised hover:text-ink'}`}>{text}</button>)}
    </div>
  );
}

export interface MenuItem { label: string; run: () => void; danger?: boolean }
export function RowMenu({ label, items }: { label: string; items: (MenuItem | false)[] }) {
  const shown = items.filter((i) => i !== false);
  const chosen = useRef<() => void>(undefined);
  if (!shown.length) return null;
  return (
    <M.Root>
      <M.Trigger aria-label={label} className="rounded-[5px] px-2 text-[18px] leading-7 text-quiet hover:bg-raised hover:text-ink">⋯</M.Trigger>
      <M.Portal><M.Content align="end" sideOffset={4} onCloseAutoFocus={() => { const run = chosen.current; chosen.current = undefined; if (run) setTimeout(run); }} className="z-50 min-w-44 rounded-[6px] border border-line bg-surface p-1 shadow-panel">
        {/* Runs once the menu has given focus back, or it would take it from the dialog that opens. */}
        {shown.map((i) => <M.Item key={i.label} onSelect={() => { chosen.current = i.run; }} className={`rounded px-3 py-2 data-highlighted:bg-raised ${i.danger ? 'text-bad' : ''}`}>{i.label}</M.Item>)}
      </M.Content></M.Portal>
    </M.Root>
  );
}

export function Confirm({ title, children, action, anyway, danger, run, onClose }: { title: string; children: ReactNode; action: string; anyway?: string; danger?: boolean; run: (confirmed: boolean) => Promise<unknown>; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [asked, setAsked] = useState(false);
  const go = async () => { setBusy(true); setError(undefined); try { await run(asked); onClose(); } catch (e) { setAsked(!!anyway && needsConfirming(e)); setError(messageOf(e)); setBusy(false); } };
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="text-quiet">{children}</div>
      {error && <p role="alert" className="mt-4 rounded-[5px] bg-bad-soft px-3 py-2 whitespace-pre-line text-bad">{error}</p>}
      <div className="mt-5 flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button variant={danger ? 'danger' : 'main'} className={danger ? 'border border-current' : ''} busy={busy} onClick={go}>{asked ? anyway : action}</Button></div>
    </Dialog>
  );
}

interface Note { message: string; bad?: boolean; /** Goes away by itself although it has a button, because the same can be done on the page. */ fades?: boolean; action?: { label: string; run: () => void } }
const Notify = createContext<(n: Note) => void>(() => {});
export const useNotify = () => useContext(Notify);
/** Runs something started by a plain button, and says so if it fails. */
export function useAttempt() {
  const notify = useNotify();
  return async (work: () => Promise<unknown>) => { try { await work(); } catch (e) { notify({ message: messageOf(e), bad: true }); } };
}
export function Notifications({ children }: { children: ReactNode }) {
  const [note, setNote] = useState<Note & { id: number }>();
  const notify = useCallback((n: Note) => {
    const id = Date.now();
    setNote({ ...n, id });
    if (!n.action || n.fades) setTimeout(() => setNote((now) => (now?.id === id ? undefined : now)), n.fades ? 12_000 : n.bad ? 8000 : 3500);
  }, []);
  return (
    <Notify value={notify}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4">
        {note && (
          <div key={note.id} className="toast-in pointer-events-auto flex items-center gap-3 rounded-[6px] border border-line bg-surface px-4 py-2.5 shadow-panel">
            <span className={note.bad ? 'text-bad' : ''}>{note.message}</span>
            {note.action && <button type="button" className="font-medium text-slate underline" onClick={() => { setNote(undefined); note.action!.run(); }}>{note.action.label}</button>}
            <button type="button" className="text-quiet underline" onClick={() => setNote(undefined)}>Dismiss</button>
          </div>
        )}
      </div>
    </Notify>
  );
}

/** A table that can be wider than its page. Named and focusable, so it can also be scrolled with the keyboard. */
export const TableBox = ({ label, children }: { label: string; children: ReactNode }) =>
  <div role="region" aria-label={label} tabIndex={0} className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">{children}</table></div>;

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="max-w-[56ch] py-14"><h2>{title}</h2><div className="mt-1 text-quiet">{children}</div></div>;
}
export function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  return <Empty title={messageOf(error)}><Button className="mt-4" onClick={retry}>Try again</Button></Empty>;
}
/** The outline of a page. It waits a moment before it shows, so a quick answer does not make the page flicker. */
export const Loading = () => <div role="status" className="loading grid gap-3 pt-5 pb-14"><span className="sr-only">Loading…</span>
  {['h-7 max-w-52', 'mb-4 h-4 max-w-96', ...Array<string>(6).fill('h-9')].map((size, i) => <span key={i} aria-hidden className={`rounded-[5px] bg-line ${size}`} />)}</div>;

const STATUS_COLOUR: Record<string, string> = { 'At Risk': 'var(--warn)', Delayed: 'var(--bad)', Complete: 'var(--good)', 'In Progress': 'var(--slate)', Planned: 'var(--bar)', Active: 'var(--good)', Achieved: 'var(--good)', Missed: 'var(--bad)', 'On Hold': 'var(--warn)' };
export const statusColour = (status: string) => STATUS_COLOUR[status] ?? 'var(--quiet)';
export const StatusDot = ({ status }: { status: string }) => {
  const colour = STATUS_COLOUR[status];
  return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={colour ? { background: colour } : { border: '1.5px solid var(--quiet)' }} />;
};
