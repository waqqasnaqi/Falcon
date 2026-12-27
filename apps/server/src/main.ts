import './env.ts'; // First, because the lines below read settings.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Alerts, channelFrom, couldNotStart } from './alerts.ts';
import { buildApp } from './app.ts';
import { dataFolder, migrationsDir } from './config.ts';
import { Copies } from './copies.ts';
import { connect } from './db.ts';
import { needsSetup } from './modules/access/index.ts';

const { SETUP_CODE, HOST = '127.0.0.1', PORT = '4000', INSECURE_COOKIES, TRUST_PROXY } = process.env;
process.setSourceMapsEnabled(true); // So a recorded problem names the real file and line.
const channel = channelFrom(process.env);

function openData() {
  const folder = dataFolder(), file = resolve(folder, 'falcon.db'), found = existsSync(file);
  return { folder, file, found, db: connect(file, migrationsDir()) };
}
const { folder, file, found, db } = await (async () => openData())().catch(async (error) => {
  if (channel) await couldNotStart(channel).catch((e: Error) => console.error(`An alert could not be sent: ${e.message}`));
  throw error;
});
const copyFolder = process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : resolve(folder, 'copies');
const alerts = new Alerts({ db, channel, folders: [folder, copyFolder], log: console.error });
const copies = new Copies(db, copyFolder, async (error) => {
  if (!error) return alerts.over('copy');
  console.error(`Safety copy failed: ${error instanceof Error ? error.message : error}`);
  return alerts.report({ kind: 'copy', key: 'copy', title: 'A safety copy could not be made', error });
});

// Left behind only when Falcon ends without closing its file.
const running = resolve(folder, 'running');
if (existsSync(running)) await alerts.report({ kind: 'stop', key: 'stop', title: 'Falcon stopped without closing down', error: `It had been running since ${readFileSync(running, 'utf8')}. Nothing that was saved is lost, but no safety copy was made. This follows a crash, a power cut, or switching the server off before stopping Falcon.` });
try { mkdirSync(folder, { recursive: true, mode: 0o700 }); writeFileSync(running, new Date().toISOString()); } catch (e) { console.error(`Could not write ${running}: ${(e as Error).message}`); }
let ending = false;
/** After an unexpected error nothing in memory can be trusted, so Falcon records it, tells someone and ends. */
const crash = async (error: unknown) => {
  console.error(error);
  if (ending) return;
  ending = true;
  setTimeout(() => process.exit(1), 15_000).unref();
  // Recorded here, so the next start need not report the same thing again.
  if (await alerts.report({ kind: 'stop', title: 'Falcon stopped because of an unexpected error', error })) rmSync(running, { force: true });
  await alerts.flush();
  process.exit(1);
};
process.on('uncaughtException', crash);
process.on('unhandledRejection', crash);

const setupCode = SETUP_CODE || randomBytes(9).toString('base64url');
const webRoot = process.env.WEB_ROOT ?? resolve(import.meta.dirname, '../../web/dist');
const app = await buildApp({
  db, copies, alerts, setupCode, logger: true, trustProxy: TRUST_PROXY === 'true',
  secureCookies: INSECURE_COOKIES !== 'true', webRoot: existsSync(webRoot) ? webRoot : undefined,
});
const setup = await needsSetup(db);
console.log(found ? `Using ${file}` : `No saved data in ${folder}, so a new file was started there`);
if (setup) console.log(SETUP_CODE ? 'Falcon needs setting up. Use your SETUP_CODE.' : `Falcon needs setting up. Setup code: ${setupCode}`);
await copies.start(setup);
await app.listen({ host: HOST, port: Number(PORT) });
alerts.start();

// Finishes what is being saved, takes a copy, then closes the file.
const end = async () => {
  if (ending) return;
  ending = true;
  await app.close();
  await copies.stop();
  await alerts.stop();
  await db.destroy();
  rmSync(running, { force: true });
  process.exit(0);
};
// On Windows, SIGBREAK is Ctrl+Break and SIGHUP is closing the window.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) process.on(signal, end);
// Windows programs cannot be sent SIGTERM. Whatever started Falcon, such as PM2, can send this message instead.
process.on('message', (message) => { if (message === 'shutdown') void end(); });
