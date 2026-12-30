import { type ChildProcess, spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { mkdtemp, open, stat } from 'node:fs/promises';
import { connect as openSocket } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { sql } from 'kysely';
import { afterEach, expect, it, vi } from 'vitest';
import { Copies } from '../src/copies.ts';
import { connect } from '../src/db.ts';
import { MIGRATIONS, PASSWORD } from './helpers.ts';

const ROOT = resolve(import.meta.dirname, '../../..');
const freePort = 4300 + Number(process.env.VITEST_POOL_ID ?? 1);
// A server left behind by a failed test would answer for the next one.
const children = new Set<ChildProcess>();
afterEach(() => { for (const child of children) child.kill('SIGKILL'); children.clear(); });
/** The real server in its own process, on a real folder. */
async function run(folder: string, port = freePort) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/main.ts'], { cwd: ROOT, env: { ...process.env, DATA_DIR: folder, PORT: String(port), SETUP_CODE: 'code', INSECURE_COOKIES: 'true', BACKUP_DIR: '', ALERT_WEBHOOK_URL: '' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  children.add(child);
  let output = '';
  child.stdout!.on('data', (d) => { output += d; }); child.stderr!.on('data', (d) => { output += d; });
  const ended = new Promise<number | null>((done) => child.on('exit', done));
  const up = async () => { for (;;) { if (await fetch(`http://127.0.0.1:${port}/healthz`).then((r) => r.ok, () => false)) return true; await new Promise((r) => setTimeout(r, 30)); } };
  const running = await Promise.race([up(), ended.then(() => false)]);
  return { running, output: () => output, end: (signal: NodeJS.Signals) => { if (signal === 'SIGTERM' && process.platform === 'win32') child.send('shutdown'); else child.kill(signal); return ended; } };
}
const call = async (method: string, path: string, body?: object, cookie = '') => {
  const r = await fetch(`http://127.0.0.1:${freePort}/api${path}`, { method, headers: { cookie, ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) });
  return { status: r.status, body: await r.json() as any, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? cookie };
};

it('keeps every confirmed save when the server is stopped, or killed in the middle of saving', async () => {
  const folder = await mkdtemp(`${tmpdir()}/falcon-data-`);
  let server = await run(folder);
  expect(server.output()).toMatch(/No saved data in/);
  const { cookie } = await call('POST', '/setup', { code: 'code', username: 'Admin', password: PASSWORD });
  const plan = (await call('GET', '/plans', undefined, cookie)).body.plans[0].id;
  const { startDate } = (await call('GET', `/plans/${plan}`, undefined, cookie)).body;
  const confirmed: string[] = [];
  for (let round = 0; round < 3; round++) {
    let going = true;
    const save = async (who: number) => { for (let i = 0; going; i++) { const name = `Line ${round}-${who}-${i}`; const r = await call('POST', `/plans/${plan}/lines`, { name, workstream: 'W', startDate, endDate: startDate }, cookie).catch(() => undefined); if (r?.status === 200) confirmed.push(name); } };
    const saving = [save(1), save(2)];
    await new Promise((r) => setTimeout(r, 300));
    await server.end(round === 1 ? 'SIGTERM' : 'SIGKILL');
    going = false;
    await Promise.all(saving);
    server = await run(folder);
    // The same browser is still signed in, and nothing confirmed is missing.
    const view = await call('GET', `/plans/${plan}/project`, undefined, cookie);
    const names = new Set(view.body.lines.map((l: any) => l.name));
    expect(confirmed.filter((n) => !names.has(n))).toEqual([]);
    const history = await fetch(`http://127.0.0.1:${freePort}/api/excel/plans/${plan}/history`, { headers: { cookie } });
    expect(history.status).toBe(200);
  }
  // Killed twice and stopped properly once, and a SuperAdmin can see it.
  const { problems } = (await call('GET', '/problems', undefined, cookie)).body;
  expect(problems.filter((p: any) => p.kind === 'stop')).toMatchObject([{ title: 'Falcon stopped without closing down', times: 2 }]);
  expect(confirmed.length).toBeGreaterThan(20);
  const reasons = readdirSync(`${folder}/copies`).map((f) => /-([a-z]+)\.db$/.exec(f)?.[1]);
  expect(reasons).toEqual(expect.arrayContaining(['start', 'stop']));
  // A second Falcon on the same file is refused rather than allowed to interfere.
  const second = await run(folder, freePort + 100);
  expect([second.running, /Another Falcon is already using/.test(second.output())]).toEqual([false, true]);
  await server.end('SIGTERM');
  expect(readdirSync(folder)).not.toContain('running');
}, 60_000);

it('stops at once although a browser holds a connection it never used', async () => {
  const folder = await mkdtemp(`${tmpdir()}/falcon-data-`), server = await run(folder);
  await call('POST', '/setup', { code: 'code', username: 'Admin', password: PASSWORD });
  const spare = openSocket(freePort, '127.0.0.1');
  spare.on('error', () => {}); // Windows reports a connection closed by the other side as an error.
  await new Promise((done) => spare.once('connect', done));
  await new Promise((done) => setTimeout(done, 200));
  const from = Date.now();
  expect(await server.end('SIGTERM')).toBe(0);
  expect(Date.now() - from).toBeLessThan(5000);
  expect(readdirSync(`${folder}/copies`).some((f) => f.endsWith('-stop.db'))).toBe(true);
}, 20_000);

it('refuses to start on a missing folder or a damaged file, instead of looking empty', async () => {
  const folder = await mkdtemp(`${tmpdir()}/falcon-data-`);
  const missing = await run(`${folder}/not-connected`);
  expect(missing.output()).toMatch(/does not exist. Connect the disk/);
  const file = `${folder}/falcon.db`;
  const db = connect(file, MIGRATIONS);
  await sql`select 1`.execute(db); await db.destroy();
  const handle = await open(file, 'r+');
  const { size } = await stat(file);
  await handle.write(Buffer.alloc(size / 2, 7), 0, size / 2, 4096); await handle.close();
  const damaged = await run(folder);
  expect([damaged.running, /damaged|malformed/.test(damaged.output())]).toEqual([false, true]);
  expect((await stat(file)).size).toBe(size);
}, 30_000);

it('rolls back completely when a save fails at the very end', async () => {
  const db = connect(':memory:', MIGRATIONS);
  const orphan = () => db.transaction().execute(async (tx) => {
    const { id } = await tx.insertInto('plan').values({ name: 'Half', currency: 'AED', start_date: '2027-01-01', end_date: '2027-12-31' }).returning('id').executeTakeFirstOrThrow();
    // This link is only checked when the save finishes.
    await tx.insertInto('milestone').values({ plan_id: id, name: 'M', target_date: '2027-01-01', line_id: 'nowhere' }).execute();
  });
  await expect(orphan()).rejects.toThrow(/FOREIGN KEY/);
  expect(await db.selectFrom('plan').selectAll().execute()).toEqual([]);
  await db.transaction().execute((tx) => tx.insertInto('worker_type').values({ name: 'Intern' }).execute());
  await db.destroy();
});

it('keeps recent copies and one per day, and clears out the rest', async () => {
  const folder = await mkdtemp(`${tmpdir()}/falcon-copies-`);
  const { writeFileSync } = await import('node:fs');
  const at = (days: number, hour: number, reason: string) => { const d = new Date(Date.now() - days * 86_400_000); d.setUTCHours(hour); const name = `falcon-${d.toISOString().slice(0, 23).replaceAll(/[:.]/g, '-')}-${reason}.db`; writeFileSync(`${folder}/${name}`, ''); return name; };
  const recent = Array.from({ length: 9 }, (_, i) => at(1, i, 'start'));
  const [evening, morning, old, before, ancient] = [at(5, 20, 'stop'), at(5, 8, 'start'), at(40, 9, 'daily'), at(60, 9, 'before-restore'), at(100, 9, 'before-restore')];
  const db = connect(':memory:', MIGRATIONS);
  const copies = new Copies(db, folder);
  await copies.save('daily');
  const names = copies.list().map((c) => c.name);
  expect(names).toEqual(expect.arrayContaining([...recent, evening, before]));
  for (const gone of [morning, old, ancient]) expect(names).not.toContain(gone);
  expect(names.filter((n) => n.endsWith('.part'))).toEqual([]);
  await db.destroy();
});

it('keeps a good copy when an old one cannot be deleted', async () => {
  const folder = await mkdtemp(`${tmpdir()}/falcon-copies-`);
  for (let i = 10; i < 22; i++) mkdirSync(`${folder}/falcon-2020-01-${i}T00-00-00-000-daily.db`); // A folder is not deleted either.
  const db = connect(':memory:', MIGRATIONS), copies = new Copies(db, folder), said = vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(existsSync(await copies.save('before-restore'))).toBe(true);
  expect(said).toHaveBeenCalled();
  said.mockRestore(); await db.destroy();
});
it('upgrades holidays saved before countries, losing none', async () => {
  const folder = await mkdtemp(`${tmpdir()}/falcon-upgrade-`), before = await mkdtemp(`${tmpdir()}/falcon-before-`);
  for (const f of ['001_start.sql', '002_leave_and_capacity.sql']) copyFileSync(`${MIGRATIONS}/${f}`, `${before}/${f}`);
  const old = connect(`${folder}/falcon.db`, before);
  await sql`insert into holiday (date, name) values ('2027-12-02', 'National Day'), ('2027-01-01', 'New Year')`.execute(old);
  await sql`insert into person (name, type_id) select 'Lina', id from worker_type limit 1`.execute(old);
  await old.destroy();
  const now = connect(`${folder}/falcon.db`, MIGRATIONS);
  expect(await now.selectFrom('holiday').select(['date', 'name', 'country_id']).orderBy('date').execute()).toEqual([{ date: '2027-01-01', name: 'New Year', country_id: null }, { date: '2027-12-02', name: 'National Day', country_id: null }]);
  expect(await now.selectFrom('person').select(['name', 'country_id']).execute()).toEqual([{ name: 'Lina', country_id: null }]);
  await now.destroy();
});
it('upgrades data saved before leave and capacity, keeping a copy of how it was', async () => {
  const folder = await mkdtemp(`${tmpdir()}/falcon-upgrade-`), first = await mkdtemp(`${tmpdir()}/falcon-first-`);
  copyFileSync(`${MIGRATIONS}/001_start.sql`, `${first}/001_start.sql`);
  const old = connect(`${folder}/falcon.db`, first);
  const { id } = await old.selectFrom('worker_type').select('id').executeTakeFirstOrThrow();
  await sql`insert into person (name, type_id) values ('Lina', ${id})`.execute(old);
  await sql`insert into plan (name, currency, start_date, end_date) values ('Payments', 'AED', '2027-01-01', '2027-12-31')`.execute(old);
  await sql`insert into delivery_team (plan_id, name) select id, 'Squad' from plan where name = 'Payments'`.execute(old);
  await old.destroy();
  const now = connect(`${folder}/falcon.db`, MIGRATIONS, `${folder}/elsewhere`);
  expect(await now.selectFrom('person').select(['name', 'in_capacity']).execute()).toEqual([{ name: 'Lina', in_capacity: true }]);
  expect(await now.selectFrom('delivery_team').select(['name', 'organisation_team_id']).execute()).toEqual([{ name: 'Squad', organisation_team_id: null }]);
  expect(await now.selectFrom('leave_type').select('name').execute()).toHaveLength(4);
  await now.destroy();
  expect(readdirSync(`${folder}/elsewhere`)).toEqual([expect.stringMatching(/-before-upgrade\.db$/)]);
  expect(existsSync(`${folder}/copies`)).toBe(false);
});
