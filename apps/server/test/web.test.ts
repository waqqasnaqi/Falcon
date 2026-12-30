import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { gunzipSync, gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { Alerts } from '../src/alerts.ts';
import { buildApp } from '../src/app.ts';
import { Copies } from '../src/copies.ts';
import { connect } from '../src/db.ts';
import { MIGRATIONS } from './helpers.ts';

it('never keeps the start page, says when a program file is gone, and sends compressed files', async () => {
  const root = mkdtempSync(`${tmpdir()}/falcon-web-`);
  mkdirSync(`${root}/assets`);
  writeFileSync(`${root}/index.html`, '<div id="root">'); writeFileSync(`${root}/assets/a.js`, 'run()'); writeFileSync(`${root}/assets/a.js.gz`, gzipSync('run()'));
  const db = connect(':memory:', MIGRATIONS);
  const app = await buildApp({ db, copies: new Copies(db, `${root}/copies`), alerts: new Alerts({ db }), setupCode: 'x', secureCookies: false, webRoot: root });
  const see = async (url: string, encoding = 'identity') => app.inject({ method: 'GET', url, headers: { 'accept-encoding': encoding } });
  for (const url of ['/', '/index.html', '/plans/some/page']) { const r = await see(url, 'gzip, br'); expect([url, r.statusCode, r.headers['cache-control'], r.body]).toEqual([url, 200, 'no-cache', '<div id="root">']); }
  expect((await see('/assets/old.js')).statusCode).toBe(404);
  expect((await see('/api/nothing')).body).not.toContain('root');
  const plain = await see('/assets/a.js'), small = await see('/assets/a.js', 'gzip');
  expect([plain.body, plain.headers['cache-control']]).toEqual(['run()', 'public, max-age=3600']);
  expect([small.headers['content-encoding'], small.headers['content-type'], gunzipSync(small.rawPayload).toString()]).toEqual(['gzip', plain.headers['content-type'], 'run()']);
  await app.close(); await db.destroy();
});
