import type { Tx } from '../../db.ts';

export interface Actor { id: string | null; username: string }
export interface Change { record: string; recordId: string; action: string; planId?: string; changes?: Record<string, unknown> }

/** Written in the same transaction as the change, so one never exists without the other. */
export async function audit(tx: Tx, actor: Actor, ...entries: Change[]): Promise<void> {
  if (!entries.length) return;
  await tx.insertInto('audit_entry').values(entries.map((e) => ({
    user_id: actor.id, username: actor.username, plan_id: e.planId ?? null, record: e.record, record_id: e.recordId,
    action: e.action, changes: JSON.stringify(e.changes ?? {}),
  }))).execute();
}
