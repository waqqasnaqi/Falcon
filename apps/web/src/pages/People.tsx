import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { canAccess, hasPermission, type PeopleView, type PersonView } from '@falcon/shared';
import { ApiFailure, api, get, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { Button, Confirm, Dialog, Empty, Failed, Field, Form, Loading, saveChanges, useNotify, ExportButton } from '../components/ui.tsx';
import { date } from '../format.ts';
import { useAccess } from '../session.ts';
import { countryField } from './Capacity.tsx';

export function People() {
  const access = useAccess();
  const filter = useSearch({ from: '/people' });
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['people', query], queryFn: () => get<PeopleView>(`/people?${query}`), placeholderData: keepPreviousData });
  const [open, setOpen] = useState<'new' | PersonView>();
  const notify = useNotify();
  const canWrite = canAccess(access, 'people.directory', 'write');
  const contacts = hasPermission(access, 'view-contacts');
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { people, total, types, employers, locations, teams, countries } = view.data;
  return (
    <main className="mx-auto w-full max-w-[1280px] px-6 py-8">
      <div className="mb-4 flex items-center justify-between gap-4">
        <div><h1>People</h1><p className="text-quiet">{people.length === total ? `${total} in the directory` : `${people.length} of ${total}`}</p></div>
        <div className="flex gap-2"><ExportButton path={`/people?${query}`} />{canWrite && <Button variant="main" onClick={() => setOpen('new')}>Add person</Button>}</div>
      </div>
      {total > 0 && <div className="mb-5"><FilterBar filter={filter} fields={[
            { key: 'q', label: 'Name or employee ID', type: 'search' }, { key: 'type', label: 'Type', many: true, options: types.map((t) => ({ value: t.id, label: t.name })) }, { key: 'status', label: 'Status', options: [{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }] },
            ...(employers.length ? [{ key: 'employer', label: 'Employer', many: true, options: employers }] : []), ...(locations.length ? [{ key: 'location', label: 'Location', many: true, options: locations }] : []),
            ...countryField(countries), ...(teams.length ? [{ key: 'team', label: 'Team', many: true, options: teams.map((t) => ({ value: t.id, label: t.name })) }] : []),
            { key: 'login', label: 'Login', options: [{ value: 'yes', label: 'Has a login' }, { value: 'no', label: 'No login' }] }, { key: 'dates', label: 'Here during', type: 'dates', all: 'Any time' }]} /></div>}
      {!people.length ? <Empty title={total ? 'Nobody matches these filters' : 'The directory is empty'}>{total ? 'Change or clear the filters to see more.' : canWrite ? 'Add everyone you plan with, once. They do not need a login.' : 'People appear here once a resource or capacity manager adds them.'}</Empty> : (
        <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface"><table className="table">
          <thead><tr><th>Name</th><th>Type</th><th>Employer</th><th>Location</th>{countries.length > 0 && <th>Country</th>}{teams.length > 0 && <th>Team</th>}<th>Dates</th>{contacts && <th>Contact</th>}<th>Login</th><th>Status</th>{canWrite && <th><span className="sr-only">Actions</span></th>}</tr></thead>
          <tbody>{people.map((p) => (
            <tr key={p.id}>
              <td className="font-medium">{p.name}{p.employeeId && <span className="block text-[13px] font-normal text-quiet">{p.employeeId}</span>}</td><td>{p.type}</td><td>{p.employer}</td><td>{p.location}</td>{countries.length > 0 && <td>{p.country}</td>}{teams.length > 0 && <td>{p.teams}</td>}
              <td className="whitespace-nowrap">{p.startDate && p.endDate ? `${date(p.startDate)} to ${date(p.endDate)}` : p.startDate ? `From ${date(p.startDate)}` : p.endDate ? `Until ${date(p.endDate)}` : ''}</td>
              {contacts && <td>{p.contact?.email}{p.contact?.phone && <span className="block text-quiet">{p.contact.phone}</span>}</td>}
              <td>{p.hasLogin ? 'Yes' : <span className="text-quiet">No</span>}</td><td>{p.active ? 'Active' : <span className="text-quiet">Inactive</span>}</td>
              {canWrite && <td className="num">{!p.erased && <button type="button" className="text-slate underline underline-offset-3" aria-label={`Edit ${p.name}`} onClick={() => setOpen(p)}>Edit</button>}</td>}
            </tr>))}</tbody></table></div>
      )}
      {open && <PersonDialog view={view.data} person={open === 'new' ? undefined : open} contacts={contacts} onClose={() => setOpen(undefined)} onDone={async (message) => { await refresh(); setOpen(undefined); notify({ message }); }} />}
    </main>
  );
}

export function PersonDialog({ view, person: p, contacts, onClose, onDone }: { view: PeopleView; person?: PersonView; contacts: boolean; onClose: () => void; onDone: (message: string) => Promise<void> }) {
  const [twin, setTwin] = useState<string>();
  const [removing, setRemoving] = useState<'delete' | 'erase'>();
  const { superAdmin } = useAccess();
  if (p && removing === 'delete') return <Confirm title={`Delete ${p.name}?`} action="Delete person" danger onClose={() => setRemoving(undefined)} run={async () => { await api('DELETE', `/people/${p.id}`); await onDone(`${p.name} deleted`); }}>For someone added by mistake. It works only while they have no assignments, leave, login or other records. If they have left, make them inactive instead.</Confirm>;
  if (p && removing === 'erase') return <Confirm title={`Erase the personal details of ${p.name}?`} action="Erase for good" danger onClose={() => setRemoving(undefined)} run={async () => { await api('POST', `/people/${p.id}/erase`); await onDone('Personal details erased'); }}>
    <p>This cannot be undone. Their name becomes “Former person” and a number everywhere, history included. Their contact details, employee ID, employer, location and leave notes are removed. Dates, cost and capacity stay as they are.</p>
    <p className="mt-3">It does not reach their username, names typed into notes or as a plan’s manager or sponsor, or Excel files already downloaded. If someone else has the same name, a few history entries that could mean either of them stay. Safety copies on the server keep the old details until they are cleared out, but restoring one does not bring them back.</p></Confirm>;
  return (
    <Dialog title={p ? `Edit ${p.name}` : 'Add person'} onClose={onClose}>
      <Form submit={p ? 'Save person' : twin ? 'Add anyway' : 'Add person'} onCancel={onClose} action={async (v, data) => {
        const values = { ...v, active: p ? data.has('active') : true };
        if (p) { await saveChanges(`/people/${p.id}`, { ...p, ...p.contact }, values); return onDone('Person saved'); }
        try { await api('POST', '/people', { ...values, confirmed: twin === v.name }); } catch (e) { setTwin(e instanceof ApiFailure && e.body.code === 'similar' ? v.name : undefined); throw e; }
        await onDone(`${v.name} added`);
      }}>
        <Field label="Name" name="name" defaultValue={p?.name} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Type" name="typeId" defaultValue={p?.typeId ?? view.types.find((t) => t.name === 'FTE')?.id}>{view.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Field>
          <Field label="Employee ID" name="employeeId" defaultValue={p?.employeeId ?? ''} />
          <Field label="Employer" name="employer" list="employers" defaultValue={p?.employer} autoComplete="off" /><Field label="Location" name="location" list="locations" defaultValue={p?.location} autoComplete="off" />
          {view.countries.length > 0 && <Field label="Country" name="countryId" defaultValue={p?.countryId ?? ''} hint="Sets their holidays and weekend" className="col-span-2"><option value="">None, follows the standard calendar</option>{view.countries.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>}
          <Field label="Start date" name="startDate" type="date" defaultValue={p?.startDate ?? ''} /><Field label="End date" name="endDate" type="date" defaultValue={p?.endDate ?? ''} />
          {contacts && <><Field label="Email" name="email" type="email" defaultValue={p?.contact?.email ?? ''} autoComplete="off" /><Field label="Phone" name="phone" type="tel" defaultValue={p?.contact?.phone ?? ''} autoComplete="off" /></>}
        </div>
        <datalist id="employers">{view.employers.map((e) => <option key={e} value={e} />)}</datalist><datalist id="locations">{view.locations.map((l) => <option key={l} value={l} />)}</datalist>
        {p && <label className="flex items-center gap-2"><input type="checkbox" name="active" defaultChecked={p.active} className="size-4 accent-(--slate)" />Active. Clear this when someone leaves; their history stays.</label>}
        {p && <div className="flex flex-wrap gap-x-2 border-t border-line pt-3"><Button variant="danger" className="-ml-3.5" onClick={() => setRemoving('delete')}>Delete person</Button>{superAdmin && <Button variant="danger" onClick={() => setRemoving('erase')}>Erase personal details</Button>}</div>}
      </Form>
    </Dialog>
  );
}
