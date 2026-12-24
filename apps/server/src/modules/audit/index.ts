import { sql } from 'kysely';
import type { HistoryEntry, HistoryFilter } from '@falcon/shared';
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
const MONEY_RECORDS = ['rate', 'exchange rate'];

export async function planHistory(db: Db | Tx, planId: string, filter: HistoryFilter, timeZone: string): Promise<{ entries: HistoryEntry[]; users: string[]; records: string[] }> {
  const localDay = sql<string>`(at at time zone ${timeZone})::date`;
  let query = db.selectFrom('audit_entry').select(['id', 'at', 'username', 'record', 'label', 'action', 'changes']).where('plan_id', '=', planId);
  if (filter.user) query = query.where('username', '=', filter.user);
  if (filter.record) query = query.where('record', '=', filter.record);
  if (filter.from) query = query.where(localDay, '>=', filter.from);
  if (filter.to) query = query.where(localDay, '<=', filter.to);
  const [rows, users, records] = await Promise.all([
    query.orderBy('id', 'desc').limit(300).execute(),
    db.selectFrom('audit_entry').select('username').distinct().where('plan_id', '=', planId).orderBy('username').execute(),
    db.selectFrom('audit_entry').select('record').distinct().where('plan_id', '=', planId).orderBy('record').execute(),
  ]);
  return {
    entries: rows.map(({ changes, at, ...e }) => ({ ...e, at: at.toISOString(), ...(MONEY_RECORDS.includes(e.record) ? { costs: changes } : { changes }) })),
    users: users.map((u) => u.username), records: records.map((r) => r.record),
  };
}
