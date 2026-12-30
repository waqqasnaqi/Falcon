import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** The folder that holds everything Falcon saves. */
export function dataFolder(): string {
  const chosen = process.env.DATA_DIR;
  // Creating a missing folder could hide a disk that has not been connected, and Falcon would look empty.
  if (chosen && !existsSync(chosen)) throw new Error(`DATA_DIR is ${chosen}, which does not exist. Connect the disk or create the folder, then start Falcon again.`);
  return chosen ? resolve(chosen) : resolve(import.meta.dirname, '../../../data');
}
/** Where safety copies go. Another disk is better. */
export const copyFolder = () => (process.env.BACKUP_DIR ? resolve(process.env.BACKUP_DIR) : resolve(dataFolder(), 'copies'));
export const migrationsDir = () => process.env.MIGRATIONS_DIR ?? resolve(import.meta.dirname, '../../../db/migrations');
