import './env.ts';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { copyFolder, dataFolder, migrationsDir } from './config.ts';
import { connect } from './db.ts';
import { resetPasswordByName, superAdmins } from './modules/access/index.ts';

// The way back in when nobody who could reset a password can sign in. It needs the server's own files, and Falcon stopped.
async function run(username: string | undefined): Promise<string> {
  const file = resolve(dataFolder(), 'falcon.db');
  if (!existsSync(file)) throw new Error(`There is no Falcon data in ${dataFolder()}. Set DATA_DIR to the folder Falcon uses.`);
  const db = connect(file, migrationsDir(), copyFolder());
  try {
    const admins = await superAdmins(db), known = `SuperAdmins: ${admins.join(', ')}`;
    if (!username) throw new Error(`Say whose password to reset, for example: npm run reset-password -- ${admins[0]}\n${known}`);
    const done = await resetPasswordByName(db, username);
    if (!done) throw new Error(`There is no user called ${username}. ${known}`);
    return `New password for ${done.username}: ${done.password}\nThey are signed out everywhere. Start Falcon, sign in, then choose a password only they know.${done.active ? '' : '\nThis account is deactivated, so a SuperAdmin still has to activate it.'}`;
  } finally {
    await db.destroy();
  }
}
try { console.log(await run(process.argv[2])); } catch (error) { console.error((error as Error).message); process.exitCode = 1; }
