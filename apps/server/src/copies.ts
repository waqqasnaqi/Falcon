import { closeSync, existsSync, fsyncSync, openSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'kysely';
import type { SafetyCopy } from '@falcon/shared';
import type { Db } from './db.ts';
import { copyPath } from './sqlite.ts';

const NAME = /^falcon-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})-(.+)\.db$/;
const DAY = 86_400_000;

/** On Windows a virus scanner often holds a new file open for a moment, and it cannot be renamed until then. */
async function rename(from: string, to: string): Promise<void> {
  for (let tries = 1; ; tries++) {
    try { return renameSync(from, to); } catch (error) {
      if (tries === 10 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await new Promise((done) => setTimeout(done, 100));
    }
  }
}

/** Complete copies of the data file, logins included, kept on the server. */
export class Copies {
  #timer: NodeJS.Timeout | undefined;
  constructor(readonly db: Db, readonly folder: string, /** Hears how every automatic copy went: with an error, or with nothing if it worked. */ readonly went: (error?: unknown) => unknown = () => {}) {}

  list(): SafetyCopy[] {
    if (!existsSync(this.folder)) return [];
    return readdirSync(this.folder).flatMap((name) => {
      const m = NAME.exec(name);
      return m ? [{ name, at: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`, reason: m[6]!, size: statSync(resolve(this.folder, name)).size }] : [];
    }).sort((a, b) => b.at.localeCompare(a.at));
  }
  find(name: string): string | undefined { return this.list().some((c) => c.name === name) ? resolve(this.folder, name) : undefined; }

  /** Appears under its final name only when complete and on the disk, so a half-written copy is never mistaken for a good one. */
  async save(reason: string): Promise<string> {
    const path = copyPath(this.folder, reason);
    const part = `${path}.part`;
    try {
      await sql`vacuum into ${part}`.execute(this.db);
      const file = openSync(part, 'r+');
      fsyncSync(file);
      closeSync(file);
      await rename(part, path);
    } catch (error) {
      rmSync(part, { force: true });
      throw error;
    }
    this.#prune();
    return path;
  }

  /** Keeps the newest ten, the last one of each day for 30 days, and those made before a restore or upgrade for 90. An old copy that cannot be deleted is left for next time, because the new one is safe. */
  #prune(): void {
    const now = Date.now();
    const days = new Set<string>();
    this.list().forEach((c, i) => {
      const age = now - Date.parse(c.at);
      const day = c.at.slice(0, 10);
      const keep = i < 10 || (c.reason.startsWith('before') ? age < 90 * DAY : age < 30 * DAY && !days.has(day));
      if (!c.reason.startsWith('before')) days.add(day);
      if (!keep) try { rmSync(resolve(this.folder, c.name), { force: true }); } catch (error) { console.error(`An old safety copy could not be deleted: ${(error as Error).message}`); }
    });
  }

  /** Failing to copy never stops Falcon from working or closing, but it is always reported. */
  async #try(reason: string) { let failed: unknown; try { await this.save(reason); } catch (error) { failed = error ?? new Error('unknown'); } await this.went(failed); }

  /** An empty Falcon has nothing to copy yet, but the daily check still has to begin. */
  async start(empty: boolean): Promise<void> {
    if (!empty) await this.#try('start');
    // Checked hourly rather than set for a day, because a sleeping computer pauses timers.
    this.#timer = setInterval(() => { const last = this.list().find((c) => !c.reason.startsWith('before')); if (!last || Date.now() - Date.parse(last.at) > DAY) void this.#try('daily'); }, 3_600_000);
    this.#timer.unref();
  }
  async stop(): Promise<void> { clearInterval(this.#timer); await this.#try('stop'); }
}
