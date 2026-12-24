import { sql } from 'kysely';
import type { HistoryEntry, HistoryFilter, WorkspaceHistoryFilter } from '@falcon/shared';
import type { Db, Tx } from '../../db.ts';

export interface Actor { id: string | null; username: string }
export interface Change { record: string; recordId: string | null; action: string; planId?: string; label?: string; changes?: Record<string, unknown> }

/** Written in the same transaction as the change, so one never exists without the other. */
export async function audit(tx: Tx, actor: Actor, ...entries: Change[]): Promise<void> {
  if (!entries.length) return;
  await tx.insertInto('audit_entry').values(entries.map((e) => ({
    user_id: actor.id, username: actor.username, plan_id: e.planId ?? null, record: e.record, record_id: e.recordId,
    action: e.action, label: e.label ?? '', changes: JSON.stringify(e.changes ?? {}),
  }))).execute();
}

/** Records whose detail is money. It travels in `costs`, which the guard hides without permission. */
const MONEY_RECORDS = ['rate', 'exchange rate', 'other cost', 'budget', 'actual'];

/** The moment a calendar day starts in a time zone. */
function startOfDay(iso: string, timeZone: string, later = 0): Date {
  const wanted = Date.parse(`${iso}T00:00:00Z`) + later * 86_400_000;
  const shift = (at: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at).map((x) => [x.type, Number(x.value)])); return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second) - at; };
  // Twice, because the clocks may change between the guess and the answer.
  return new Date(wanted - shift(wanted - shift(wanted)));
}

const COLUMNS = ['id', 'at', 'username', 'record', 'label', 'action', 'changes', 'plan_id'] as const;
function chosen(db: Db | Tx, filter: HistoryFilter, timeZone: string) {
  let query = db.selectFrom('audit_entry');
  if (filter.user) query = query.where('username', 'in', filter.user);
  if (filter.record) query = query.where('record', 'in', filter.record);
  if (filter.action) query = query.where('action', 'in', filter.action);
  if (filter.from) query = query.where('at', '>=', startOfDay(filter.from, timeZone));
  if (filter.to) query = query.where('at', '<', startOfDay(filter.to, timeZone, 1));
  return query;
}
type Row = { id: number | string; at: Date; username: string; record: string; label: string; action: string; changes: unknown; plan_id: string | null };
const entry = ({ changes, at, id, plan_id: _, ...e }: Row): HistoryEntry =>
  ({ ...e, id: String(id), at: at.toISOString(), ...(MONEY_RECORDS.includes(e.record) ? { costs: changes as Record<string, unknown> } : { changes: changes as Record<string, unknown> }) });
/** Every value there is to filter by, whatever is chosen now. */
async function choices(db: Db | Tx, planId?: string) {
  const list = async (column: 'username' | 'record' | 'action') =>
    (await db.selectFrom('audit_entry').select(column).distinct().$if(!!planId, (q) => q.where('plan_id', '=', planId!)).orderBy(column).execute()).map((r) => r[column]!);
  return { users: await list('username'), records: await list('record'), actions: await list('action') };
}

export async function planHistory(db: Db | Tx, planId: string, filter: HistoryFilter, timeZone: string, limit = 300) {
  const rows = await chosen(db, filter, timeZone).select(COLUMNS).where('plan_id', '=', planId).orderBy('at', 'desc').orderBy('id', 'desc').limit(limit).execute();
  return { entries: (rows as Row[]).map(entry), ...(await choices(db, planId)) };
}
/** Changes in every plan and outside them. `total` counts what matches, because the page shows only the latest. */
export async function workspaceHistory(db: Db | Tx, filter: WorkspaceHistoryFilter, timeZone: string, limit = 300) {
  let query = chosen(db, filter, timeZone);
  if (filter.plan) query = query.where(sql`coalesce(plan_id, 'none')`, 'in', filter.plan);
  const [rows, { total }, names] = await Promise.all([
    query.select(COLUMNS).orderBy('at', 'desc').orderBy('id', 'desc').limit(limit).execute() as Promise<Row[]>,
    query.select(sql<number>`count(*)`.as('total')).executeTakeFirstOrThrow(),
    // A plan keeps its history after it is deleted. Its last entry about itself still has its name.
    db.selectFrom('audit_entry').select(['plan_id as id', 'label as name']).where('record', '=', 'plan').where('plan_id', 'is not', null).where('label', '!=', '').orderBy('at').orderBy('id').execute(),
  ]);
  const plans = new Map(names.map((p) => [p.id!, p.name]));
  return { entries: rows.map((r) => ({ ...entry(r), ...(r.plan_id && { plan: plans.get(r.plan_id) ?? 'Deleted plan' }) })), total, ...(await choices(db)), plans: [...plans].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)) };
}
