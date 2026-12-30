import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SqliteDatabase, SqliteStatement } from 'kysely';

/** SQLite has no true/false, date or list, so they are written in a fixed form and read back by column type. */
function toSqlite(v: unknown): SQLInputValue {
  if (typeof v === 'boolean') return v ? 1 : 0;
  // Node sends every number as a fraction, which would turn 50 into "50.0" in a text column.
  if (typeof v === 'number') return Number.isSafeInteger(v) ? BigInt(v) : v;
  if (v instanceof Date) return v.toISOString();
  if (v === undefined) return null;
  return v !== null && typeof v === 'object' ? JSON.stringify(v) : (v as SQLInputValue);
}
const READ: Record<string, (v: never) => unknown> = { boolean: (v) => v === 1, timestamp: (v: string) => new Date(v), json: (v: string) => JSON.parse(v) };

/** Where a dated copy goes. Names sort by time. */
export function copyPath(folder: string, reason: string): string {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return resolve(folder, `falcon-${new Date().toISOString().slice(0, 23).replaceAll(/[:.]/g, '-')}-${reason}.db`);
}

function open(file: string): DatabaseSync {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file, { timeout: 5000 });
  db.function('new_id', () => randomUUID());
  db.function('fold', { deterministic: true }, (v) => (typeof v === 'string' ? v.toLowerCase() : v));
  // Exclusive: one Falcon per file, which also lets the write-ahead log work without shared memory.
  // Secure delete: what is removed is overwritten, so an erased name is not left in unused parts of the file.
  // Full: each save waits until it is physically on the disk, so a power cut cannot undo something shown as saved.
  try {
    db.exec('pragma locking_mode = exclusive; pragma journal_mode = wal; pragma synchronous = full; pragma secure_delete = on; pragma foreign_keys = on; begin immediate; commit');
  } catch (error) {
    db.close();
    if ((error as { errcode?: number }).errcode === 5) throw new Error(`Another Falcon is already using ${file}. Stop it first.`, { cause: error });
    throw error;
  }
  const damage = db.prepare('pragma quick_check(1)').get()?.quick_check;
  if (damage !== 'ok') { db.close(); throw new Error(`${file} is damaged, so Falcon has not started and has not changed it. Restore a copy from the copies folder. Detail: ${damage}`); }
  return db;
}

/** Applies new SQL files in order, all or nothing. An existing file is copied first. */
export function migrate(db: DatabaseSync, file: string, dir: string, copies = resolve(dirname(file), 'copies')): string[] {
  db.exec("create table if not exists schema_migration (name text primary key not null, applied_at timestamp not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))");
  const done = new Set(db.prepare('select name from schema_migration').all().map((r) => r.name));
  const waiting = readdirSync(dir).filter((f) => f.endsWith('.sql') && !done.has(f)).sort();
  if (!waiting.length) return [];
  if (done.size && file !== ':memory:') db.prepare('vacuum into ?').run(copyPath(copies, 'before-upgrade'));
  db.exec('begin immediate');
  try {
    for (const name of waiting) {
      db.exec(readFileSync(resolve(dir, name), 'utf8'));
      db.prepare('insert into schema_migration (name) values (?)').run(name);
    }
    db.exec('commit');
  } catch (error) {
    db.exec('rollback');
    throw error;
  }
  return waiting;
}

/** Node's built-in SQLite, in the shape Kysely expects. */
export function openDatabase(file: string, migrations: string, copies?: string): SqliteDatabase {
  const db = open(file);
  migrate(db, file, migrations, copies);
  const prepared = new Map<string, SqliteStatement>();
  return {
    get inTransaction() { return db.isTransaction; },
    close: () => { prepared.clear(); db.close(); },
    prepare: (sql) => {
      let known = prepared.get(sql);
      if (!known) {
        const statement = db.prepare(sql);
        const columns = statement.columns();
        const readers = columns.flatMap((c) => { const read = READ[c.type?.toLowerCase() ?? '']; return read ? [[c.name, read] as const] : []; });
        const readable = (row: Record<string, unknown>) => { const r = { ...row }; for (const [name, read] of readers) if (r[name] !== null) r[name] = read(r[name] as never); return r; };
        known = {
          reader: columns.length > 0,
          all: (values) => statement.all(...values.map(toSqlite)).map(readable),
          run: (values) => statement.run(...values.map(toSqlite)),
          iterate: function* (values) { for (const row of statement.iterate(...values.map(toSqlite))) yield readable(row); },
        };
        if (prepared.size > 500) prepared.clear();
        prepared.set(sql, known);
      }
      return known;
    },
  };
}
