import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { sql } from 'kysely';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { channelFrom, couldNotStart, send, type Channel, type Options } from '../src/alerts.ts';
import { Copies } from '../src/copies.ts';
import { readExcel } from '../src/excel.ts';
import { PASSWORD, start } from './helpers.ts';

let slow = 0;
let s: Awaited<ReturnType<typeof start>>, hook: Server, channel: Channel, got: string[], answer = 200;
const HOUR = 3_600_000, GB = 1024 ** 3;
const fresh = async (o: Partial<Options> = {}) => { s = await start(undefined, { channel, pause: [20, 20], ...o }); };
const problems = async (query = '') => (await s.admin('GET', `/api/problems${query}`)).body;
const arrived = async (n: number) => { for (let i = 0; i < 100 && got.length < n; i++) await new Promise((r) => setTimeout(r, 20)); expect(got).toHaveLength(n); };
/** As if that much time had passed since everything happened. */
const later = (hours: number) => sql`update problem set alerted_at = strftime('%Y-%m-%dT%H:%M:%fZ', alerted_at, ${`-${hours} hours`})`.execute(s.db);
beforeEach(async () => {
  got = []; answer = 200; slow = 0;
  hook = createServer((req, res) => { let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => { got.push(JSON.parse(body).text); setTimeout(() => res.writeHead(answer).end('secret reply'), slow); }); });
  await new Promise<void>((done) => hook.listen(0, '127.0.0.1', done));
  channel = { url: new URL(`http://127.0.0.1:${(hook.address() as AddressInfo).port}/token-123`), link: 'https://falcon.example' };
});
afterEach(async () => { await s?.close(); hook.close(); });

it('records a failed request once, counts repeats, and tells someone without saying what was in it', async () => {
  await fresh();
  await sql`alter table person rename column employer to boss`.execute(s.db);
  const failed = await s.admin('GET', '/api/people');
  expect([failed.status, failed.body.message]).toEqual([500, 'Something went wrong. Try again. If it keeps happening, tell an administrator about problem 1.']);
  await arrived(1);
  expect(got[0]).toBe('Something went wrong in Falcon\n- Opening /people failed\nhttps://falcon.example/problems');
  for (let i = 0; i < 3; i++) await s.admin('GET', '/api/people');
  const v = await problems();
  expect(v).toMatchObject({ open: 1, problems: [{ id: 1, kind: 'request', title: 'Opening /people failed', times: 4 }], alerts: { to: '127.0.0.1', error: null } });
  expect(v.problems[0].detail).toMatch(/employer[\s\S]*\.ts:\d+/);
  expect(JSON.stringify(v)).not.toContain('token-123');
  // Still happening is not news until the next day.
  await s.alerts.flush();
  expect(got).toHaveLength(1);
  await later(25); await s.alerts.flush();
  expect(got[1]).toContain('Opening /people failed, 4 times');
  // And silence once it stops, even if nobody marks it as fixed.
  // Both at once, because an alert that was already planned may look in between.
  await sql`update problem set alerted_at = strftime('%Y-%m-%dT%H:%M:%fZ', alerted_at, '-25 hours'), last_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 days')`.execute(s.db); await s.alerts.flush();
  expect(got).toHaveLength(2);
});
it('sends problems that come together as one message, and starts again after a fix', async () => {
  await fresh();
  for (let i = 0; i < 12; i++) await s.alerts.report({ kind: 'request', title: `Opening /${'abcdefghijkl'[i]} failed` });
  await arrived(1);
  expect(got[0]!.split('\n')).toEqual(['12 things went wrong in Falcon', ...Array.from({ length: 10 }, () => expect.stringMatching(/^- Opening/)), '- and 2 more', 'https://falcon.example/problems']);
  expect((await s.admin('POST', '/api/problems/12/fixed')).status).toBe(200);
  expect([(await problems()).open, (await problems('?show=fixed')).problems[0].id, (await problems('?show=all')).problems.length]).toEqual([11, 12, 12]);
  expect((await s.admin('GET', '/api/history?record=problem')).body.entries).toMatchObject([{ action: 'mark as fixed', label: 'Opening /l failed', username: 'Admin' }]);
  expect(await s.alerts.report({ kind: 'request', title: 'Opening /l failed' })).toBe(12);
  await arrived(2);
  expect(got[1]).toContain('Something went wrong in Falcon\n- Opening /l failed\n');
  expect((await problems()).problems.find((p: any) => p.id === 12)).toMatchObject({ times: 1, fixedAt: null });
});
it('does not lose what happens while an alert is on its way', async () => {
  await fresh(); slow = 200;
  await s.alerts.report({ kind: 'request', title: 'Opening /a failed' });
  await arrived(1);
  await s.admin('POST', '/api/problems/1/fixed');
  await s.alerts.report({ kind: 'request', title: 'Opening /a failed' }); await s.alerts.report({ kind: 'request', title: 'Opening /b failed' });
  await arrived(2);
  expect(got[1]).toMatch(/^2 things.*\n- Opening \/b failed\n- Opening \/a failed/);
});
it('keeps an alert that could not be sent, says so, and tries again', async () => {
  await fresh(); answer = 500;
  await s.alerts.report({ kind: 'request', title: 'Saving /plans failed' });
  await arrived(1); await s.alerts.flush();
  expect((await problems()).alerts.error).toBe('the service answered 500');
  const test = await s.admin('POST', '/api/problems/test');
  expect([test.status, test.body.message]).toEqual([422, 'The test did not arrive: the service answered 500']);
  answer = 200; const before = got.length; await s.alerts.flush();
  expect(got.length).toBe(before + 1);
  expect((await problems()).alerts).toMatchObject({ error: null, lastAt: expect.any(String) });
  expect((await s.admin('POST', '/api/problems/test')).status).toBe(200);
  expect(got.at(-1)).toMatch(/test from Falcon, sent by Admin/);
});
it('still sends an alert when the problem cannot be written down', async () => {
  await fresh();
  await sql`create trigger full before insert on problem begin select raise(abort, 'disk full'); end`.execute(s.db);
  expect(await s.alerts.report({ kind: 'request', title: 'Saving /plans failed' })).toBeUndefined();
  await arrived(1); await s.alerts.flush();
  expect(got).toEqual([expect.stringContaining('Saving /plans failed')]);
});
it('warns while the disk is nearly full, and stops by itself', async () => {
  let left = 0.2 * GB;
  await fresh({ folders: [tmpdir()], free: async () => left });
  await s.alerts.tick(); await s.alerts.tick();
  expect((await problems()).problems).toMatchObject([{ kind: 'disk', times: 2, detail: expect.stringMatching(/^204 MB left for/) }]);
  expect(got).toHaveLength(1);
  left = 5 * GB; await s.alerts.tick();
  expect((await problems()).open).toBe(0);
});
it('reports a safety copy that fails, and clears it when one works', async () => {
  await fresh();
  const folder = await mkdtemp(`${tmpdir()}/falcon-copy-`), path = `${folder}/copies`;
  await writeFile(path, 'in the way');
  const copies = new Copies(s.db, path, (error) => (error ? s.alerts.report({ kind: 'copy', key: 'copy', title: 'A safety copy could not be made', error }) : s.alerts.over('copy')));
  await copies.start(false); await copies.stop();
  expect((await problems()).problems).toMatchObject([{ kind: 'copy', times: 2 }]);
  await rm(path); await copies.stop();
  expect((await problems()).open).toBe(0);
});
it('takes reports from browsers, without ids or details, and only so many', async () => {
  await fresh();
  const viewer = await s.member('Plan viewers'), id = '7f0c1a52-1111-4222-8333-444455556666';
  const report = (c = viewer, message = `Unexpected token in "Lina Aziz" for lina@example.com`) => c('POST', '/api/problems', { page: `/plans/${id}/cost<b>`, name: 'TypeError', message, stack: `TypeError: ${message}\n    at Cost (https://falcon.example/assets/a.js:1:2)` });
  expect((await report(s.anonymous)).status).toBe(401);
  expect((await report()).status).toBe(200);
  await arrived(1);
  const [p] = (await problems()).problems;
  expect(p).toMatchObject({ kind: 'browser', title: 'The page /plans/:id/costb stopped working for someone' });
  expect(p.detail).toBe('TypeError: Unexpected token in "…" for …\n    at Cost (https://falcon.example/assets/a.js:1:2)');
  for (let i = 0; i < 9; i++) await report();
  expect((await report()).status).toBe(429);
  // The list, the test and the fix are for SuperAdmins.
  for (const [method, url] of [['GET', '/api/problems'], ['GET', '/api/problems/open'], ['GET', '/api/excel/problems'], ['POST', '/api/problems/test'], ['POST', '/api/problems/1/fixed']] as const) expect((await viewer(method, url)).status, url).toBe(403);
});
it('forgets the detail of a problem that names someone being erased', async () => {
  await fresh();
  const typeId = (await s.admin('GET', '/api/people')).body.types[0].id;
  const { id } = (await s.admin('POST', '/api/people', { name: 'Lina Aziz', typeId })).body;
  await s.alerts.report({ kind: 'request', title: 'Saving /people failed', error: new Error('no place for lina aziz') });
  await s.alerts.report({ kind: 'request', title: 'Saving /plans failed', error: new Error('other') });
  await s.admin('PATCH', `/api/people/${id}`, { changes: { active: { from: true, to: false }, endDate: { from: null, to: '2026-01-31' } } });
  expect((await s.admin('POST', `/api/people/${id}/erase`)).status).toBe(200);
  expect((await problems()).problems.map((p: any) => !!p.detail)).toEqual([true, false]);
});
it('filters by date and place, exports to Excel, and clears old problems', async () => {
  await fresh();
  await s.alerts.report({ kind: 'request', title: 'Opening /old failed' }); await s.alerts.report({ kind: 'copy', title: 'New' });
  await sql`update problem set first_at = '2026-01-05T10:00:00.000Z', last_at = '2026-01-06T10:00:00.000Z' where id = 1`.execute(s.db);
  expect((await problems('?from=2026-01-06&to=2026-01-07')).problems.map((p: any) => p.id)).toEqual([1]);
  expect((await problems('?to=2026-01-04')).problems).toEqual([]);
  expect((await problems('?kind=copy')).problems.map((p: any) => p.id)).toEqual([2]);
  const signIn = await s.app.inject({ method: 'POST', url: '/api/sign-in', payload: { username: 'Admin', password: PASSWORD } });
  const file = (await s.app.inject({ url: '/api/excel/problems', headers: { cookie: String(signIn.headers['set-cookie']).split(';')[0]! } })).rawPayload;
  expect(JSON.stringify([...readExcel(file)])).toContain('Opening /old failed');
  await sql`update problem set last_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-91 days') where id = 1`.execute(s.db);
  await s.alerts.tick();
  expect((await problems()).problems.map((p: any) => p.id)).toEqual([2]);
});
it('says when alerts are off, and refuses an address it cannot use', async () => {
  await fresh({ channel: undefined });
  await s.alerts.report({ kind: 'request', title: 'Saving /plans failed' }); await s.alerts.flush();
  expect([(await problems()).alerts.to, (await s.admin('POST', '/api/problems/test')).status, got.length]).toEqual([null, 422, 0]);
  expect(channelFrom({})).toBeUndefined();
  expect(() => channelFrom({ ALERT_WEBHOOK_URL: 'hooks.slack.com/x' })).toThrow('ALERT_WEBHOOK_URL is not a web address');
  expect(channelFrom({ ALERT_WEBHOOK_URL: 'https://hooks.slack.com/x', APP_URL: 'https://falcon.example/' })).toMatchObject({ link: 'https://falcon.example' });
});
it('says once an hour that Falcon could not start, and writes Teams messages as cards', async () => {
  await fresh();
  const mark = `${await mkdtemp(`${tmpdir()}/falcon-mark-`)}/mark`;
  await couldNotStart(channel, mark); await couldNotStart(channel, mark);
  expect(got).toEqual(['Falcon could not start, so nobody can use it. The server log says why.']);
  const { utimesSync } = await import('node:fs'); const old = new Date(Date.now() - 2 * HOUR); utimesSync(mark, old, old);
  await couldNotStart(channel, mark);
  expect(got).toHaveLength(2);
  const real = globalThis.fetch; let body: any;
  globalThis.fetch = (async (_: unknown, init: RequestInit) => { body = JSON.parse(String(init.body)); return new Response(null, { status: 202 }); }) as typeof fetch;
  try { await send({ url: new URL('https://prod-1.westeurope.logic.azure.com/workflows/x'), link: undefined }, ['One']); } finally { globalThis.fetch = real; }
  expect(body.attachments[0].content.body.map((b: any) => b.text)).toEqual(['One', 'In Falcon, open Admin, then Problems.']);
});
