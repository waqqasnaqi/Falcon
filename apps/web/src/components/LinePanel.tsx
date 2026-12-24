import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ITEM_UNITS, type CatalogueView, type CostGroupView, type CostItemView, type Explanation, type LineField, type LineFilter, type LineView, type PlanSummary } from '@falcon/shared';
import { api, get, messageOf, toQuery } from '../api.ts';
import { date, money, moneyExact, monthName, number } from '../format.ts';
import { groupOptions } from './costGroups.ts';
import { EditCell } from './EditCell.tsx';
import { Button, Dialog, Field, Form, Loading, RowMenu, StatusDot, saveChanges, useNotify } from './ui.tsx';

interface Props { line: LineView; plan: PlanSummary; costGroups: CostGroupView[]; canWrite: boolean; filter: LineFilter; onClose: () => void; reload: () => Promise<void>; save: (l: LineView, f: LineField, to: string) => Promise<boolean> }

export function LinePanel({ line, plan, costGroups, canWrite, filter, onClose, reload, save }: Props) {
  const notify = useNotify();
  const [deleting, setDeleting] = useState(false);
  const catalogue = useQuery({ queryKey: ['catalogue', plan.id], queryFn: () => get<CatalogueView>(`/plans/${plan.id}/catalogue`), enabled: canWrite });
  const run = async (work: Promise<unknown>, done: string) => {
    try { await work; await reload(); notify({ message: done }); return true; } catch (e) { notify({ message: messageOf(e), bad: true }); return false; }
  };
  const base = `/plans/${plan.id}`;
  const groups = groupOptions(costGroups);
  return (
    <Dialog side title={line.name} description={`${date(line.startDate)} to ${date(line.endDate)}`} onClose={onClose}>
      <div className="grid gap-8">
        <section className="grid grid-cols-[110px_1fr] items-center gap-y-1">
          <span className="text-quiet">Workstream</span><EditCell label="Workstream" value={line.workstream} disabled={!canWrite} onSave={(to) => save(line, 'workstream', to)} />
          <span className="text-quiet">Description</span><EditCell label="Description" placeholder={canWrite ? 'Add a description' : 'None'} value={line.description} disabled={!canWrite} onSave={(to) => save(line, 'description', to)} />
          {groups.length > 0 && <><span className="text-quiet">Cost group</span><span className="-ml-2.5"><EditCell label="Cost group" options={[{ value: '', label: 'None' }, ...groups]} value={line.costGroupId ?? ''} disabled={!canWrite} onSave={(to) => save(line, 'costGroupId', to)} /></span></>}
        </section>

        <section>
          <h2 className="mb-2">Delivery teams</h2>
          {line.teams.length ? (
            <table className="table"><thead><tr><th>Team</th><th className="pl-5! whitespace-nowrap">Allocation %</th><th>Cost</th>{groups.length > 0 && <th className="pl-5!">Cost group</th>}{canWrite && <th><span className="sr-only">Actions</span></th>}</tr></thead>
              <tbody>{line.teams.map((t) => (
                <tr key={t.id}><td>{t.teamName}</td><td className="w-28 py-0.5! align-middle!"><EditCell label={`Allocation of ${t.teamName}`} value={number(t.allocation)} disabled={!canWrite} onSave={(to) => run(api('PATCH', `${base}/assignments/${t.id}`, { allocation: to }), 'Allocation changed')} /></td>
                  <td>{canWrite ? <label className="flex items-center gap-2 whitespace-nowrap"><input type="checkbox" className="size-4 accent-(--slate)" checked={!t.costExcluded} onChange={(e) => run(api('PATCH', `${base}/assignments/${t.id}`, { costExcluded: !e.target.checked }), e.target.checked ? 'Included in cost' : 'Excluded from cost')} />Include</label> : t.costExcluded ? 'Excluded' : 'Included'}</td>
                  {groups.length > 0 && <td className="w-40 py-0.5! align-middle!"><EditCell label={`Cost group of ${t.teamName}`} options={[{ value: '', label: 'Same as the line' }, ...groups]} value={t.costGroupId ?? ''} disabled={!canWrite} onSave={(to) => run(api('PATCH', `${base}/assignments/${t.id}`, { costGroupId: to }), 'Cost group changed')} /></td>}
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

        {line.costItems && (canWrite || line.costItems.length > 0) && <OtherCosts line={line} plan={plan} costGroups={costGroups} canWrite={canWrite} currencies={catalogue.data?.exchange.map((e) => e.currency) ?? [plan.currency]} run={run} reload={reload} />}

        {line.milestones.length > 0 && <section>
          <h2 className="mb-2">Milestones</h2>
          <ul className="grid gap-1.5">{line.milestones.map((m) => <li key={m.id} className="flex items-center gap-2"><StatusDot status={m.status} /><span className="flex-1">{m.name}</span><span className="text-quiet">{date(m.targetDate)}</span></li>)}</ul>
        </section>}

        {line.costs && !line.archived && <Calculation line={line} plan={plan} filter={filter} />}

        {canWrite && <section className="border-t border-line pt-4">
          {deleting ? (
            <div className="flex flex-wrap items-center gap-3"><span>Delete this line with its team assignments and other costs? Archiving keeps it out of the plan and its cost instead.</span>
              <Button variant="danger" onClick={async () => { if (await run(api('DELETE', `${base}/lines/${line.id}`), `${line.name} deleted`)) onClose(); }}>Delete line</Button>
              <Button onClick={() => setDeleting(false)}>Keep it</Button></div>
          ) : <div className="flex flex-wrap gap-2">
            <Button onClick={async () => { if (await run(api('POST', `${base}/lines/${line.id}/duplicate`), `${line.name} duplicated`)) onClose(); }}>Duplicate</Button>
            <Button onClick={async () => { if (await run(api('POST', `${base}/lines/${line.id}/archived`, { archived: !line.archived }), `${line.name} ${line.archived ? 'restored' : 'archived'}`)) onClose(); }}>{line.archived ? 'Restore' : 'Archive'}</Button>
            <Button variant="danger" className="ml-auto" onClick={() => setDeleting(true)}>Delete line</Button>
          </div>}
        </section>}
      </div>
    </Dialog>
  );
}

const CHARGED = { month: 'Every month', year: 'Every year', once: 'Once' };
/** Licences, equipment, travel: anything the line needs that is not a team. */
function OtherCosts({ line, plan, costGroups, canWrite, currencies, run, reload }: { line: LineView; plan: PlanSummary; costGroups: CostGroupView[]; canWrite: boolean; currencies: string[]; run: (w: Promise<unknown>, done: string) => Promise<boolean>; reload: () => Promise<void> }) {
  const [editing, setEditing] = useState<CostItemView | 'new'>();
  const notify = useNotify();
  const base = `/plans/${plan.id}`, items = line.costItems!, item = editing === 'new' ? undefined : editing;
  const unit = (i: CostItemView) => ({ month: ' a month', year: ' a year', once: ' once' })[i.unit];
  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-4"><h2>Other costs</h2>{canWrite && !editing && <Button onClick={() => setEditing('new')}>Add other cost</Button>}</div>
      {items.length > 0 && <table className="table"><thead><tr><th>Cost</th><th className="num">Total {plan.currency}</th>{canWrite && <th className="w-10"><span className="sr-only">Actions</span></th>}</tr></thead>
        <tbody>{items.map((i) => <tr key={i.id}><td>{i.name}<span className="block text-quiet">{Number(i.quantity) !== 1 && `${number(i.quantity)} × `}{i.currency} {moneyExact(i.amount)}{unit(i)}{Number(i.yearlyIncrease) > 0 && `, up ${number(i.yearlyIncrease)}% a year`}{i.costGroupId && `, in ${costGroups.find((g) => g.id === i.costGroupId)?.name}`}</span></td>
          <td className="num font-medium" title={moneyExact(i.total)}>{money(i.total)}</td>
          {canWrite && <td className="num py-1!"><RowMenu label={`Actions for ${i.name}`} items={[{ label: 'Edit', run: () => setEditing(i) }, { label: 'Remove', danger: true, run: () => void run(api('DELETE', `${base}/items/${i.id}`), `${i.name} removed`) }]} /></td>}</tr>)}</tbody></table>}
      {!items.length && !editing && <p className="text-quiet">Nothing besides the teams, such as licences or equipment.</p>}
      {editing && <div className="mt-3 rounded-[6px] bg-raised p-4"><Form key={item?.id ?? 'new'} submit={item ? 'Save cost' : 'Add cost'} onCancel={() => setEditing(undefined)} action={async (v) => {
        const clean = { ...v, amount: v.amount!.replace(/[,\s]/g, '') };
        if (item) await saveChanges(`${base}/items/${item.id}`, { ...item, quantity: number(item.quantity), yearlyIncrease: number(item.yearlyIncrease) }, clean); else await api('POST', `${base}/lines/${line.id}/items`, clean);
        await reload(); setEditing(undefined); notify({ message: item ? 'Cost saved' : `${v.name} added` });
      }}>
        <Field label="What it is" name="name" placeholder="Design licences" defaultValue={item?.name} autoFocus />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Field label="Amount" name="amount" inputMode="decimal" defaultValue={item?.amount} /><Field label="Currency" name="currency" defaultValue={item?.currency ?? plan.currency}>{currencies.map((c) => <option key={c}>{c}</option>)}</Field>
          <Field label="Quantity" name="quantity" inputMode="decimal" defaultValue={item ? number(item.quantity) : '1'} /><Field label="Charged" name="unit" defaultValue={item?.unit ?? 'month'}>{ITEM_UNITS.map((u) => <option key={u} value={u}>{CHARGED[u]}</option>)}</Field>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Yearly increase %" name="yearlyIncrease" inputMode="decimal" defaultValue={item ? number(item.yearlyIncrease) : '0'} />
          {costGroups.length > 0 && <Field label="Cost group" name="costGroupId" defaultValue={item?.costGroupId ?? ''}><option value="">Same as the line</option>{groupOptions(costGroups).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Field>}
        </div>
        <p className="text-[13px] text-quiet">It follows the line’s dates: monthly costs cover every month, with part months in proportion. Yearly costs fall on the start date and each anniversary.</p>
      </Form></div>}
    </section>
  );
}

function Calculation({ line, plan, filter }: { line: LineView; plan: PlanSummary; filter: LineFilter }) {
  const query = toQuery({ from: filter.from, to: filter.to, group: filter.group });
  // Keyed by revision, so the working is fetched again whenever the plan changes.
  const rows = useQuery({ queryKey: ['explain', line.id, plan.revision, query], queryFn: () => get<{ costs: Explanation }>(`/plans/${plan.id}/lines/${line.id}/costs?${query}`) });
  return (
    <section>
      <h2>How the cost is worked out</h2>
      {rows.isPending ? <Loading /> : rows.error ? <p className="text-bad">{messageOf(rows.error)}</p> : <>
        {(rows.data.costs.people.length > 0 || !rows.data.costs.other.length) && <><p className="mb-2 text-quiet">Working days × daily rate × people × allocation = {plan.currency} {moneyExact(rows.data.costs.peopleTotal)}</p>
        <div className="relative overflow-x-auto"><table className="table text-[13px]">
          <thead><tr><th>Month</th><th>Role</th><th className="num">Days</th><th className="num">Daily rate</th><th className="num">People</th><th className="num">Allocation</th><th className="num">Cost</th></tr></thead>
          <tbody>{rows.data.costs.people.map((r, i) => (
            <tr key={i}><td className="whitespace-nowrap">{monthName(r.month)} {r.month.slice(0, 4)}</td><td>{r.role}<span className="block text-quiet">{r.team}</span></td><td className="num">{r.workingDays}</td><td className="num">{moneyExact(r.dailyRate)}</td><td className="num">{number(r.quantity)}</td><td className="num">{number(r.allocation)}%</td><td className="num font-medium">{money(r.amount)}</td></tr>
          ))}</tbody>
        </table></div></>}
        {rows.data.costs.other.length > 0 && <><p className="mt-5 mb-2 text-quiet">Other costs = {plan.currency} {moneyExact(rows.data.costs.otherTotal)}</p>
        <table className="table text-[13px]"><thead><tr><th>Month</th><th>Cost</th><th className="num">Part of the month</th><th className="num">Cost</th></tr></thead>
          <tbody>{rows.data.costs.other.map((r, i) => <tr key={i}><td className="whitespace-nowrap">{monthName(r.month)} {r.month.slice(0, 4)}</td><td>{r.name}</td><td className="num">{r.days && r.days < r.daysInMonth ? `${r.days} of ${r.daysInMonth} days` : '–'}</td><td className="num font-medium">{money(r.amount)}</td></tr>)}</tbody></table>
        <p className="mt-3 text-right font-semibold">Total {plan.currency} {moneyExact(line.costs!.total)}</p></>}
      </>}
    </section>
  );
}
