import { fiscalYearBounds, monthBounds, toDay, toIso } from '@falcon/engine';
import { workspaceFields, type DatePreset, type DateRangeView } from '@falcon/shared';
import { applyChanges, columnsFor, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { audit, type Actor } from '../audit/index.ts';

export interface Workspace { timeZone: string; startMonth: number; /** The workspace's own date, which decides what is overdue. */ today: string }
export async function getWorkspace(db: Db | Tx): Promise<Workspace> {
  const { time_zone: timeZone, fiscal_start_month: startMonth } = await db.selectFrom('workspace_setting').select(['time_zone', 'fiscal_start_month']).executeTakeFirstOrThrow();
  return { timeZone, startMonth, today: new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) };
}

/** `yearMoved` runs when the financial year starts in another month, because yearly rates then divide by another year. */
export const saveWorkspace = (db: Db, actor: Actor, changes: Changes<string>, yearMoved: (tx: Tx) => Promise<void>) => db.transaction().execute(async (tx) => {
  const { timeZone, startMonth } = await getWorkspace(tx);
  const { next, changed, log } = applyChanges(workspaceFields, { timeZone, startMonth }, changes);
  if (!changed.length) return;
  await tx.updateTable('workspace_setting').set(columnsFor({ timeZone: 'time_zone', startMonth: 'fiscal_start_month' }, changed, next)).execute();
  await audit(tx, actor, { record: 'workspace settings', recordId: null, action: 'change', changes: log });
  if (changed.includes('startMonth')) await yearMoved(tx);
});

/** What each named date range means today. Without a PI or sprint covering today, those two are left out. */
export function dateRanges({ today, startMonth }: Workspace, pis: { status: string; startDate: string; endDate: string; sprints: { startDate: string; endDate: string }[] }[]): DateRangeView[] {
  const day = toDay(today);
  const months = (from: number, count: number) => {
    let first = monthBounds(day).first;
    for (let i = 0; i < Math.abs(from); i++) first = from > 0 ? monthBounds(first).last + 1 : monthBounds(first - 1).first;
    let last = first - 1;
    for (let i = 0; i < count; i++) last = monthBounds(last + 1).last;
    return { from: toIso(first), to: toIso(last) };
  };
  const intoQuarter = (Number(today.slice(5, 7)) - startMonth + 12) % 3;
  const year = fiscalYearBounds(day, startMonth);
  const covers = (x: { startDate: string; endDate: string }) => x.startDate <= today && x.endDate >= today;
  const pi = pis.find(covers), sprint = pi?.sprints.find(covers);
  const named = (key: DatePreset, x: { startDate: string; endDate: string } | undefined): DateRangeView[] => (x ? [{ key, from: x.startDate, to: x.endDate }] : []);
  return [
    { key: 'today', from: today, to: today }, { key: 'this-month', ...months(0, 1) }, { key: 'last-month', ...months(-1, 1) }, { key: 'next-month', ...months(1, 1) },
    { key: 'this-quarter', ...months(-intoQuarter, 3) }, { key: 'last-quarter', ...months(-intoQuarter - 3, 3) }, { key: 'next-quarter', ...months(3 - intoQuarter, 3) },
    { key: 'this-year', from: toIso(year.first), to: toIso(year.last) }, ...named('sprint', sprint), ...named('pi', pi),
  ];
}
