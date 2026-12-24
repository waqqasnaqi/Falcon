import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { RATE_UNITS, canAccess, hasPermission, type CatalogueView, type RoleView } from '@falcon/shared';
import { api, get, queryClient } from '../api.ts';
import { Button, Dialog, Failed, Field, Form, Loading, useNotify } from '../components/ui.tsx';
import { date, moneyExact, number } from '../format.ts';
import { useAccess } from '../session.ts';

export function Teams() {
  const { plan: planId } = useParams({ from: '/plans/$plan/teams' });
  const access = useAccess();
  const view = useQuery({ queryKey: ['catalogue', planId], queryFn: () => get<CatalogueView>(`/plans/${planId}/catalogue`) });
  const [dialog, setDialog] = useState<'role' | 'team' | RoleView>();
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { roles, teams, roleTypes, plan } = view.data;
  const editRates = canAccess(access, 'plan.rates', 'write') && hasPermission(access, 'view-costs');
  const editTeams = canAccess(access, 'plan.teams', 'write');
  const showRates = hasPermission(access, 'view-costs');
  const close = () => setDialog(undefined);
  const done = async (message: string) => { await queryClient.invalidateQueries({ queryKey: ['catalogue', planId] }); await queryClient.invalidateQueries({ queryKey: ['project', planId] }); close(); notify({ message }); };

  return (
    <main className="mx-auto grid w-full max-w-[1180px] gap-10 px-6 py-8">
      <h1>Teams and rates</h1>
      {canAccess(access, 'plan.rates') && <section>
        <div className="mb-3 flex items-center justify-between"><h2>{showRates ? 'Roles and rates' : 'Roles'}</h2>{editRates && <Button variant={roles.length ? 'plain' : 'main'} onClick={() => setDialog('role')}>Add role</Button>}</div>
        {roles.length ? (
          <div className="overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
            <thead><tr><th>Role</th><th className="num">Grade</th><th>Type</th>{showRates && <th>Rates</th>}{editRates && <th><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>{roles.map((r) => (
              <tr key={r.id}><td className="font-medium">{r.name}</td><td className="num">{r.grade}</td><td>{r.type}</td>
                {showRates && <td>{r.rates?.length ? r.rates.map((x) => <div key={x.id}>{x.currency} {moneyExact(x.amount)} per {x.unit} <span className="text-quiet">from {date(x.startDate)}</span></div>) : <span className="text-warn">No rate yet, so it cannot be assigned</span>}</td>}
                {editRates && <td className="num"><button type="button" className="text-slate underline underline-offset-3" aria-label={`Add rate for ${r.name}`} onClick={() => setDialog(r)}>Add rate</button></td>}
              </tr>))}</tbody></table></div>
        ) : <p className="text-quiet">{editRates ? 'Start here. Add the roles this plan needs and what each one costs.' : 'No roles yet.'}</p>}
      </section>}

      {canAccess(access, 'plan.teams') && <section>
        <div className="mb-3 flex items-center justify-between"><h2>Delivery teams</h2>{editTeams && roles.length > 0 && <Button variant={teams.length ? 'plain' : 'main'} onClick={() => setDialog('team')}>Add team</Button>}</div>
        {teams.length ? (
          <div className="overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
            <thead><tr><th>Team</th><th>Roles</th><th className="num">People</th></tr></thead>
            <tbody>{teams.map((t) => <tr key={t.id}><td className="font-medium">{t.name}</td><td>{t.roles.map((r) => `${number(r.quantity)} × ${r.roleName}`).join(', ')}</td><td className="num">{number(t.roles.reduce((n, r) => n + Number(r.quantity), 0).toFixed(2))}</td></tr>)}</tbody></table></div>
        ) : <p className="text-quiet">{roles.length ? 'A delivery team is a set of roles, such as 2 developers and 1 tester.' : 'Add roles first, then combine them into teams.'}</p>}
      </section>}

      {dialog === 'role' && <Dialog title="Add role" onClose={close}>
        <Form submit="Add role" onCancel={close} action={async ({ name, grade, typeId, ...rate }) => {
          await api('POST', `/plans/${planId}/roles`, { name, grade, typeId, rate });
          await done(`${name} added`);
        }}>
          <Field label="Name" name="name" />
          <div className="grid grid-cols-2 gap-4">
            <Field label="Grade" name="grade" defaultValue="8">{Array.from({ length: 8 }, (_, i) => <option key={i}>{i + 5}</option>)}</Field>
            <Field label="Type" name="typeId" defaultValue={roleTypes.find((t) => t.name === 'FTE')?.id}>{roleTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Field>
          </div>
          <RateFields currency={plan.currency} start={plan.startDate} />
        </Form>
      </Dialog>}
      {typeof dialog === 'object' && <Dialog title={`Add rate for ${dialog.name}`} description="It applies from its start date until a later rate begins." onClose={close}>
        <Form submit="Add rate" onCancel={close} action={async (v) => { await api('POST', `/plans/${planId}/roles/${dialog.id}/rates`, v); await done('Rate added'); }}><RateFields currency={plan.currency} start={plan.startDate} /></Form>
      </Dialog>}
      {dialog === 'team' && <Dialog title="Add delivery team" description="Enter how many people the team needs in each role. Fractions are fine." onClose={close}>
        <Form submit="Add team" onCancel={close} action={async ({ name, ...quantities }) => {
          await api('POST', `/plans/${planId}/teams`, { name, roles: Object.entries(quantities).filter(([, q]) => q.trim()).map(([roleId, quantity]) => ({ roleId, quantity })) });
          await done(`${name} added`);
        }}>
          <Field label="Name" name="name" />
          {roles.map((r) => <Field key={r.id} label={`${r.name}, grade ${r.grade}, ${r.type}`} name={r.id} inputMode="decimal" placeholder="0" />)}
        </Form>
      </Dialog>}
    </main>
  );
}

const RateFields = ({ currency, start }: { currency: string; start: string }) => <>
  <input type="hidden" name="currency" value={currency} />
  <div className="grid grid-cols-3 gap-4">
    <Field label={`Rate (${currency})`} name="amount" inputMode="decimal" />
    <Field label="Per" name="unit" defaultValue="day">{RATE_UNITS.map((u) => <option key={u}>{u}</option>)}</Field>
    <Field label="From" name="startDate" type="date" defaultValue={start} />
  </div>
</>;
