import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { canAccess, type PlanSummary } from '@falcon/shared';
import { api, get, queryClient } from '../api.ts';
import { Button, Dialog, Empty, Failed, Field, Form, Loading, StatusDot } from '../components/ui.tsx';
import { date } from '../format.ts';
import { useAccess } from '../session.ts';

export function Plans() {
  const access = useAccess();
  const plans = useQuery({ queryKey: ['plans'], queryFn: () => get<PlanSummary[]>('/plans') });
  const [adding, setAdding] = useState(false);
  const canWrite = canAccess(access, 'plan.plans', 'write');
  const target = canAccess(access, 'plan.project') ? '/plans/$plan/project' : '/plans/$plan/teams';
  return (
    <main className="mx-auto w-full max-w-[1080px] px-6 py-8">
      <div className="mb-5 flex items-center justify-between">
        <h1>Plans</h1>
        {canWrite && <Button variant="main" onClick={() => setAdding(true)}>Create plan</Button>}
      </div>
      {plans.isPending ? <Loading /> : plans.error ? <Failed error={plans.error} retry={plans.refetch} /> : !plans.data.length ? (
        <Empty title="No plans yet">{canWrite ? 'Create one to add work, assign teams and see what it costs.' : 'Plans appear here once a plan manager creates one.'}</Empty>
      ) : (
        <div className="overflow-x-auto rounded-[8px] border border-line bg-surface">
          <table className="table">
            <thead><tr><th>Plan</th><th>Status</th><th>Dates</th><th>Currency</th><th className="num">Lines</th></tr></thead>
            <tbody>
              {plans.data.map((p) => (
                <tr key={p.id} className="hover:bg-raised">
                  <td><Link to={target} params={{ plan: p.id }} className="font-medium text-slate underline-offset-3 hover:underline">{p.name}</Link></td>
                  <td><span className="inline-flex items-center gap-2"><StatusDot status={p.status} />{p.status}</span></td>
                  <td className="whitespace-nowrap">{date(p.startDate)} to {date(p.endDate)}</td>
                  <td>{p.currency}</td>
                  <td className="num">{p.lineCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && <NewPlan onClose={() => setAdding(false)} />}
    </main>
  );
}

function NewPlan({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const year = new Date().getFullYear();
  return (
    <Dialog title="Create plan" onClose={onClose}>
      <Form submit="Create plan" onCancel={onClose} action={async (v) => {
        const { id } = await api<{ id: string }>('POST', '/plans', v);
        await queryClient.invalidateQueries({ queryKey: ['plans'] });
        await navigate({ to: '/plans/$plan/teams', params: { plan: id } });
      }}>
        <Field label="Name" name="name" />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Start date" name="startDate" type="date" defaultValue={`${year}-01-01`} />
          <Field label="End date" name="endDate" type="date" defaultValue={`${year}-12-31`} />
        </div>
        <Field label="Currency" name="currency" defaultValue="AED" maxLength={3} hint="Three-letter code. All costs are shown in it." />
      </Form>
    </Dialog>
  );
}
