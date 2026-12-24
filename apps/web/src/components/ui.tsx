import { createContext, useCallback, useContext, useId, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { Dialog as D } from 'radix-ui';
import { ApiFailure, messageOf } from '../api.ts';

const VARIANTS = {
  main: 'bg-slate text-on-slate hover:bg-slate-strong',
  plain: 'border border-line bg-surface hover:bg-raised',
  quiet: 'text-slate hover:bg-raised',
  danger: 'text-bad hover:bg-bad-soft',
};
export function Button({ variant = 'plain', className = '', ...props }: ComponentProps<'button'> & { variant?: keyof typeof VARIANTS }) {
  return <button type="button" {...props} className={`inline-flex h-9 items-center justify-center rounded-[5px] px-3.5 font-medium whitespace-nowrap disabled:opacity-60 ${VARIANTS[variant]} ${className}`} />;
}

/* Forms: fields find their own error by name, whichever side of the network raised it. */
const Errors = createContext<Record<string, string>>({});
/** Matches nested paths too, so 'rate.amount' reaches the 'amount' field. */
const fieldError = (errors: Record<string, string>, name: string) => errors[name] ?? Object.entries(errors).find(([k]) => k.endsWith(`.${name}`))?.[1];
type FieldProps = { label: string; name: string; hint?: string; children?: ReactNode } & Omit<ComponentProps<'input'>, 'name'>;
export function Field({ label, name, hint, children, className = '', ...input }: FieldProps) {
  const id = useId();
  const error = fieldError(useContext(Errors), name);
  const note = error ?? hint;
  const shared = { id, name, className: 'control', 'aria-invalid': !!error, 'aria-describedby': note ? `${id}-note` : undefined };
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block font-medium">{label}</label>
      {children ? <select {...shared} defaultValue={input.defaultValue}>{children}</select> : <input {...shared} {...input} />}
      {note && <p id={`${id}-note`} className={`mt-1 text-[13px] ${error ? 'text-bad' : 'text-quiet'}`}>{note}</p>}
    </div>
  );
}

export type Values = Record<string, string>;
export function Form({ action, submit, children, onCancel }: { action: (values: Values, data: FormData) => Promise<unknown>; submit: string; children: ReactNode; onCancel?: () => void }) {
  const [failure, setFailure] = useState<{ message: string; fields: Record<string, string> }>();
  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setFailure(undefined);
    try {
      await action(Object.fromEntries([...data].map(([k, v]) => [k, String(v)])), data);
    } catch (error) {
      setFailure({ message: messageOf(error), fields: (error instanceof ApiFailure && error.body.fields) || {} });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Errors value={failure?.fields ?? {}}>
      <form onSubmit={onSubmit} noValidate className="grid gap-4">
        {children}
        {failure && <p role="alert" className="rounded-[5px] bg-bad-soft px-3 py-2 text-bad">{failure.message}</p>}
        <div className="flex justify-end gap-2">
          {onCancel && <Button onClick={onCancel}>Cancel</Button>}
          <Button type="submit" variant="main" disabled={busy}>{submit}</Button>
        </div>
      </form>
    </Errors>
  );
}

export function Dialog({ title, description, onClose, children, side = false }: { title: string; description?: string; onClose: () => void; children: ReactNode; side?: boolean }) {
  return (
    <D.Root open onOpenChange={(open) => !open && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-[rgb(10_20_28/.45)]" />
        <D.Content {...(!description && { 'aria-describedby': undefined })} className={side
          ? 'panel-in fixed inset-y-0 right-0 z-50 w-full max-w-[620px] overflow-y-auto bg-surface p-6 shadow-panel'
          : 'fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-[480px] -translate-1/2 overflow-y-auto rounded-[8px] bg-surface p-6 shadow-panel'}>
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

interface Note { message: string; bad?: boolean; action?: { label: string; run: () => void } }
const Notify = createContext<(n: Note) => void>(() => {});
export const useNotify = () => useContext(Notify);
export function Notifications({ children }: { children: ReactNode }) {
  const [note, setNote] = useState<Note & { id: number }>();
  const notify = useCallback((n: Note) => {
    const id = Date.now();
    setNote({ ...n, id });
    if (!n.action) setTimeout(() => setNote((now) => (now?.id === id ? undefined : now)), n.bad ? 8000 : 3500);
  }, []);
  return (
    <Notify value={notify}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4">
        {note && (
          <div className="pointer-events-auto flex items-center gap-3 rounded-[6px] border border-line bg-surface px-4 py-2.5 shadow-panel">
            <span className={note.bad ? 'text-bad' : ''}>{note.message}</span>
            {note.action && <button type="button" className="font-medium text-slate underline" onClick={note.action.run}>{note.action.label}</button>}
            <button type="button" className="text-quiet underline" onClick={() => setNote(undefined)}>Dismiss</button>
          </div>
        )}
      </div>
    </Notify>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="max-w-[56ch] py-14"><h2>{title}</h2><div className="mt-1 text-quiet">{children}</div></div>;
}
export function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  return <Empty title={messageOf(error)}><Button className="mt-4" onClick={retry}>Try again</Button></Empty>;
}
export const Loading = () => <p role="status" className="py-14 text-quiet">Loading…</p>;

const STATUS_COLOUR: Record<string, string> = { 'At Risk': 'var(--warn)', Delayed: 'var(--bad)', Complete: 'var(--good)', 'In Progress': 'var(--slate)', Planned: 'var(--bar)', Active: 'var(--good)' };
export const StatusDot = ({ status }: { status: string }) => {
  const colour = STATUS_COLOUR[status];
  return <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={colour ? { background: colour } : { border: '1.5px solid var(--quiet)' }} />;
};
