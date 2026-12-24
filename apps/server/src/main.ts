import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildApp } from './app.ts';
import { connect } from './db.ts';
import { needsSetup } from './modules/access/index.ts';

const { DATABASE_URL, SETUP_CODE, HOST = '127.0.0.1', PORT = '4000', INSECURE_COOKIES, TRUST_PROXY } = process.env;
if (!DATABASE_URL) throw new Error('Set DATABASE_URL');

const db = connect(DATABASE_URL);
const setupCode = SETUP_CODE || randomBytes(9).toString('base64url');
const webRoot = process.env.WEB_ROOT ?? resolve(import.meta.dirname, '../../web/dist');
const app = await buildApp({
  db, setupCode, logger: true, trustProxy: TRUST_PROXY === 'true',
  secureCookies: INSECURE_COOKIES !== 'true', webRoot: existsSync(webRoot) ? webRoot : undefined,
});
if (await needsSetup(db)) console.log(SETUP_CODE ? 'Falcon needs setting up. Use your SETUP_CODE.' : `Falcon needs setting up. Setup code: ${setupCode}`);
await app.listen({ host: HOST, port: Number(PORT) });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => { await app.close(); await db.destroy(); process.exit(0); });
}
