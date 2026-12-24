import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Breakdown as Parts, PlanSummary } from '@falcon/shared';
import { get, toQuery } from '../api.ts';
import { money, moneyExact, monthName } from '../format.ts';
import { Dialog, Failed, Loading } from './ui.tsx';
import { Working } from './Working.tsx';

/** An amount in a grid that opens what makes it up. */
export const Amount = ({ value, label, onClick, className = '', children }: { value: string; label: string; onClick: () => void; className?: string; children?: React.ReactNode }) =>
  <button type="button" title={moneyExact(value)} aria-label={`${label}: ${money(value)}, see what makes it up`} onClick={onClick} className={`min-h-6 min-w-6 rounded-[4px] text-right underline decoration-transparent underline-offset-3 hover:decoration-current ${className}`}>{children ?? money(value)}</button>;

/** What makes up one amount: the lines behind it, biggest first, and the calculation of each. */
export function Breakdown({ title, when, plan, path, question, names = {}, onClose }: { title: string; when: string; plan: PlanSummary; path: string; question: object; /** Cost groups, for where actuals were recorded. */ names?: Record<string, string>; onClose: () => void }) {
  const query = toQuery(question);
  const view = useQuery({ queryKey: ['breakdown', path, query, plan.revision], queryFn: () => get<Parts>(`${path}?${query}`) });
  const [chosen, setChosen] = useState<string>();
  const costs = view.data?.costs, open = chosen ?? (costs?.lines.length === 1 ? costs.lines[0]!.id : undefined);
  const actuals = costs?.actuals ?? [];
  return (
    <Dialog side title={title} description={when} onClose={onClose}>
      {view.isPending ? <Loading /> : view.error ? <Failed error={view.error} retry={view.refetch} /> : costs && <div className="grid gap-8">
        <section>
          <h2>{costs.actuals ? 'Forecast' : 'Cost'} {plan.currency} {moneyExact(costs.total)}</h2>
          {costs.lines.length > 0 && <p className="mt-0.5 mb-3 text-quiet">{costs.lines.length === 1 ? 'From one line.' : `From ${costs.lines.length} lines, biggest first. Select one to see how it is worked out.`}</p>}
          {!costs.lines.length && <p className="mt-1 text-quiet">No line costs anything here.</p>}
          <ul className="border-t border-line">{costs.lines.map((l) => { const on = open === l.id, share = Number(costs.total) > 0 ? Number(l.total) / Number(costs.total) : 0; return (
            <li key={l.id} className="border-b border-line">
              <button type="button" aria-expanded={on} onClick={() => setChosen(on ? '' : l.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-2.5 text-left hover:bg-raised">
                <span className="min-w-0"><span className="block truncate font-medium">{l.name}</span><span className="block truncate text-[13px] text-quiet">{l.workstream}</span></span>
                <span className="text-right"><span className="block font-medium">{money(l.total)}</span><span className="block text-[13px] text-quiet">{Math.round(share * 100)}%</span></span>
                <span aria-hidden className="col-span-2 mt-1.5 h-[3px] rounded-full bg-raised"><span className="block h-full rounded-full bg-bar" style={{ width: `${Math.min(1, Math.max(0, share)) * 100}%` }} /></span>
              </button>
              {on && <div className="pt-1 pb-5"><LineWorking path={path} query={toQuery({ ...question, detail: l.id })} plan={plan} /></div>}
            </li>); })}</ul>
        </section>
        {costs.actuals && <section>
          <h2 className="mb-1">Actuals {actuals.length > 0 && `${plan.currency} ${moneyExact(String(actuals.reduce((n, a) => n + Number(a.inPlan), 0)))}`}</h2>
          {actuals.length ? <table className="table text-[13px]"><thead><tr><th>Month</th><th>Recorded for</th><th className="num">Amount</th></tr></thead>
            <tbody>{actuals.map((a) => <tr key={`${a.place} ${a.month}`}><td className="whitespace-nowrap">{monthName(a.month)} {a.month.slice(0, 4)}</td><td>{names[a.place] ?? 'Cost group'}</td><td className="num font-medium">{money(a.inPlan)}{a.currency !== plan.currency && <span className="block font-normal text-quiet">{a.currency} {moneyExact(a.amount)}</span>}</td></tr>)}</tbody></table>
            : <p className="text-quiet">Nothing recorded here.</p>}
        </section>}
      </div>}
    </Dialog>
  );
}
function LineWorking({ path, query, plan }: { path: string; query: string; plan: PlanSummary }) {
  const view = useQuery({ queryKey: ['breakdown', path, query, plan.revision], queryFn: () => get<Parts>(`${path}?${query}`) });
  return view.isPending ? <Loading /> : view.error ? <Failed error={view.error} retry={view.refetch} /> : <Working value={view.data.costs.working!} currency={plan.currency} />;
}
