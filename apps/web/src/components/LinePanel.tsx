import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import type { CatalogueView, ExplanationRow, LineField, LineFilter, LineView, PlanSummary } from '@falcon/shared';
import { api, get, messageOf } from '../api.ts';
import { date, money, moneyExact, monthName, number } from '../format.ts';
import { EditCell } from './EditCell.tsx';
import { Button, Dialog, Field, Form, Loading, useNotify } from './ui.tsx';

interface Props { line: LineView; plan: PlanSummary; canWrite: boolean; filter: LineFilter; onClose: () => void; reload: () => Promise<void>; save: (l: LineView, f: LineField, to: string) => Promise<boolean> }

export function LinePanel({ line, plan, canWrite, filter, onClose, reload, save }: Props) {
  const notify = useNotify();
  const [deleting, setDeleting] = useState(false);
  const catalogue = useQuery({ queryKey: ['catalogue', plan.id], queryFn: () => get<CatalogueView>(`/plans/${plan.id}/catalogue`), enabled: canWrite });
  const run = async (work: Promise<unknown>, done: string) => {
    try { await work; await reload(); notify({ message: done }); return true; } catch (e) { notify({ message: messageOf(e), bad: true }); return false; }
  };
  const base = `/plans/${plan.id}`;
  return (
    <Dialog side title={line.name} description={`${date(line.startDate)} to ${date(line.endDate)}`} onClose={onClose}>
      <div className="grid gap-8">
        <section className="grid grid-cols-[110px_1fr] items-center gap-y-1">
          <span className="text-quiet">Workstream</span><EditCell label="Workstream" value={line.workstream} disabled={!canWrite} onSave={(to) => save(line, 'workstream', to)} />
          <span className="text-quiet">Description</span><EditCell label="Description" placeholder={canWrite ? 'Add a description' : 'None'} value={line.description} disabled={!canWrite} onSave={(to) => save(line, 'description', to)} />
        </section>

        <section>
          <h2 className="mb-2">Delivery teams</h2>
          {line.teams.length ? (
            <table className="table"><thead><tr><th>Team</th><th className="num">Allocation</th>{canWrite && <th><span className="sr-only">Actions</span></th>}</tr></thead>
              <tbody>{line.teams.map((t) => (
                <tr key={t.id}><td>{t.teamName}</td><td className="num">{number(t.allocation)}%</td>
                  {canWrite && <td className="num"><button type="button" className="text-bad underline underline-offset-3" aria-label={`Remove ${t.teamName}`} onClick={() => run(api('DELETE', `${base}/assignments/${t.id}`), `${t.teamName} removed`)}>Remove</button></td>}
                </tr>
              ))}</tbody></table>
          ) : <p className="text-quiet">No teams assigned yet.</p>}
          {canWrite && catalogue.data && (catalogue.data.teams.length ? (
            <div className="mt-4 rounded-[6px] bg-raised p-4">
              <Form key={line.teams.length} submit="Assign team" action={async (v) => { await api('POST', `${base}/lines/${line.id}/teams`, v); await reload(); notify({ message: 'Team assigned' }); }}>
                <div className="grid grid-cols-[1fr_130px] gap-4">
                  <Field label="Team" name="teamId">{catalogue.data.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Field>
                  <Field label="Allocation %" name="allocation" inputMode="decimal" defaultValue="100" />
                </div>
              </Form>
            </div>
          ) : <p className="mt-2">This plan has no delivery teams. <Link to="/plans/$plan/teams" params={{ plan: plan.id }} className="text-slate underline">Create one first</Link></p>)}
        </section>

        {line.costs && <Calculation line={line} plan={plan} filter={filter} />}

        {canWrite && <section className="border-t border-line pt-4">
          {deleting ? (
            <div className="flex flex-wrap items-center gap-3"><span>Delete this line and its team assignments?</span>
              <Button variant="danger" onClick={async () => { if (await run(api('DELETE', `${base}/lines/${line.id}`), `${line.name} deleted`)) onClose(); }}>Delete line</Button>
              <Button onClick={() => setDeleting(false)}>Keep it</Button></div>
          ) : <Button variant="danger" className="-ml-3.5" onClick={() => setDeleting(true)}>Delete line</Button>}
        </section>}
      </div>
    </Dialog>
  );
}

function Calculation({ line, plan, filter }: { line: LineView; plan: PlanSummary; filter: LineFilter }) {
  const query = new URLSearchParams(Object.entries({ from: filter.from, to: filter.to }).filter(([, v]) => v) as [string, string][]).toString();
  // Keyed by revision, so the working is fetched again whenever the plan changes.
  const rows = useQuery({ queryKey: ['explain', line.id, plan.revision, query], queryFn: () => get<{ costs: ExplanationRow[] }>(`/plans/${plan.id}/lines/${line.id}/costs?${query}`) });
  return (
    <section>
      <h2>How the cost is worked out</h2>
      <p className="mb-2 text-quiet">Working days × daily rate × people × allocation = {plan.currency} {moneyExact(line.costs!.total)}</p>
      {rows.isPending ? <Loading /> : rows.error ? <p className="text-bad">{messageOf(rows.error)}</p> : (
        <div className="overflow-x-auto"><table className="table text-[13px]">
          <thead><tr><th>Month</th><th>Role</th><th className="num">Days</th><th className="num">Daily rate</th><th className="num">People</th><th className="num">Allocation</th><th className="num">Cost</th></tr></thead>
          <tbody>{rows.data.costs.map((r, i) => (
            <tr key={i}><td className="whitespace-nowrap">{monthName(r.month)} {r.month.slice(0, 4)}</td><td>{r.role}<span className="block text-quiet">{r.team}</span></td><td className="num">{r.workingDays}</td><td className="num">{moneyExact(r.dailyRate)}</td><td className="num">{number(r.quantity)}</td><td className="num">{number(r.allocation)}%</td><td className="num font-medium">{money(r.amount)}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  );
}
