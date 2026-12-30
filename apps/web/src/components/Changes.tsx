import type { HistoryEntry } from '@falcon/shared';
import { TableBox } from './ui.tsx';
import { date, dateTime, moneyExact } from '../format.ts';

const DONE: Record<string, string> = { create: 'added', change: 'changed', delete: 'deleted', archive: 'archived', restore: 'restored', duplicate: 'created as a copy', commit: 'committed', uncommit: 'uncommitted', save: 'saved', 'reset password': 'given a new password', 'change own password': 'changed their password', 'set up workspace': 'set up Falcon', 'erase personal details': 'had personal details erased', 'mark as fixed': 'marked as fixed' };
const FIELD: Record<string, string> = { startDate: 'Start', endDate: 'End', targetDate: 'Date', costExcluded: 'Excluded from cost', costGroup: 'Cost group', yearlyIncrease: 'Yearly increase %', unit: 'Charged by', hoursPerDay: 'Hours in a working day', inCapacity: 'In Capacity', holidaysRemoved: 'Own holidays removed', superAdmin: 'SuperAdmin', timeZone: 'Time zone', startMonth: 'Financial year starts in month', pi: 'PI' };
/** Splits names from the database, such as leaveType, into words. */
export const sentence = (key: string) => { const words = key.replaceAll('_', ' ').replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`); return FIELD[key] ?? words[0]!.toUpperCase() + words.slice(1); };
export const actionName = (action: string) => sentence(DONE[action] ?? action);
const show = (v: unknown) => (v === null || v === '' || v === undefined ? 'nothing' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : /^\d{4}-\d\d-\d\d$/.test(String(v)) ? date(String(v)) : typeof v === 'object' ? JSON.stringify(v) : String(v));
/** Amounts are saved without separators, some with their currency in front. */
const value = (key: string, v: unknown) => (key === 'amount' && /^([A-Z]{3} )?-?\d+(\.\d+)?$/.test(String(v)) ? String(v).replace(/-?\d.*$/, moneyExact) : show(v));
const isId = (v: unknown) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(String(v));

function Detail({ entry }: { entry: HistoryEntry }) {
  const changes = entry.costs ?? entry.changes ?? {}, created = entry.action === 'create';
  if (entry.record === 'rate' && entry.costs?.amount && typeof entry.costs.amount !== 'object') return <>{String(entry.costs.currency)} {moneyExact(String(entry.costs.amount))} per {String(entry.costs.unit)} from {show(entry.costs.startDate)}</>;
  return <>{Object.entries(changes).filter(([k]) => k !== 'item' && !(created && k === 'name')).map(([k, c]) => {
    if (c && typeof c === 'object' && 'to' in c) return created ? <div key={k}>{sentence(k)}: {value(k, c.to)}</div> : <div key={k}>{sentence(k)}: {value(k, (c as { from?: unknown }).from)} to <strong className="font-medium">{value(k, c.to)}</strong></div>;
    // What something was created with. Ids and lists mean nothing to a reader.
    return c === null || c === '' || c === false || typeof c === 'object' || isId(c) ? null : <div key={k}>{sentence(k)}: {value(k, c)}</div>;
  })}</>;
}

export function Changes({ entries, plans }: { entries: HistoryEntry[]; /** Adds the plan each change belongs to. */ plans?: boolean }) {
  if (!entries.length) return <p className="text-quiet">No changes match these filters.</p>;
  return <TableBox label="Changes">
    <thead><tr><th>When</th><th>Who</th>{plans && <th>Plan</th>}<th>What</th><th>Detail</th></tr></thead>
    <tbody>{entries.map((e) => <tr key={e.id}><td className="whitespace-nowrap">{dateTime(e.at)}</td><td>{e.username}</td>{plans && <td>{e.plan}</td>}<td>{sentence(e.record)} <strong className="font-medium">{e.costs?.item ? `${String(e.costs.item)} on ${e.label}` : e.label}</strong> {DONE[e.action] ?? e.action}</td><td><Detail entry={e} /></td></tr>)}</tbody></TableBox>;
}
