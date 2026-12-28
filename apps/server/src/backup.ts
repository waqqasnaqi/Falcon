import { DatabaseSync } from 'node:sqlite';
import { sql } from 'kysely';
import type { RestoreReport } from '@falcon/shared';
import type { Copies } from './copies.ts';
import type { Db, Tx } from './db.ts';
import { AppError, invalid } from './errors.ts';
import { UnreadableFile, readExcel, writeExcel, type Sheet } from './excel.ts';
import { audit, type Actor } from './modules/audit/index.ts';
import { checkLeave, checkPis } from './modules/capacity/index.ts';
import { checkOrganisation, getPeople, getPersonNames } from './modules/people/index.ts';
import { checkDependencies, getPlanNames, runChecks } from './modules/plan/index.ts';
import { eraseAgain } from './removal.ts';

const FORMAT = 'Falcon backup 1';
/** What a backup holds, in an order that respects links between tables. Each sheet is one table. */
export const BACKED_UP = {
  workspace_setting: 'Settings', worker_type: 'Worker types', capability: 'Capabilities', country: 'Countries', person: 'People', organisation_unit: 'Organisation', team_allocation: 'Team allocations', holiday: 'Capacity holidays', leave_type: 'Leave types', leave: 'Leave', pi: 'PIs', sprint: 'Sprints', sprint_override: 'Capacity changes', pi_record: 'Closed PI figures',
  plan: 'Plans', plan_holiday: 'Holidays', role: 'Roles', rate: 'Rates', fx_rate: 'Exchange rates', cost_group: 'Cost groups', budget: 'Budgets',
  delivery_team: 'Teams', delivery_team_role: 'Team roles', project_line: 'Lines', line_team: 'Line teams', line_dependency: 'Dependencies', cost_item: 'Other costs', actual: 'Actuals', milestone: 'Milestones', resource_assignment: 'Assignments', kudos: 'Kudos', plan_version: 'Versions', audit_entry: 'History',
} as const;
/** Left out on purpose: a spreadsheet must never be able to carry passwords or grant access. Safety copies on the server hold these. */
export const NOT_BACKED_UP = ['user_account', 'session', 'sign_in_throttle', 'access_role', 'role_capability_level', 'role_page_level', 'role_permission', 'role_area_level', 'user_area_level', 'access_group', 'group_role', 'group_member', 'schema_migration', 'erasing', 'problem'];
type Name = keyof typeof BACKED_UP;
const TABLES = Object.keys(BACKED_UP) as Name[];
/** Shown beside an id so people can follow the sheet. Ignored when restoring. */
const NAMES: Record<string, { header: string; table: Name }> = {
  from_id: { header: 'From', table: 'person' }, to_id: { header: 'Thanked', table: 'person' }, plan_id: { header: 'Plan name', table: 'plan' }, person_id: { header: 'Person name', table: 'person' }, owner_id: { header: 'Owner name', table: 'person' }, team_id: { header: 'Team name', table: 'delivery_team' },
  role_id: { header: 'Role name', table: 'role' }, line_id: { header: 'Line name', table: 'project_line' }, after_id: { header: 'After line name', table: 'project_line' }, type_id: { header: 'Type name', table: 'worker_type' }, organisation_team_id: { header: 'Organisation team', table: 'organisation_unit' }, parent_id: { header: 'Belongs to', table: 'organisation_unit' }, pi_id: { header: 'PI name', table: 'pi' }, sprint_id: { header: 'Sprint name', table: 'sprint' }, country_id: { header: 'Country name', table: 'country' }, capability_id: { header: 'Capability name', table: 'capability' }, cost_group_id: { header: 'Cost group name', table: 'cost_group' },
};
/** Two tables use these names for something else. */
const NAMES_IN: Partial<Record<Name, Record<string, { header: string; table: Name }>>> = { leave: { type_id: { header: 'Leave type name', table: 'leave_type' } }, cost_group: { parent_id: { header: 'Inside', table: 'cost_group' } }, team_allocation: { team_id: { header: 'Team name', table: 'organisation_unit' } } };
const namesFor = (t: Name) => ({ ...NAMES, ...NAMES_IN[t] });
const LONG = 'Long text', LONG_NOTE = 'Too long for one cell. See the Long text sheet.', LIMIT = 30_000;

type Row = Record<string, string | null>;
type Rows = Record<string, Row[]>;
interface ColumnInfo { name: string; type: string; required: boolean; preset: boolean }
const header = (column: string) => { const words = column.replaceAll('_', ' '); return words[0]!.toUpperCase() + words.slice(1); };
const columnsOf = async (tx: Tx, table: string): Promise<ColumnInfo[]> =>
  (await sql<{ name: string; type: string; notnull: number; dflt_value: string | null }>`select name, type, "notnull", dflt_value from pragma_table_info(${table})`.execute(tx)).rows
    .map((c) => ({ name: c.name, type: c.type.toLowerCase(), required: c.notnull === 1, preset: c.dflt_value !== null }));
/** Stored values as text, so nothing is rounded or reinterpreted on the way. */
const rawRows = async (tx: Tx, table: string, columns: ColumnInfo[]): Promise<Row[]> =>
  (await sql<Row>`select ${sql.join(columns.map((c) => sql`cast(${sql.ref(c.name)} as text) as ${sql.ref(c.name)}`))} from ${sql.table(table)} order by rowid`.execute(tx)).rows;

export async function backupFile(db: Db, actor: Actor): Promise<Uint8Array> {
  const { rows, columns, logins } = await db.transaction().execute(async (tx) => {
    await audit(tx, actor, { record: 'backup', recordId: null, action: 'download' });
    const rows: Rows = {}, columns: Record<string, ColumnInfo[]> = {};
    for (const t of TABLES) { columns[t] = await columnsOf(tx, t); rows[t] = await rawRows(tx, t, columns[t]); }
    const logins = await sql<Row>`select u.username, case u.active when 1 then 'Yes' else 'No' end as active, case u.super_admin when 1 then 'Yes' else 'No' end as super_admin, u.person_id,
      (select group_concat(g.name, ', ') from group_member m join access_group g on g.id = m.group_id where m.user_id = u.id) as groups from user_account u order by fold(u.username)`.execute(tx);
    return { rows, columns, logins: logins.rows };
  });
  const names = Object.fromEntries((['plan', 'person', 'delivery_team', 'role', 'project_line', 'worker_type', 'capability', 'organisation_unit', 'leave_type', 'pi', 'sprint', 'country', 'cost_group'] as const).map((t) => [t, new Map(rows[t]!.map((r) => [r.id, r.name]))]));
  const long: string[][] = [];
  const sheets = TABLES.map((t): Sheet => {
    // Names and values first; the ids Falcon needs come last.
    const isId = (c: ColumnInfo) => c.name === 'id' || c.name.endsWith('_id');
    const own = columns[t]!.toSorted((a, b) => Number(isId(a)) - Number(isId(b)));
    const helpers = own.filter((c) => namesFor(t)[c.name]).map((c) => ({ ...namesFor(t)[c.name]!, column: c.name }));
    return {
      name: BACKED_UP[t],
      tables: [{ data: true,
        columns: [...helpers.map((h) => ({ header: h.header, kind: 'exact' as const })), ...own.map((c) => ({ header: header(c.name), kind: 'exact' as const, ...(isId(c) && c.name !== 'record_id' && { width: 12 }) }))],
        rows: rows[t]!.map((r) => [...helpers.map((h) => names[h.table]!.get(r[h.column] ?? '')), ...own.map((c) => {
          const v = r[c.name]!;
          if (v !== null && v.length > LIMIT) {
            // Never cuts between the two halves of an emoji.
            const parts: string[] = [];
            for (let from = 0; from < v.length;) { let to = Math.min(v.length, from + LIMIT); if (/[\ud800-\udbff]/.test(v[to - 1]!) && to < v.length) to--; parts.push(v.slice(from, to)); from = to; }
            parts.forEach((p, i) => long.push([BACKED_UP[t], rowKey(t, r), header(c.name), `${i + 1} of ${parts.length}`, p]));
            return LONG_NOTE;
          }
          return c.type === 'boolean' ? (v === '1' ? 'Yes' : 'No') : v;
        })]),
      }],
    };
  });
  const text = (...headers: string[]) => headers.map((h) => ({ header: h, kind: 'exact' as const }));
  return writeExcel([
    { name: 'About', title: FORMAT, notes: [`Made ${new Date().toISOString()} by ${actor.username}`, 'Restore this file in Falcon under Backup. It is checked first, and you see what would change before anything is replaced.', 'You can edit values before restoring. Keep the sheet names, the headings and the id columns as they are. Columns ending in "name" beside an id are only for reading.', 'It holds pay rates and contact details, so store it somewhere private. It never holds passwords, and restoring it does not change who can sign in.'],
      tables: [{ columns: [...text('Sheet'), { header: 'Rows', kind: 'exact' }], rows: TABLES.map((t) => [BACKED_UP[t], String(rows[t]!.length)]) }] },
    ...sheets,
    { name: 'Logins', tables: [{ data: true, columns: text('Username', 'Active', 'SuperAdmin', 'Groups', 'Person name', 'Person id'), rows: logins.map((l) => [l.username, l.active, l.super_admin, l.groups, names.person!.get(l.person_id ?? ''), l.person_id]) }] },
    { name: LONG, tables: [{ data: true, columns: text('Sheet', 'Id', 'Column', 'Part', 'Text'), rows: long }] },
  ]);
}

/** Identifies a row on the Long text sheet. Closed PI figures have no id of their own. */
const rowKey = (t: Name, r: Row) => (t === 'pi_record' ? `${r.pi_id} ${r.person_id}` : r.id!);
/** `absent`: tables that did not exist yet when the source was made. */
export interface Source { absent: Name[]; rows: Rows; logins: { username: string; person_id: string | null }[]; from: string; notes: string[] }
/** Collects problems with their place in the file, so they can all be fixed in one go. */
class Problems { list: string[] = []; add(message: string) { if (this.list.length < 20) this.list.push(message); } stop() { if (this.list.length) throw new AppError(422, { code: 'invalid-backup', message: this.list.join('\n') }); } }

function valueOf(c: ColumnInfo, v: string): string | null | { problem: string } {
  if (v === '') return c.required ? (c.type === 'text' ? '' : { problem: 'is empty' }) : null;
  switch (c.type) {
    case 'boolean': return /^(yes|true|1)$/i.test(v) ? '1' : /^(no|false|0)$/i.test(v) ? '0' : { problem: `should be Yes or No, not "${v}"` };
    case 'integer': return /^-?\d{1,15}$/.test(v) ? v : { problem: `should be a whole number, not "${v}"` };
    case 'decimal_text': return /^-?\d+(\.\d+)?$/.test(v) ? v : { problem: `should be a number, not "${v}"` };
    case 'timestamp': return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : { problem: `should be a time such as 2027-01-31T09:00:00.000Z, not "${v}"` };
    case 'json': try { JSON.parse(v); return v; } catch { return { problem: 'is not readable. Copy it back from the original backup' }; }
    case 'date': {
      // Excel turns a retyped date into a day number.
      const iso = /^\d{5}$/.test(v) ? new Date((Number(v) - 25569) * 86_400_000).toISOString().slice(0, 10) : v;
      const day = /^\d{4}-\d\d-\d\d$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : undefined;
      return day && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(iso) ? iso : { problem: `should be a date such as 2027-01-31, not "${v}"` };
    }
    default: return v;
  }
}

/** Reads and checks a workbook without touching the database. */
export async function fromExcel(db: Db, file: Uint8Array): Promise<Source> {
  let book: Map<string, string[][]>;
  try { book = readExcel(file); } catch (error) { if (error instanceof UnreadableFile) throw invalid(error.message); throw error; }
  const about = book.get('About');
  if (about?.[0]?.[0] !== FORMAT) throw invalid(about?.[0]?.[0]?.startsWith('Falcon backup') ? 'This backup was made by a different version of Falcon' : 'This is not a Falcon backup. Use a file downloaded from the Backup page, not a page export.');
  const problems = new Problems(), notes: string[] = [];
  const counts = new Map(about.slice(1).filter((r) => r[1] && /^\d+$/.test(r[1])).map((r) => [r[0]!, Number(r[1])]));
  const long = new Map<string, (string | undefined)[]>();
  for (const [sheet, id, column, part, text] of (book.get(LONG) ?? []).slice(1)) if (sheet) { const key = `${sheet}|${id}|${column}`; const [n, of] = (part ?? '').split(' of ').map(Number); if (!n || !of || n > of || of > 100_000) continue; if (!long.has(key)) long.set(key, Array.from({ length: of }, () => undefined)); long.get(key)![n - 1] = text ?? ''; }
  const rows: Rows = {}, absent: Name[] = [];
  for (const t of TABLES) {
    const sheet = BACKED_UP[t], columns = await db.transaction().execute((tx) => columnsOf(tx, t));
    const data = book.get(sheet);
    rows[t] = [];
    // A table added to Falcon after this backup was made.
    if (!counts.has(sheet)) { if (!data) { absent.push(t); continue; } problems.add(`The About sheet does not list ${sheet}`); continue; }
    if (!data?.length) { problems.add(`The ${sheet} sheet is missing`); continue; }
    const headings = data[0]!;
    const place = new Map(columns.map((c) => [c, headings.indexOf(header(c.name))]));
    for (const [c, at] of place) if (at < 0 && c.required && !c.preset) problems.add(`${sheet} has no "${header(c.name)}" column`);
    for (const h of headings) if (h && !columns.some((c) => header(c.name) === h) && !Object.values(namesFor(t)).some((n) => n.header === h)) problems.add(`${sheet} has a column Falcon does not know: "${h}"`);
    data.slice(1).forEach((cells, i) => {
      if (!cells.some(Boolean)) return;
      const row: Row = {};
      for (const [c, at] of place) {
        if (at < 0) continue;
        let text = cells[at] ?? '';
        if (text === LONG_NOTE) {
          const parts = long.get(`${sheet}|${rowKey(t, Object.fromEntries(columns.map((k) => [k.name, cells[headings.indexOf(header(k.name))] ?? null])))}|${header(c.name)}`);
          if (!parts || parts.includes(undefined)) { problems.add(`${sheet}, row ${i + 2}: part of "${header(c.name)}" is missing from the Long text sheet`); continue; }
          text = parts.join('');
        }
        const v = valueOf(c, text);
        if (v !== null && typeof v === 'object') problems.add(`${sheet}, row ${i + 2}: "${header(c.name)}" ${v.problem}`); else row[c.name] = v;
      }
      rows[t]!.push(row);
    });
    if (rows[t].length !== counts.get(sheet)) notes.push(`${sheet} had ${counts.get(sheet)} rows when the backup was made and has ${rows[t].length} now. If you did not add or remove rows, the file is incomplete.`);
  }
  problems.stop();
  const logins = book.get('Logins') ?? [];
  const [user, person] = [logins[0]?.indexOf('Username') ?? -1, logins[0]?.indexOf('Person id') ?? -1];
  return { absent, rows, notes: [...notes, ...olderNote(absent)], from: about[1]?.[0] ?? '', logins: user < 0 ? [] : logins.slice(1).filter((r) => r[user]).map((r) => ({ username: r[user]!, person_id: r[person] || null })) };
}

/** These start out filled, and a backup from before them says nothing about them, so they stay as they are. */
const FILLED: Name[] = ['leave_type', 'capability'];
const olderNote = (all: Name[]) => { const absent = all.filter((t) => !FILLED.includes(t)); return absent.length ? [`This was made before Falcon kept ${absent.map((t) => BACKED_UP[t].replace(/^(?!PI)./, (c) => c.toLowerCase())).join(', ')}. ${absent.length === 1 ? 'Any now in Falcon are removed' : 'Those are emptied'} if you restore it.`] : []; };
export function fromCopy(path: string, at: string): Source {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const has = new Set(db.prepare("select name from sqlite_schema where type = 'table'").all().map((r) => r.name));
    const read = (t: string) => {
      const columns = db.prepare('select name from pragma_table_info(?)').all(t).map((c) => String(c.name));
      return db.prepare(`select ${columns.map((c) => `cast("${c}" as text) as "${c}"`).join(', ')} from "${t}" order by rowid`).all() as Row[];
    };
    const absent = TABLES.filter((t) => !has.has(t));
    return { absent, rows: Object.fromEntries(TABLES.map((t) => [t, has.has(t) ? read(t).map((r) => ({ ...r })) : []])), logins: read('user_account').map((u) => ({ username: u.username!, person_id: u.person_id! })), from: `Safety copy made ${at}`, notes: olderNote(absent) };
  } finally { db.close(); }
}

class Rehearsal extends Error { constructor(readonly report: RestoreReport) { super(); } }

/**
 * Replaces all plans and people with the source, or changes nothing. A rehearsal does the whole job and then undoes it,
 * so the report and any problem are real rather than predicted. History only ever gains entries.
 */
async function apply(db: Db, actor: Actor, source: Source, rehearse: boolean, expected?: number): Promise<RestoreReport> {
  try {
    return await db.transaction().execute(async (tx) => {
      const latest = await lastEntry(tx);
      if (expected !== undefined && latest !== expected) throw new AppError(409, { code: 'busy', message: 'Someone saved a change while the safety copy was being made, so nothing was restored. Try again.' });
      const count = async (t: string) => (await sql<{ n: number }>`select count(*) as n from ${sql.table(t)}`.execute(tx)).rows[0]!.n;
      const before = Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await count(t)] as const)));
      const left = new Map((await getPeople(tx)).filter((p) => p.erased).map((p) => [p.id, p.endDate]));
      await sql`pragma defer_foreign_keys = on`.execute(tx);
      const kept = (t: Name) => FILLED.includes(t) && source.absent.includes(t);
      for (const t of TABLES.toReversed()) if (t !== 'audit_entry' && !kept(t)) await sql`delete from ${sql.table(t)}`.execute(tx);

      for (const t of TABLES) {
        if (t === 'audit_entry') continue;
        for (const [i, row] of source.rows[t]!.entries()) {
          try { await insert(tx, t, row); } catch (error) {
            if (typeof (error as { errcode?: number }).errcode !== 'number') throw error;
            throw invalid(`${BACKED_UP[t]}, row ${i + 2}: ${explain(error as Error)}`);
          }
        }
      }
      if (!source.rows.workspace_setting!.length) throw invalid('The Settings sheet has no row');
      if (!source.rows.plan!.length) throw invalid('The Plans sheet has no plans. Falcon needs at least one.');

      const key = (r: Row) => JSON.stringify([r.at, r.username, r.record, r.record_id ?? null, r.action, r.label, r.changes]);
      const present = await rawRows(tx, 'audit_entry', await columnsOf(tx, 'audit_entry')), known = new Set(present.map(key));
      // Entries reworded by an erasure are here already, though the source still has the old words.
      const event = (r: Row) => JSON.stringify([r.at, r.username, r.record, r.record_id ?? null, r.action]);
      const reworded = new Set(present.filter((r) => /Former person \d|"erased"/.test(`${r.label}${r.changes}`)).map(event));
      const missing = source.rows.audit_entry!.filter((r) => !known.has(key(r)) && !reworded.has(event(r)));
      for (const { id: _, ...row } of missing) await insert(tx, 'audit_entry', row);

      // Logins stay as they are, linked again to the same person where the source knows the link.
      const linked = new Map(source.logins.map((l) => [l.username.toLowerCase(), l.person_id]));
      const exists = new Set(source.rows.person!.map((p) => p.id));
      const users = await tx.selectFrom('user_account').select(['id', 'username', 'person_id']).execute();
      const link = new Map(users.map((u) => { const p = linked.get(u.username.toLowerCase()) ?? u.person_id; return [u.id, p && exists.has(p) ? p : null]; }));
      const taken = new Set<string>();
      await tx.updateTable('user_account').set({ person_id: null }).execute();
      for (const [id, person_id] of link) if (person_id && !taken.has(person_id)) { taken.add(person_id); await tx.updateTable('user_account').set({ person_id }).where('id', '=', id).execute(); }

      await eraseAgain(tx, left);
      const broken = (await sql<{ table: Name; rowid: number; parent: Name }>`select "table", rowid, parent from pragma_foreign_key_check limit 20`.execute(tx)).rows;
      if (broken.length) {
        const problems = new Problems();
        for (const b of broken) problems.add(`${BACKED_UP[b.table] ?? b.table}${await rowOf(tx, b)}: refers to something that is not on the ${BACKED_UP[b.parent] ?? b.parent} sheet`);
        problems.stop();
      }
      const outside = (await sql<{ plan: string; name: string }>`
        select p.name as plan, l.name from project_line l join plan p on p.id = l.plan_id where l.start_date < p.start_date or l.end_date > p.end_date
        union all select p.name, m.name from milestone m join plan p on p.id = m.plan_id where m.target_date < p.start_date or m.target_date > p.end_date limit 20`.execute(tx)).rows;
      if (outside.length) throw invalid(outside.map((o) => `${o.plan}: "${o.name}" is outside the plan dates`).join('\n'));
      await checkOrganisation(tx);
      await checkDependencies(tx);
      await checkPis(tx);
      const clash = await checkLeave(tx);
      if (clash) throw invalid(`Leave: ${(await getPersonNames(tx)).find((p) => p.id === clash.personId)?.name} has overlapping leave from ${clash.startDate}`);
      for (const plan of await getPlanNames(tx)) {
        try { await runChecks(tx, plan.id, { entries: ['delivery team', 'person assignment', 'rate', 'role'].map((record) => ({ record, recordId: null, action: 'restore' })), confirmed: true }); } catch (error) {
          if (error instanceof AppError) throw invalid(`${plan.name}: ${error.message}`);
          throw error;
        }
      }
      await audit(tx, actor, { record: 'backup', recordId: null, action: 'restore', label: source.from.slice(0, 200), changes: { historyAdded: missing.length } });
      const here = new Set(users.map((u) => u.username.toLowerCase()));
      const report: RestoreReport = {
        from: source.from, notes: source.notes, historyAdded: missing.length,
        tables: await Promise.all(TABLES.filter((t) => t !== 'audit_entry' && t !== 'workspace_setting').map(async (t) => ({ name: BACKED_UP[t], now: before[t]!, then: await count(t) }))),
        missingLogins: source.logins.map((l) => l.username).filter((u) => !here.has(u.toLowerCase())),
      };
      if (rehearse) throw new Rehearsal(report);
      return report;
    });
  } catch (error) {
    if (error instanceof Rehearsal) return error.report;
    throw error;
  }
}
const lastEntry = async (db: Db | Tx) => (await sql<{ id: number | null }>`select max(id) as id from audit_entry`.execute(db)).rows[0]!.id ?? 0;
const insert = (tx: Tx, table: string, row: Row) => { const names = Object.keys(row); return sql`insert into ${sql.table(table)} (${sql.join(names.map((n) => sql.ref(n)))}) values (${sql.join(names.map((n) => sql`${row[n]}`))})`.execute(tx); };
const rowOf = async (tx: Tx, b: { table: string; rowid: number }) => { const n = (await sql<{ n: number }>`select count(*) as n from ${sql.table(b.table)} where rowid <= ${b.rowid}`.execute(tx)).rows[0]!.n; return `, row ${n + 1}`; };
function explain(error: Error): string {
  if (/UNIQUE/.test(error.message)) return `repeats another row. ${error.message.split(': ').at(-1)} must be different on every row`;
  if (/NOT NULL/.test(error.message)) return `${header(error.message.split('.').at(-1)!)} is empty`;
  return `has a value Falcon does not allow (${error.message.split(': ').at(-1)})`;
}

export const rehearse = (db: Db, actor: Actor, source: Source) => apply(db, actor, source, true);
export async function restore(db: Db, actor: Actor, copies: Copies, source: Source): Promise<RestoreReport> {
  const latest = await lastEntry(db);
  await copies.save('before-restore');
  return apply(db, actor, source, false, latest);
}
