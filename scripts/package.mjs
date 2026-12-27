// Puts everything needed to run Falcon in release/Falcon, and in one zip. The same files run on Windows and Linux,
// with nothing to install but Node.js. Run it through: npm run package
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { zipSync } from 'fflate';

const root = resolve(import.meta.dirname, '..'), out = join(root, 'release'), folder = join(out, 'Falcon');
for (const built of ['apps/server/dist/main.js', 'apps/web/dist/index.html']) if (!existsSync(join(root, built))) throw new Error(`${built} is missing. Run npm run build first.`);
// Someone may have tried Falcon out in here.
if (existsSync(join(folder, 'data'))) throw new Error(`${join(folder, 'data')} holds saved data. Move it somewhere else first.`);
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
for (const part of ['apps/server/dist', 'apps/web/dist', 'db/migrations', 'deploy', '.env.example']) cpSync(join(root, part), join(folder, part), { recursive: true });

const { name, type, engines, scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
writeFileSync(join(folder, 'package.json'), `${JSON.stringify({ name, private: true, type, engines, scripts: { start: scripts.start, 'reset-password': scripts['reset-password'] } }, null, 2)}\n`);
// Windows reads .cmd files reliably only with its own line endings, whichever system this runs on.
const starter = readFileSync(join(root, 'deploy/start-falcon.cmd'), 'utf8').replace(/\r?\n/g, '\r\n');
rmSync(join(folder, 'deploy/start-falcon.cmd'));
writeFileSync(join(folder, 'start-falcon.cmd'), starter);

const files = Object.fromEntries(readdirSync(folder, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => {
  const path = join(f.parentPath, f.name);
  return [path.slice(out.length + 1).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))];
}));
const zip = zipSync(files);
writeFileSync(join(out, 'Falcon.zip'), zip);
console.log(`release/Falcon.zip: ${Object.keys(files).length} files, ${(zip.length / 1e6).toFixed(1)} MB. Runs on Windows and Linux.`);
