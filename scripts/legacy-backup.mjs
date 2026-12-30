// Reads an old Falcon backup, a zip or a folder of JSON files. A zip is never unpacked to the disk, because it holds personal details.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { unzipSync } from 'fflate';

/** Gives a function that finds a file by how its name starts, and reads it. */
export function legacyBackup(source) {
  const files = statSync(source).isFile() ? Object.entries(unzipSync(new Uint8Array(readFileSync(source)))) : readdirSync(source).filter((f) => f.endsWith('.json')).map((f) => [f, readFileSync(join(source, f))]);
  return (prefix) => {
    const file = files.find(([name]) => basename(name).startsWith(prefix) && name.endsWith('.json'));
    if (!file) throw new Error(`No ${prefix}*.json in ${source}`);
    return JSON.parse(Buffer.from(file[1]).toString('utf8'));
  };
}
