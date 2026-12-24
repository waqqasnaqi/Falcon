import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import pg from 'pg';

/** Applies new SQL files in order. Uses the owner account; the application runs as APP_DB_ROLE with fewer rights. */
export async function migrate(connectionString: string, dir: string, appRole?: string): Promise<string[]> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(727001)');
    await client.query('create table if not exists schema_migration (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await client.query('select name from schema_migration')).rows.map((r) => r.name));
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await client.query(await readFile(resolve(dir, name), 'utf8'));
      await client.query('insert into schema_migration (name) values ($1)', [name]);
      applied.push(name);
    }
    if (appRole) {
      const role = client.escapeIdentifier(appRole);
      await client.query(`grant usage on schema public to ${role}`);
      await client.query(`grant select, insert, update, delete on all tables in schema public to ${role}`);
      await client.query(`grant usage on all sequences in schema public to ${role}`);
      await client.query(`revoke update, delete on audit_entry from ${role}`);
      await client.query(`revoke insert, update, delete on schema_migration from ${role}`);
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    await client.end();
  }
  return applied;
}

if (process.argv[1]?.match(/migrate\.(ts|js)$/)) {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('Set MIGRATION_DATABASE_URL or DATABASE_URL');
  const dir = process.env.MIGRATIONS_DIR ?? resolve(import.meta.dirname, '../../../db/migrations');
  const applied = await migrate(url, dir, process.env.APP_DB_ROLE);
  console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Database is up to date');
}
