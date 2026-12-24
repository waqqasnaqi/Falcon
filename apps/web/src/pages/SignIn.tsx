import { api, queryClient } from '../api.ts';
import { Field, Form } from '../components/ui.tsx';

const refresh = () => queryClient.invalidateQueries({ queryKey: ['session'] });

export function SignIn({ setup }: { setup: boolean }) {
  return (
    <main className="grid min-h-full place-items-center p-4">
      <div className="w-full max-w-[380px]">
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
      </div>
    </main>
  );
}
