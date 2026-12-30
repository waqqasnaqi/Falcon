import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { PLAN_STATUSES, canAccess, hasPermission, type PlanSummary, type PlansView } from '@falcon/shared';
import { api, get, refresh, toQuery } from '../api.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { Button, Confirm, ExportButton, Dialog, Empty, Failed, Field, Form, Loading, RowMenu, StatusDot, saveChanges, useNotify } from '../components/ui.tsx';
import { date, localToday, money, moneyExact } from '../format.ts';
import { planHome } from '../navigation.ts';
import { useAccess } from '../session.ts';

type Open = { kind: 'new' } | { kind: 'edit' | 'duplicate' | 'commit' | 'delete'; plan: PlanSummary };

export function Plans() {
  const access = useAccess();
  const filter = useSearch({ from: '/plans' });
  const query = toQuery(filter);
  const view = useQuery({ queryKey: ['plans', query], queryFn: () => get<PlansView>(`/plans?${query}`), placeholderData: keepPreviousData });
  const [open, setOpen] = useState<Open>();
  const notify = useNotify();
  const canWrite = canAccess(access, 'plan.plans', 'write');
  const budgets = canAccess(access, 'plan.budget') && hasPermission(access, 'view-costs');
  const target = planHome(access);
  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const { plans, total, departments, sponsors, managers, currencies } = view.data;
  const close = () => setOpen(undefined);
  const done = async (message: string) => { await refresh(); close(); notify({ message }); };
  return (
    <main className="w-full max-w-[1600px] px-6 pt-5 pb-10">
      <div className="mb-4 flex items-start justify-between gap-4">
        <h1>Plans</h1>
        <div className="flex gap-2"><ExportButton path={`/plans?${query}`} />{canWrite && <Button variant="main" onClick={() => setOpen({ kind: 'new' })}>Create plan</Button>}</div>
      </div>
      <div className="mb-5">
          <FilterBar filter={filter} fields={[
            { key: 'q', label: 'Search', type: 'search' }, { key: 'status', label: 'Status', many: true, options: PLAN_STATUSES }, { key: 'committed', label: 'Committed', options: [{ value: 'yes', label: 'Committed' }, { value: 'no', label: 'Not committed' }] },
            ...(departments.length ? [{ key: 'department', label: 'Department', many: true, options: departments }] : []), ...(managers.length ? [{ key: 'manager', label: 'Manager', many: true, more: true, options: managers }] : []), ...(sponsors.length ? [{ key: 'sponsor', label: 'Sponsor', many: true, more: true, options: sponsors }] : []), ...(currencies.length > 1 ? [{ key: 'currency', label: 'Currency', many: true, options: currencies }] : []),
            { key: 'dates', label: 'Dates', type: 'dates' },
            ...(budgets ? [{ key: 'budgetFrom', label: 'Budget from', type: 'number' as const, more: true }, { key: 'budgetTo', label: 'Budget to', type: 'number' as const, more: true }] : [])]} />
      </div>
      {!plans.length ? <Empty title={total ? 'No plans match these filters' : 'No plans yet'}>{total ? 'Change or clear the filters to see more.' : 'Plans appear here once a plan manager creates one.'}</Empty> : (
        <div className="relative overflow-x-auto rounded-[8px] border border-line bg-surface">
          <table className="table">
            <thead><tr><th>Plan</th><th>Status</th><th>Committed</th><th>Dates</th><th>Manager</th><th>Department</th><th>Currency</th>{budgets && <th className="num">Budget</th>}<th className="num">Lines</th>{canWrite && <th><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>
              {plans.map((p) => (
                <tr key={p.id} className="hover:bg-raised">
                  <td><Link to={target} params={{ plan: p.id }} className="font-medium text-slate underline-offset-3 hover:underline">{p.name}</Link></td>
                  <td><span className="inline-flex items-center gap-2 whitespace-nowrap"><StatusDot status={p.status} />{p.status}</span></td>
                  <td>{p.committed ? <strong className="font-semibold">Yes</strong> : <span className="text-quiet">No</span>}</td>
                  <td className="whitespace-nowrap">{date(p.startDate)} to {date(p.endDate)}</td>
                  <td>{p.manager}</td><td>{p.department}</td><td>{p.currency}</td>{budgets && <td className="num" title={p.costs?.budget ? moneyExact(p.costs.budget) : undefined}>{p.costs?.budget ? money(p.costs.budget) : <span className="text-quiet">Not set</span>}</td>}<td className="num">{p.lineCount}</td>
                  {canWrite && <td className="num py-1!"><RowMenu label={`Actions for ${p.name}`} items={[
                    { label: 'Edit details', run: () => setOpen({ kind: 'edit', plan: p }) }, { label: 'Duplicate', run: () => setOpen({ kind: 'duplicate', plan: p }) },
                    hasPermission(access, 'commit-plan') && { label: p.committed ? 'Uncommit' : 'Commit', run: () => setOpen({ kind: 'commit', plan: p }) },
                    hasPermission(access, 'delete-plan') && { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', plan: p }) }]} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open?.kind === 'new' && <NewPlan plans={plans} onClose={close} />}
      {open?.kind === 'edit' && <EditPlan plan={open.plan} onClose={close} onDone={() => done('Plan saved')} />}
      {open?.kind === 'duplicate' && <Dialog title={`Duplicate ${open.plan.name}`} description="Copies its setup, work, costs and milestones. The copy is an uncommitted draft." onClose={close}>
        <Form submit="Duplicate plan" onCancel={close} action={async (v) => { await api('POST', `/plans/${open.plan.id}/duplicate`, v); await done(`${v.name} created`); }}><Field label="Name of the copy" name="name" defaultValue={`${open.plan.name} copy`} /></Form>
      </Dialog>}
      {open?.kind === 'commit' && <CommitPlan plan={open.plan} onClose={close} />}
      {open?.kind === 'delete' && <Confirm title={`Delete ${open.plan.name}?`} action="Delete plan" danger onClose={close} run={async () => { await api('DELETE', `/plans/${open.plan.id}`); await done(`${open.plan.name} deleted`); }}>
        This removes its {open.plan.lineCount} {open.plan.lineCount === 1 ? 'line' : 'lines'}, teams, people assignments, rates, milestones and saved versions. It cannot be undone.
      </Confirm>}
    </main>
  );
}

/** Committing also saves a version, so what was agreed can always be found again. */
export function CommitPlan({ plan, onClose }: { plan: PlanSummary; onClose: () => void }) {
  const access = useAccess(), notify = useNotify();
  const keeps = !plan.committed && canAccess(access, 'plan.audit', 'write');
  const [keep, setKeep] = useState(keeps);
  const run = async (confirmed: boolean) => {
    await api('POST', `/plans/${plan.id}/committed`, { committed: !plan.committed, confirmed });
    // It is committed by now, so a version that fails must not look like a commit that failed.
    const lost = keep && await api('POST', `/plans/${plan.id}/versions`, { name: `Committed ${date(localToday())}` }).then(() => false, () => true);
    await refresh();
    notify(lost ? { message: 'Plan committed, but no version was saved. Save one on the History page.', bad: true } : { message: plan.committed ? 'Plan uncommitted' : keep ? 'Plan committed and a version saved' : 'Plan committed' });
  };
  return <Confirm title={plan.committed ? `Uncommit ${plan.name}?` : `Commit ${plan.name}?`} action={plan.committed ? 'Uncommit plan' : 'Commit plan'} anyway="Commit anyway" onClose={onClose} run={run}>
    {plan.committed ? 'It will no longer count towards people\'s total allocation.' : 'It will count towards people\'s total allocation across plans. Keep drafts and what-if copies uncommitted.'}
    {keeps && <label className="mt-4 flex items-center gap-2.5 text-ink"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />Save a version of what was agreed</label>}
  </Confirm>;
}

export function NewPlan({ plans, onClose }: { plans: PlanSummary[]; onClose: () => void }) {
  const navigate = useNavigate();
  const year = new Date().getFullYear();
  return (
    <Dialog title="Create plan" onClose={onClose}>
      <Form submit="Create plan" onCancel={onClose} action={async (v) => {
        const { id } = await api<{ id: string }>('POST', '/plans', v);
        await refresh();
        onClose();
        await navigate({ to: v.copySetupFrom ? '/plans/$plan/project' : '/plans/$plan/teams', params: { plan: id } });
      }}>
        <Field label="Name" name="name" />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Start date" name="startDate" type="date" defaultValue={`${year}-01-01`} />
          <Field label="End date" name="endDate" type="date" defaultValue={`${year}-12-31`} />
        </div>
        <Field label="Copy setup from" name="copySetupFrom" defaultValue="" hint="Brings its roles, rates, teams and their people, calendar and exchange rates, but no work"><option value="">Nothing, start empty</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Field>
        <Field label="Currency" name="currency" defaultValue="AED" maxLength={3} hint="Three-letter code. All costs are shown in it." />
      </Form>
    </Dialog>
  );
}

export function EditPlan({ plan, onClose, onDone }: { plan: PlanSummary; onClose: () => void; onDone: () => Promise<void> }) {
  return (
    <Dialog title="Edit plan" onClose={onClose}>
      <Form submit="Save plan" onCancel={onClose} action={async (v) => { await saveChanges(`/plans/${plan.id}`, { ...plan }, v); await onDone(); }}>
        <Field label="Name" name="name" defaultValue={plan.name} />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Start date" name="startDate" type="date" defaultValue={plan.startDate} /><Field label="End date" name="endDate" type="date" defaultValue={plan.endDate} />
          <Field label="Status" name="status" defaultValue={plan.status}>{PLAN_STATUSES.map((s) => <option key={s}>{s}</option>)}</Field><Field label="Currency" name="currency" defaultValue={plan.currency} maxLength={3} />
          <Field label="Sponsor" name="sponsor" defaultValue={plan.sponsor} /><Field label="Manager" name="manager" defaultValue={plan.manager} />
        </div>
        <Field label="Department" name="department" defaultValue={plan.department} /><Field label="Notes" name="notes" long defaultValue={plan.notes} />
      </Form>
    </Dialog>
  );
}
