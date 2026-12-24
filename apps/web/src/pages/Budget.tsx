import { useCallback, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useParams, useSearch } from '@tanstack/react-router';
import { canAccess, parseMoney, type BudgetCell, type BudgetRow, type BudgetView, type CostGroupView, type MoneyValue } from '@falcon/shared';
import { api, get, messageOf, refresh, toQuery } from '../api.ts';
import { ActualCell } from '../components/ActualCell.tsx';
import { groupAndInside, groupOptions } from '../components/costGroups.ts';
import { FilterBar } from '../components/FilterBar.tsx';
import { NameCell, PeriodGrid, VIEW_BY } from '../components/PeriodGrid.tsx';
import { Button, Confirm, Dialog, ExportButton, Failed, Field, Form, Loading, RowMenu, Segments, saveChanges, useNotify } from '../components/ui.tsx';
import { dateTime, money, moneyExact, monthName, plural } from '../format.ts';
import { useAccess } from '../session.ts';

type Open = { kind: 'budget' } | { kind: 'group'; group?: CostGroupView; inside?: string } | { kind: 'delete'; group: CostGroupView };
type Second = 'forecast' | 'difference';
interface Change { place: string; month: string; from: MoneyValue | null; to: MoneyValue | null }

export function Budget() {
  const { plan: planId } = useParams({ from: '/plans/$plan/budget' });
  const filter = useSearch({ from: '/plans/$plan/budget' });
  const query = toQuery(filter);
  const access = useAccess();
  const notify = useNotify();
  const view = useQuery({ queryKey: ['budget', planId, query], queryFn: () => get<BudgetView>(`/plans/${planId}/budget?${query}`), placeholderData: keepPreviousData });
  const [open, setOpen] = useState<Open>();
  const [second, setSecond] = useState<Second>('forecast');
  const base = `/plans/${planId}`;

  const record = useCallback(async (changes: Change[], undoing = false): Promise<boolean> => {
    try {
      const { changed } = await api<{ changed: number }>('PUT', `${base}/actuals`, { changes });
      await refresh();
      if (changes.length > 1) notify({ message: `${plural(changed, 'actual')} ${undoing ? 'put back' : 'saved'}`, ...(!undoing && changed > 0 && { action: { label: 'Undo', run: () => void record(changes.map((c) => ({ ...c, from: c.to, to: c.from })), true) } }) });
      return true;
    } catch (e) {
      notify({ message: messageOf(e), bad: true });
      await refresh();
      return false;
    }
  }, [base, notify]);

  if (view.isPending) return <main className="px-6"><Loading /></main>;
  if (view.error) return <main className="px-6"><Failed error={view.error} retry={view.refetch} /></main>;
  const v = view.data, { plan, whole, rows, periods, costGroups } = v;
  const canWrite = canAccess(access, 'plan.budget', 'write');
  const recording = canWrite && v.by === 'month';
  const months = v.months.map((m) => ({ value: m, label: `${monthName(m)} ${m.slice(0, 4)}` }));
  const done = async (message: string) => { await refresh(); setOpen(undefined); notify({ message }); };

  /** A block lands on the cell it was pasted into and runs right and down. Empty cells in it leave what is there. */
  const paste = (block: string[][], row: number, column: number) => {
    const wide = Math.max(...block.map((r) => r.length));
    const bad = (message: string) => notify({ message: `Nothing was pasted. ${message}`, bad: true });
    if (row + block.length > rows.length) return bad(`The block has ${plural(block.length, 'row')} and there ${rows.length - row === 1 ? 'is' : 'are'} only ${rows.length - row} from here down.`);
    if (column + wide > periods.length) return bad(`The block has ${plural(wide, 'column')} and there ${periods.length - column === 1 ? 'is' : 'are'} only ${plural(periods.length - column, 'month')} from here on.`);
    const changes: Change[] = [];
    for (const [r, line] of block.entries()) for (const [c, text] of line.entries()) {
      const to = parseMoney(text, plan.currency);
      if (to === undefined) return bad(`“${text.trim().slice(0, 40)}” is not an amount. Copy only the figures, without headings.`);
      if (to) changes.push({ place: rows[row + r]!.place, month: periods[column + c]!.key, from: rows[row + r]!.cells[column + c]!.entry ?? null, to });
    }
    if (changes.length) void record(changes); else bad('The block is empty.');
  };
  /** Moves to the next cell in this month that can be typed in. */
  const move = (row: number, column: number, step: number) => {
    for (let r = row + step; r >= 0 && r < rows.length; r += step) { const next = document.querySelector<HTMLInputElement>(`[data-cell="${r}:${column}"]`); if (next) return next.focus(); }
  };

  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-4 px-6 pt-5">
        <div className="w-full max-w-[760px] min-w-0">
          <h1>Budget</h1>
          <Outlook v={v} />
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportButton path={`${base}/budget?${query}`} />
          {canWrite && <Button onClick={() => setOpen({ kind: 'group' })}>Add cost group</Button>}
          {canWrite && <Button variant={whole.budget ? 'plain' : 'main'} onClick={() => setOpen({ kind: 'budget' })}>{whole.budget ? 'Change budget' : 'Set budget'}</Button>}
        </div>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-6 pt-5 pb-4">
        <FilterBar filter={filter} fields={[
          VIEW_BY, { key: 'from', label: 'From', all: 'Plan start', options: months }, { key: 'to', label: 'To', all: 'Plan end', options: months },
          ...(costGroups.length ? [{ key: 'group', label: 'Cost group', options: groupOptions(costGroups) }] : []),
          { key: 'show', label: 'Show', options: [{ value: 'missing', label: 'Missing actuals' }, { value: 'recorded', label: 'With actuals' }, { value: 'over', label: 'Over forecast' }, { value: 'under', label: 'Under forecast' }] },
        ]} />
        <Segments label="Shown under each actual" value={second} onChange={setSecond} options={[['forecast', 'Forecast'], ['difference', 'Difference']]} />
      </div>
      {!rows.length || !periods.length ? <div className="border-t border-line bg-surface px-6 py-14 text-quiet">{periods.length ? 'No cost groups match these filters.' : 'The last month is before the first. Change the filters to see figures.'}</div> : (
        <PeriodGrid label="Budget by cost group and period" first="Cost group" columns={['Forecast', 'Actual', 'Expected', 'Over or under']} periods={periods} stale={view.isPlaceholderData}>
          {(rows[0]!.kind === 'plan' || filter.group) && <Bars row={rows[0]!} />}
          {rows.map((row, r) => {
            const total = row.total, strong = row.kind === 'plan' ? 'font-semibold' : '';
            const gap = total.estimate === null ? null : Number(total.estimate) - Number(total.forecast);
            const cell = `border-b border-line px-2 text-right ${strong}`;
            const group = row.kind === 'group' ? costGroups.find((g) => g.id === row.groupId) : undefined;
            return (
              <tr key={row.place} className="h-[54px]">
                <NameCell className="pl-6!"><span className={`flex items-center justify-between gap-2 ${strong}`} style={{ paddingLeft: row.depth * 14 }}>
                  <Name row={row} planId={planId} linked={canAccess(access, 'plan.project')} />
                  {group && canWrite && <RowMenu label={`Actions for ${group.name}`} items={[
                    { label: 'Add group inside', run: () => setOpen({ kind: 'group', inside: group.id }) }, { label: 'Rename or move', run: () => setOpen({ kind: 'group', group }) }, { label: 'Delete', danger: true, run: () => setOpen({ kind: 'delete', group }) },
                  ]} />}
                </span></NameCell>
                <td className={cell} title={moneyExact(total.forecast)}>{money(total.forecast)}</td>
                <td className={cell} title={total.actual ? moneyExact(total.actual) : undefined}>{total.actual === null ? <Quiet cell={total} rows={rows} r={r} /> : money(total.actual)}</td>
                <td className={cell} title={total.estimate ? moneyExact(total.estimate) : undefined}>{total.estimate === null ? <Quiet cell={total} rows={rows} r={r} /> : money(total.estimate)}</td>
                <td className={cell}>{gap === null || total.actual === null ? <span className="text-quiet">–</span> : <Difference value={gap} />}</td>
                {row.cells.map((c, i) => {
                  const month = periods[i]!.key, name = `${row.name}, ${monthName(month)} ${month.slice(0, 4)}`;
                  const free = recording && c.state !== 'above' && (!!c.entry || c.actual === null);
                  return (
                    <td key={month} className="border-b border-l border-line px-1 text-right align-middle">
                      {free ? <ActualCell at={`${r}:${i}`} label={`Actual for ${name}${c.missing ? ', missing' : ''}`} {...(c.entry && { entry: c.entry })} shown={c.actual} currency={plan.currency} missing={c.missing}
                        onSave={(from, to) => record([{ place: row.place, month, from, to }])} onPaste={(b) => paste(b, r, i)} onMove={(step) => move(r, i, step)}
                        onBad={(text) => notify({ message: `“${text.slice(0, 40)}” is not an amount. Try 1,200.50, -300 or USD 1,200.`, bad: true })} />
                        : <span className={`block px-1.5 leading-[26px] ${strong}`} title={c.actual === null ? undefined : moneyExact(c.actual)}>{c.actual === null ? <Quiet cell={c} rows={rows} r={r} month={i} /> : money(c.actual)}</span>}
                      <span className="block px-1.5 text-[12px] leading-4 text-quiet">{second === 'forecast' ? <span title={moneyExact(c.forecast)}><span className="sr-only">Forecast </span>{money(c.forecast)}</span> : c.variance === null ? <span>{c.actual === null ? '\u00a0' : 'Partly in'}</span> : <Difference value={Number(c.variance)} />}</span>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </PeriodGrid>
      )}
      <p className="border-t border-line bg-surface px-6 py-2 text-[13px] text-quiet">
        {recording ? 'Type an actual in any month, or paste a block of figures from a spreadsheet. '  : canWrite ? 'View by month to record actuals. ' : ''}
        {rows.some((r) => r.cells.some((c) => c.missing)) && 'A dashed box is a past month with no actual. '}
        Compared with the live forecast on {dateTime(v.calculatedAt)}, so past differences change when rates, dates or teams change.
      </p>

      {open?.kind === 'budget' && <Dialog title={whole.budget ? 'Change budget' : 'Set budget'} description="One total for the whole plan." onClose={() => setOpen(undefined)}>
        <Form submit="Save budget" onCancel={() => setOpen(undefined)} action={async ({ amount, currency }) => {
          const from = whole.budget && { amount: whole.budget.amount, currency: whole.budget.currency };
          await api('PUT', `${base}/budget`, { from, to: amount!.trim() ? { amount: amount!.replace(/[,\s]/g, ''), currency } : null });
          await done(amount!.trim() ? 'Budget saved' : 'Budget removed');
        }}>
          <div className="grid grid-cols-[1fr_120px] gap-4">
            <Field label="Budget" name="amount" inputMode="decimal" defaultValue={whole.budget?.amount} autoFocus {...(whole.budget && { hint: 'Leave empty to remove it' })} />
            <Field label="Currency" name="currency" defaultValue={whole.budget?.currency ?? plan.currency}>{v.currencies.map((c) => <option key={c}>{c}</option>)}</Field>
          </div>
        </Form></Dialog>}
      {open?.kind === 'group' && <Dialog title={open.group ? 'Rename or move cost group' : 'Add cost group'} {...(!open.group && { description: 'Then choose it on lines in the project plan.' })} onClose={() => setOpen(undefined)}>
        <Form submit={open.group ? 'Save cost group' : 'Add cost group'} onCancel={() => setOpen(undefined)} action={async ({ name, parentId }) => {
          if (open.group) await saveChanges(`${base}/groups/${open.group.id}`, { name: open.group.name, parentId: open.group.parentId }, { name, parentId });
          else await api('POST', `${base}/groups`, { name, parentId });
          await done(open.group ? 'Cost group saved' : `${name} added`);
        }}>
          <Field label="Name" name="name" defaultValue={open.group?.name} autoFocus />
          <Field label="Inside" name="parentId" defaultValue={open.group?.parentId ?? open.inside ?? ''}><option value="">No other group</option>
            {groupOptions(costGroups, open.group && groupAndInside(costGroups, open.group.id)).map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}</Field>
        </Form></Dialog>}
      {open?.kind === 'delete' && <Confirm title={`Delete ${open.group.name}?`} action="Delete cost group" danger onClose={() => setOpen(undefined)} run={async () => { await api('DELETE', `${base}/groups/${open.group.id}`); await done(`${open.group.name} deleted`); }}>
        Costs that use it stay in the plan, without a cost group.</Confirm>}
    </main>
  );
}

function Name({ row, planId, linked }: { row: BudgetRow; planId: string; linked: boolean }) {
  // Costs directly inside a group have no filter of their own.
  if (!linked || (row.kind === 'rest' && row.groupId)) return <span className={`truncate ${row.kind === 'rest' ? 'text-quiet' : ''}`}>{row.name}</span>;
  const search = row.kind === 'plan' ? {} : { group: row.groupId ?? 'none' };
  return <Link to="/plans/$plan/project" params={{ plan: planId }} search={search} title={`See the lines in ${row.name}`} className={`truncate underline decoration-line underline-offset-3 hover:decoration-current ${row.kind === 'rest' ? 'text-quiet' : row.kind === 'plan' ? '' : 'text-slate'}`}>{row.name}</Link>;
}

/** Nothing recorded, or recorded higher up, in which case it says where. */
function Quiet({ cell, rows, r, month }: { cell: BudgetCell; rows: BudgetRow[]; r: number; month?: number }) {
  if (cell.state !== 'above') return <span className="font-normal text-quiet">–<span className="sr-only"> nothing recorded</span></span>;
  let depth = rows[r]!.depth, holder: string | undefined;
  for (let i = r - 1; i >= 0 && !holder; i--) if (rows[i]!.depth < depth) { depth = rows[i]!.depth; if (month === undefined || rows[i]!.cells[month]!.entry) holder = rows[i]!.name; }
  const where = `Not available at this level. The actual was recorded for ${holder && month !== undefined ? holder : 'a larger group'}.`;
  return <span className="font-normal text-quiet" title={where}><span aria-hidden>n/a</span><span className="sr-only">{where}</span></span>;
}

/** Above forecast is over, and red. The sign carries the meaning too. */
const Difference = ({ value }: { value: number }) => {
  const rounded = Math.round(value);
  return <span title={moneyExact(String(value))} className={rounded > 0 ? 'text-bad' : rounded < 0 ? 'text-good' : ''}>{rounded > 0 ? '+' : rounded < 0 ? '−' : ''}{money(String(Math.abs(rounded)))}</span>;
};

/** Where the plan is heading: spent so far, what is still to come, and the budget they have to fit in. */
function Outlook({ v }: { v: BudgetView }) {
  const { currency } = v.plan, { budget, actual, open, estimate, left } = v.whole;
  const [spent, coming, end] = [Math.max(0, Number(actual ?? 0)), Number(open), Number(budget?.inPlan ?? 0)];
  const scale = Math.max(spent + coming, end) || 1;
  const share = (n: number) => `${(n / scale) * 100}%`;
  const over = left !== null && Number(left) < 0;
  return <>
    <p className="mt-0.5 text-quiet">Expected to cost <strong className="font-semibold text-ink">{currency} {money(estimate)}</strong>{left === null ? '. No budget is set.' : Math.round(Number(left)) === 0 ? ', exactly the budget.' : <>, which is <strong className={`font-semibold ${over ? 'text-bad' : 'text-good'}`}>{money(String(Math.abs(Number(left))))} {over ? 'over' : 'under'}</strong> the budget.</>}</p>
    <div aria-hidden className="relative mt-4 h-5">
      <span className="absolute inset-y-0 left-0 rounded-l-[4px] bg-have" style={{ width: share(spent) }} />
      <span className={`absolute inset-y-0 rounded-r-[4px] border-[1.5px] border-quiet ${spent ? 'ml-0.5' : 'rounded-l-[4px]'}`} style={{ left: share(spent), width: `max(0px, calc(${share(coming)} - 2px))` }} />
      {budget && <span className="absolute -inset-y-1.5 w-[3px] -translate-x-full rounded-full bg-ink" style={{ left: share(end) }} />}
    </div>
    <dl className="mt-2.5 flex flex-wrap gap-x-7 gap-y-1">
      {([['bg-have', 'Actuals', actual ?? '0'], ['border-[1.5px] border-quiet', 'Forecast still to come', open], ...(budget ? [['w-[3px]! rounded-full bg-ink', budget.currency === currency ? 'Budget' : `Budget, ${budget.currency} ${money(budget.amount)}`, budget.inPlan]] : [])] as const).map(([mark, label, value]) => (
        <div key={label} className="flex items-center gap-2"><span aria-hidden className={`size-3 rounded-[3px] ${mark}`} /><dt className="text-quiet">{label}</dt><dd className="font-medium" title={moneyExact(value!)}>{money(value!)}</dd></div>))}
    </dl>
  </>;
}

/** Forecast and actual side by side above each period. The same figures are in the first row. */
function Bars({ row }: { row: BudgetRow }) {
  const peak = Math.max(1, ...row.cells.flatMap((c) => [Number(c.forecast), Number(c.actual ?? 0)]));
  const height = (value: string | null) => `${Math.max(0, Number(value ?? 0) / peak) * 60}px`;
  return (
    <tr aria-hidden><td className="sticky left-0 z-10 border-b border-line bg-surface pl-6 text-[13px] text-quiet"><span className="flex items-center gap-2"><span className="size-3 rounded-[3px] border-[1.5px] border-quiet" />Forecast</span><span className="mt-1 flex items-center gap-2"><span className="size-3 rounded-[3px] bg-have" />Actual</span></td>
      <td colSpan={4} className="border-b border-line" />
      {row.cells.map((c, i) => <td key={i} className="h-[76px] border-b border-l border-line px-2 align-bottom" title={`Forecast ${moneyExact(c.forecast)}${c.actual === null ? '' : `, actual ${moneyExact(c.actual)}`}`}>
        <span className="flex items-end justify-center gap-0.5">{Number(c.forecast) > 0 && <span className="w-4 rounded-t-[3px] border-[1.5px] border-b-0 border-quiet" style={{ height: height(c.forecast) }} />}{c.actual !== null && <span className="w-4 rounded-t-[3px] bg-have" style={{ height: height(c.actual) }} />}</span></td>)}
    </tr>
  );
}
