// Runs a packaged Falcon the way a person would: set up, stop, start again, crash, and reset a password.
// Needs only Node.js, to prove that the package needs nothing else. Usage: node scripts/smoke.mjs release/Falcon
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const windows = process.platform === 'win32', PORT = 4177, url = `http://127.0.0.1:${PORT}`;
const home = mkdtempSync(join(tmpdir(), 'falcon smoke é ')), folder = join(home, 'Falcon'); // Spaces and accents are common in Windows folders.
cpSync(resolve(process.argv[2] ?? 'release/Falcon'), folder, { recursive: true });
assert(!existsSync(join(folder, 'node_modules')), 'The package must not need node_modules');
writeFileSync(join(folder, '.env'), `PORT=${PORT}\r\nSETUP_CODE=smoke\r\nINSECURE_COOKIES=true\r\n`);

const MAIN = ['--disable-warning=ExperimentalWarning', 'apps/server/dist/main.js'];
let child, output = '';
async function start(command = process.execPath, args = MAIN) {
  output = '';
  child = spawn(command, args, { cwd: folder, stdio: ['ignore', 'pipe', 'pipe', ...(command === process.execPath ? ['ipc'] : [])] });
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { output += d; });
  for (let i = 0; i < 200; i++) { if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error(`Falcon did not start:\n${output}`);
}
const ended = () => new Promise((done) => { if (child.exitCode !== null || child.signalCode) done(child.exitCode); else child.once('exit', done); });
/** Windows has no signal that asks a program to stop, so there it is asked with a message. */
const stop = async () => { const end = ended(); windows ? child.send('shutdown') : child.kill('SIGTERM'); assert.equal(await end, 0, output); };
const post = (path, body, cookie = '') => fetch(`${url}/api${path}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
const signIn = async (password) => (await post('/sign-in', { username: 'admin', password })).status;
const copies = (reason) => readdirSync(join(folder, 'data/copies')).filter((f) => f.endsWith(`-${reason}.db`)).length;
const ok = (what) => console.log(`ok  ${what}`);

try {
  await start();
  assert.doesNotMatch(output, /Could not write/);
  const page = await fetch(url);
  assert.equal(page.status, 200); assert.match(await page.text(), /<div id="root">/);
  const set = await post('/setup', { code: 'smoke', username: 'admin', password: 'only for this check' });
  assert.equal(set.status, 200);
  const cookie = set.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(`${url}/api/plans`, { headers: { cookie } })).status, 200);
  ok('starts from a .env file, shows the page and sets up');
  const backup = Buffer.from(await (await fetch(`${url}/api/backup/file`, { headers: { cookie } })).arrayBuffer());
  assert.equal(backup.subarray(0, 2).toString(), 'PK');
  ok('makes an Excel backup');
  await stop();
  assert.equal(copies('stop'), 1); assert(!existsSync(join(folder, 'data/running')));
  ok('stops cleanly and makes a safety copy');

  if (windows) {
    await start('cmd.exe', ['/d', '/c', 'start-falcon.cmd']);
    assert.equal(await signIn('only for this check'), 200);
    const end = ended();
    execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    await end;
    ok('starts with start-falcon.cmd');
  } else {
    await start();
    const end = ended(); child.kill('SIGKILL'); await end;
  }
  await start();
  assert.equal(await signIn('only for this check'), 200);
  ok('keeps its data after being killed');
  await stop();

  const reset = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'apps/server/dist/reset-password.js', 'admin'], { cwd: folder, encoding: 'utf8' });
  const password = /New password for admin: (\S+)/.exec(reset)[1];
  await start();
  assert.deepEqual([await signIn('only for this check'), await signIn(password)], [401, 200]);
  await stop();
  ok('resets a forgotten password');
  console.log(`Works on ${process.platform} with Node.js ${process.versions.node}`);
} finally {
  if (child && child.exitCode === null) child.kill('SIGKILL');
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
