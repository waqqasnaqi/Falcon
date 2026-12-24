import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildApp } from './app.ts';
import { dataFolder, migrationsDir } from './config.ts';
import { Copies } from './copies.ts';
import { connect } from './db.ts';
import { needsSetup } from './modules/access/index.ts';

const { SETUP_CODE, HOST = '127.0.0.1', PORT = '4000', INSECURE_COOKIES, TRUST_PROXY } = process.env;
const folder = dataFolder();
const file = resolve(folder, 'falcon.db');
const found = existsSync(file);

const db = connect(file, migrationsDir());
const copies = new Copies(db, process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : resolve(folder, 'copies'), console.error);
const setupCode = SETUP_CODE || randomBytes(9).toString('base64url');
const webRoot = process.env.WEB_ROOT ?? resolve(import.meta.dirname, '../../web/dist');
const app = await buildApp({
  db, copies, setupCode, logger: true, trustProxy: TRUST_PROXY === 'true',
  secureCookies: INSECURE_COOKIES !== 'true', webRoot: existsSync(webRoot) ? webRoot : undefined,
});
const setup = await needsSetup(db);
console.log(found ? `Using ${file}` : `No saved data in ${folder}, so a new file was started there`);
if (setup) console.log(SETUP_CODE ? 'Falcon needs setting up. Use your SETUP_CODE.' : `Falcon needs setting up. Setup code: ${setupCode}`);
await copies.start(setup);
await app.listen({ host: HOST, port: Number(PORT) });

// Finishes what is being saved, takes a copy, then closes the file.
let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await app.close();
    await copies.stop();
    await db.destroy();
    process.exit(0);
  });
}
