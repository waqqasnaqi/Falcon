import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useParams, useSearch } from '@tanstack/react-router';
import { RATE_UNITS, canAccess, hasPermission, type CatalogueView, type RateView, type RoleView } from '@falcon/shared';
import { api, get, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { Button, Confirm, Dialog, Failed, Field, Form, Loading, RowMenu, saveChanges, useNotify, ExportButton } from '../components/ui.tsx';
import { date, moneyExact, number } from '../format.ts';
import { useAccess } from '../session.ts';
import { CapabilityOptions, capabilityField } from './Capacity.tsx';

type Team = CatalogueView['teams'][number];
type Open = { kind: 'role'; role?: RoleView } | { kind: 'rate'; role: RoleView; rate?: RateView } | { kind: 'team'; team?: Team } | { kind: 'capabilities' } | { kind: 'exchange'; currency?: string; value?: string } | { kind: 'delete'; title: string; note: string; path: string };
const link = 'text-slate underline decoration-line underline-offset-3 hover:decoration-current';

export function Teams() {
  const { plan: planId } = useParams({ from: '/plans/$plan/teams' });
  const access = useAccess();
  const filter = useSearch({ from: '/plans/$plan/teams' });
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['catalogue', planId, query], queryFn: () => get<CatalogueView>(`/plans/${planId}/catalogue?${query}`), placeholderData: keepPreviousData });
  const [open, setOpen] = useState<Open>();
  const notify = useNotify();
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { roles, teams, roleTypes, capabilities, plan, exchange, organisationTeams, shown } = view.data;
  const shownRoles = roles.filter((r) => shown.roles.includes(r.id)), shownTeams = teams.filter((t) => shown.teams.includes(t.id));
  const grades = [...new Set(roles.map((r) => String(r.grade)))].sort((a, b) => Number(a) - Number(b)), choices = (list: { id: string; name: string }[]) => list.map((x) => ({ value: x.id, label: x.name }));
  const linked = organisationTeams.length > 0, organisation = new Map(organisationTeams.map((t) => [t.id, t.name]));
  const base = `/plans/${planId}`;
  const showRates = hasPermission(access, 'view-costs');
  const editRates = canAccess(access, 'plan.rates', 'write') && showRates;
  const editTeams = canAccess(access, 'plan.teams', 'write');
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); close(); notify({ message }); };
  /** How much one unit of a currency is worth in the plan currency. */
  const planValue = Number(exchange.find((e) => e.currency === plan.currency)?.value ?? 1);
  const worth = (value: string) => String(Number((Number(value) / planValue).toFixed(6)));
  const rateFields = (r?: RateView) => <div className="grid grid-cols-2 gap-4">
    <Field label="Rate" name="amount" inputMode="decimal" defaultValue={r?.amount} />
    <Field label="Currency" name="currency" defaultValue={r?.currency ?? plan.currency}>{exchange.map((e) => <option key={e.currency}>{e.currency}</option>)}</Field>
    <Field label="Per" name="unit" defaultValue={r?.unit ?? 'day'}>{RATE_UNITS.map((u) => <option key={u}>{u}</option>)}</Field>
    <Field label="From" name="startDate" type="date" defaultValue={r?.startDate ?? plan.startDate} />
  </div>;

  return (
    <main className="mx-auto grid w-full max-w-[1180px] gap-10 px-6 py-8">
      <div className="flex items-center justify-between gap-4"><h1>Teams and rates</h1><ExportButton path={`/plans/${planId}/catalogue?${query}`} /></div>
      {roles.length > 0 && <FilterBar filter={filter} fields={[
        ...(teams.length ? [{ key: 'team', label: 'Delivery team', many: true, options: choices(teams) }] : []), { key: 'role', label: 'Role', many: true, options: choices(roles) }, { key: 'roleType', label: 'Role type', many: true, options: choices(roleTypes) }, ...capabilityField(capabilities), { key: 'grade', label: 'Grade', many: true, options: grades },
        ...(linked ? [{ key: 'organisationTeam', label: 'Organisation team', many: true, more: true, options: [{ value: 'none', label: 'Not linked' }, ...choices(organisationTeams)] }] : []),
        ...(showRates ? [{ key: 'currency', label: 'Currency', many: true, more: true, options: exchange.map((e) => e.currency) }, { key: 'on', label: 'Rates on', type: 'date' as const, more: true }, { key: 'rateFrom', label: 'Rate from', type: 'number' as const, more: true }, { key: 'rateTo', label: 'Rate to', type: 'number' as const, more: true }] : []),
      ]} />}
      {canAccess(access, 'plan.rates') && <section>
        <div className="mb-3 flex items-center justify-between"><h2>{showRates ? 'Roles and rates' : 'Roles'}</h2>{editRates && <div className="flex gap-2">{roles.length > 0 && capabilities.length > 0 && <Button onClick={() => setOpen({ kind: 'capabilities' })}>Set capabilities</Button>}<Button variant={roles.length ? 'plain' : 'main'} onClick={() => setOpen({ kind: 'role' })}>Add role</Button></div>}</div>
        {roles.length > 0 && !shownRoles.length ? <p className="text-quiet">No roles match these filters.</p> : roles.length ? (
          <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
            <thead><tr><th>Role</th><th className="num">Grade</th><th>Type</th>{capabilities.length > 0 && <th>Capability</th>}{showRates && <th>Rates</th>}{editRates && <th><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>{shownRoles.map((r) => (
              <tr key={r.id}><td className="font-medium">{r.name}</td><td className="num">{r.grade}</td><td>{r.type}</td>{capabilities.length > 0 && <td>{r.capability || <span className="text-quiet">Not set</span>}</td>}
                {showRates && <td>{r.rates?.length ? r.rates.map((x) => { const text = `${x.currency} ${moneyExact(x.amount)} per ${x.unit}`; return <div key={x.id}>{editRates ? <button type="button" className={link} aria-label={`${text}, edit rate for ${r.name}`} onClick={() => setOpen({ kind: 'rate', role: r, rate: x })}>{text}</button> : text} <span className="text-quiet">from {date(x.startDate)}</span></div>; }) : <span className="text-warn">No rate yet, so it cannot be assigned</span>}</td>}
                {editRates && <td className="num py-1!"><RowMenu label={`Actions for ${r.name}`} items={[{ label: 'Add rate', run: () => setOpen({ kind: 'rate', role: r }) }, { label: 'Edit role', run: () => setOpen({ kind: 'role', role: r }) },
                  { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', title: `Delete ${r.name}?`, note: 'Its rates are deleted too.', path: `${base}/roles/${r.id}` }) }]} /></td>}
              </tr>))}</tbody></table></div>
        ) : <p className="text-quiet">{editRates ? 'Start here. Add the roles this plan needs and what each one costs.' : 'No roles yet.'}</p>}
      </section>}

      {canAccess(access, 'plan.teams') && <section>
        <div className="mb-3 flex items-center justify-between"><h2>Delivery teams</h2>{editTeams && roles.length > 0 && <Button variant={teams.length ? 'plain' : 'main'} onClick={() => setOpen({ kind: 'team' })}>Add team</Button>}</div>
        {teams.length > 0 && !shownTeams.length ? <p className="text-quiet">No teams match these filters.</p> : teams.length ? (
          <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
            <thead><tr><th>Team</th><th>Roles</th>{linked && <th>Organisation team</th>}<th className="num">People</th>{editTeams && <th><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>{shownTeams.map((t) => <tr key={t.id}><td className="font-medium">{t.name}</td><td>{t.roles.map((r) => `${number(r.quantity)} × ${r.roleName}`).join(', ')}</td>{linked && <td>{organisation.get(t.organisationTeamId ?? '') ?? <span className="text-quiet">Not linked</span>}</td>}<td className="num">{number(t.roles.reduce((n, r) => n + Number(r.quantity), 0).toFixed(2))}</td>
              {editTeams && <td className="num py-1!"><RowMenu label={`Actions for ${t.name}`} items={[{ label: 'Edit team', run: () => setOpen({ kind: 'team', team: t }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', title: `Delete ${t.name}?`, note: 'The roles themselves stay.', path: `${base}/teams/${t.id}` }) }]} /></td>}</tr>)}</tbody></table></div>
        ) : <p className="text-quiet">{roles.length ? 'A delivery team is a set of roles, such as 2 developers and 1 tester.' : 'Add roles first, then combine them into teams.'}</p>}
      </section>}

      {canAccess(access, 'plan.rates') && showRates && <section>
        <div className="mb-3 flex items-center justify-between"><h2>Exchange rates</h2>{editRates && <Button onClick={() => setOpen({ kind: 'exchange' })}>Add currency</Button>}</div>
        {exchange.length > 1 ? <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
          <thead><tr><th>Currency</th><th>Worth</th>{editRates && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{exchange.filter((e) => e.currency !== plan.currency).map((e) => <tr key={e.currency}><td className="font-medium">1 {e.currency}</td><td>{worth(e.value)} {plan.currency}</td>
            {editRates && <td className="num py-1!"><RowMenu label={`Actions for ${e.currency}`} items={[{ label: 'Change rate', run: () => setOpen({ kind: 'exchange', currency: e.currency, value: e.value }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', title: `Delete ${e.currency}?`, note: 'Rates can no longer be entered in it.', path: `${base}/exchange/${e.currency}` }) }]} /></td>}</tr>)}</tbody></table></div>
          : <p className="text-quiet">Everything is in {plan.currency}. Add a currency to enter rates in it or to change the plan's currency.</p>}
      </section>}

      {open?.kind === 'role' && <Dialog title={open.role ? `Edit ${open.role.name}` : 'Add role'} onClose={close}>
        <Form submit={open.role ? 'Save role' : 'Add role'} onCancel={close} action={async ({ name, grade, typeId, capabilityId = '', ...rate }) => {
          if (open.role) await saveChanges(`${base}/roles/${open.role.id}`, { ...open.role }, { name, grade: Number(grade), typeId, capabilityId }); else await api('POST', `${base}/roles`, { name, grade, typeId, capabilityId, rate });
          await done(open.role ? 'Role saved' : `${name} added`);
        }}>
          <Field label="Name" name="name" defaultValue={open.role?.name} />
          <div className="grid grid-cols-2 gap-4">
            <Field label="Grade" name="grade" defaultValue={open.role?.grade ?? 8}>{Array.from({ length: 8 }, (_, i) => <option key={i}>{i + 5}</option>)}</Field>
            <Field label="Type" name="typeId" defaultValue={open.role?.typeId ?? roleTypes.find((t) => t.name === 'FTE')?.id}>{roleTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Field>
          </div>
          {capabilities.length > 0 && <Field label="Capability" name="capabilityId" defaultValue={open.role?.capabilityId ?? ''} hint="The kind of work it is. Open places count under it on Availability."><CapabilityOptions all={capabilities} now={open.role?.capabilityId} /></Field>}
          {!open.role && rateFields()}
        </Form></Dialog>}
      {open?.kind === 'capabilities' && <Dialog title="Set capabilities" description="The kind of work each role is. Open places count under it on Availability." onClose={close}>
        <Form submit="Save capabilities" onCancel={close} action={async (v) => {
          const changed = roles.map((r) => ({ id: r.id, from: r.capabilityId, to: v[r.id] || null })).filter((r) => r.from !== r.to);
          if (changed.length) await api('POST', `${base}/roles/capabilities`, { roles: changed });
          await done('Capabilities saved');
        }}>{roles.map((r) => <Field key={r.id} label={`${r.name}, grade ${r.grade}, ${r.type}`} name={r.id} defaultValue={r.capabilityId ?? ''}><CapabilityOptions all={capabilities} now={r.capabilityId} /></Field>)}</Form></Dialog>}
      {open?.kind === 'rate' && <Dialog title={`${open.rate ? 'Edit' : 'Add'} rate for ${open.role.name}`} description="It applies from its start date until a later rate begins." onClose={close}>
        <Form submit={open.rate ? 'Save rate' : 'Add rate'} onCancel={close} action={async (v) => { if (open.rate) await saveChanges(`${base}/rates/${open.rate.id}`, { ...open.rate }, v); else await api('POST', `${base}/roles/${open.role.id}/rates`, v); await done(open.rate ? 'Rate saved' : 'Rate added'); }}>
          {rateFields(open.rate)}
          {open.rate && <Button variant="danger" className="justify-self-start" onClick={() => setOpen({ kind: 'delete', title: 'Delete this rate?', note: 'The rate before it will apply instead.', path: `${base}/rates/${open.rate!.id}` })}>Delete rate</Button>}
        </Form></Dialog>}
      {open?.kind === 'team' && <Dialog title={open.team ? `Edit ${open.team.name}` : 'Add delivery team'} description="Enter how many people the team needs in each role. Fractions are fine." onClose={close}>
        <Form submit={open.team ? 'Save team' : 'Add team'} onCancel={close} action={async ({ name, organisationTeamId = '', ...quantities }) => {
          const wanted = Object.entries(quantities).filter(([, q]) => q.trim() && q.trim() !== '0').map(([roleId, quantity]) => ({ roleId, quantity }));
          if (open.team) await saveChanges(`${base}/teams/${open.team.id}`, { name: open.team.name, ...(linked && { organisationTeamId: open.team.organisationTeamId }), roles: open.team.roles.map(({ roleId, quantity }) => ({ roleId, quantity })) }, { name, ...(linked && { organisationTeamId }), roles: wanted }); else await api('POST', `${base}/teams`, { name, organisationTeamId, roles: wanted });
          await done(open.team ? 'Team saved' : `${name} added`);
        }}>
          <Field label="Name" name="name" defaultValue={open.team?.name} />
          {linked && <Field label="Organisation team" name="organisationTeamId" defaultValue={open.team?.organisationTeamId ?? ''} hint="Whose capacity this work uses. Demand only counts linked teams."><option value="">Not linked</option>{organisationTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Field>}
          {roles.map((r) => { const q = open.team?.roles.find((x) => x.roleId === r.id)?.quantity; return <Field key={r.id} label={`${r.name}, grade ${r.grade}, ${r.type}`} name={r.id} inputMode="decimal" placeholder="0" defaultValue={q && number(q)} />; })}
        </Form></Dialog>}
      {open?.kind === 'exchange' && <Dialog title={open.currency ? `Change the ${open.currency} rate` : 'Add currency'} description="Changing a rate updates every cost in that currency." onClose={close}>
        <Form submit={open.currency ? 'Save rate' : 'Add currency'} onCancel={close} action={async (v) => {
          const typed = Number(v.value);
          await api('PUT', `${base}/exchange`, { currency: open.currency ?? v.currency, from: open.value ?? null, value: planValue === 1 || !Number.isFinite(typed) ? v.value : String(Number((typed * planValue).toFixed(8))) });
          await done('Exchange rate saved');
        }}>
          {!open.currency && <Field label="Currency" name="currency" maxLength={3} placeholder="USD" />}
          <Field label={`One unit is worth how many ${plan.currency}?`} name="value" inputMode="decimal" defaultValue={open.currency && worth(open.value!)} />
        </Form></Dialog>}
      {open?.kind === 'delete' && <Confirm title={open.title} action="Delete" danger onClose={close} run={async () => { await api('DELETE', open.path); await done('Deleted'); }}>{open.note}</Confirm>}
    </main>
  );
}
