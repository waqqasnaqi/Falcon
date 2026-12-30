import { api, queryClient } from '../api.ts';
import { Field, Form } from '../components/ui.tsx';

const refresh = () => queryClient.invalidateQueries({ queryKey: ['session'] });

export function SignIn({ setup }: { setup: boolean }) {
  return (
    <main className="grid min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="grid place-items-center p-4"><div className="w-full max-w-[380px]">
        <div className="mb-6 flex items-center gap-3">
          <img src="/falcon.svg" alt="" className="size-10" />
          <h1>{setup ? 'Set up Falcon' : 'Sign in to Falcon'}</h1>
        </div>
        <div className="rounded-[8px] border border-line bg-surface p-6">
          {setup && <p className="mb-4 text-quiet">Falcon found no saved data. If you have used it before, stop here and check that its data folder is connected.</p>}
          {setup ? (
            <Form submit="Create SuperAdmin" action={(v) => api('POST', '/setup', v).then(refresh)}>
              <Field label="Setup code" name="code" hint="Shown in the server log, or set by whoever installed Falcon" autoComplete="off" />
              <Field label="Username" name="username" autoComplete="username" />
              <Field label="Password" name="password" type="password" autoComplete="new-password" hint="At least 12 characters" />
            </Form>
          ) : (
            <Form submit="Sign in" action={(v) => api('POST', '/sign-in', v).then(refresh)}>
              <Field label="Username" name="username" autoComplete="username" autoFocus />
              <Field label="Password" name="password" type="password" autoComplete="current-password" />
            </Form>
          )}
        </div>
      </div></div>
      <Peregrine />
    </main>
  );
}

const ROWS = 9, ACROSS = 15;
/** The bird the colours come from: its head from the logo, over the bars of its breast. */
const Peregrine = () => (
  <svg aria-hidden viewBox="0 0 600 720" preserveAspectRatio="xMidYMid slice" className="h-full w-full bg-[#27465b] max-lg:hidden">
    <g fill="none" stroke="#8fb0c6" strokeWidth="9" strokeLinecap="round">
      {Array.from({ length: ROWS }, (_, row) => <g key={row} className="bars-in" opacity={0.2 + row * 0.055} style={{ animationDelay: `${row * 45}ms` }}>
        {Array.from({ length: ACROSS }, (_, i) => { const x = i * 44 - (row % 2) * 22, y = 386 + row * 40 + ((x - 300) / 300) ** 2 * -34; return <path key={i} d={`M${x} ${y}q11 11 22 0`} />; })}
      </g>)}
    </g>
    <g transform="translate(92 74) scale(13)"><path d="M5 10c8-1 13 1 16 6l6-1-5 4c-1 4-4 7-9 8 2-3 2-5 1-7-4 0-7-3-9-10z" fill="#fff" /><circle cx="17.6" cy="16.4" r="1.15" fill="#f2b705" /><circle cx="17.7" cy="16.4" r=".62" fill="#1b3445" /></g>
  </svg>
);
