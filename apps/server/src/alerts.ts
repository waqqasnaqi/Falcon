import { mkdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { sql } from 'kysely';
import type { ProblemFilter, ProblemKind, ProblemsView } from '@falcon/shared';
import type { Db, Tx } from './db.ts';
import { notFound } from './errors.ts';
import { audit, startOfDay, type Actor } from './modules/audit/index.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, KEEP = 90 * DAY, MOST = 1000;
const TEAMS = /\.(webhook\.office\.com|logic\.azure\.com|api\.powerplatform\.com)$/;

/** Where alerts go: the address of an incoming webhook in Slack, Teams, Google Chat or anything else that takes JSON. It works like a password, so it is never shown or logged. */
export interface Channel { url: URL; /** Where people open Falcon, for the link in the message. */ link: string | undefined }
export function channelFrom({ ALERT_WEBHOOK_URL: hook, APP_URL: app }: NodeJS.ProcessEnv): Channel | undefined {
  const read = (name: string, value: string) => { const url = URL.parse(value); if (!url || !/^https?:$/.test(url.protocol)) throw new Error(`${name} is not a web address that starts with https://`); return url; };
  const link = app ? read('APP_URL', app).href.replace(/\/$/, '') : undefined;
  return hook ? { url: read('ALERT_WEBHOOK_URL', hook), link } : undefined;
}
/** `where` ends the message with the way to the Problems page. */
export async function send({ url, link }: Channel, lines: string[], where = true): Promise<void> {
  const all = [...lines, ...(where ? [link ? `${link}/problems` : 'In Falcon, open Admin, then Problems.'] : [])];
  const body = TEAMS.test(url.hostname)
    ? { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', body: all.map((text) => ({ type: 'TextBlock', text, wrap: true })) } }] }
    : { text: all.join('\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') };
  const reply = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10_000) })
    .catch((e: Error) => { throw new Error(e.name === 'TimeoutError' ? 'no answer within 10 seconds' : `could not connect (${(e.cause as { code?: string } | undefined)?.code ?? 'network error'})`); });
  await reply.body?.cancel();
  if (!reply.ok) throw new Error(`the service answered ${reply.status}`);
}
/** Falcon could not open its data, so there is nowhere to record it. At most once an hour, because something may be restarting it over and over. */
export async function couldNotStart(channel: Channel, mark = resolve(tmpdir(), 'falcon-could-not-start')): Promise<void> {
  try { if (Date.now() - statSync(mark).mtimeMs < HOUR) return; } catch { /* The first time. */ }
  await send(channel, ['Falcon could not start, so nobody can use it. The server log says why.'], false);
  writeFileSync(mark, ''); utimesSync(mark, new Date(), new Date());
}

export interface Report { kind: ProblemKind; /** Sent outside Falcon, so never put anything here that someone typed. */ title: string; error?: unknown; /** What makes two reports the same problem. */ key?: string }
/** Quoted text and addresses in an error can be someone's details. Names from the code, such as "start_date", stay. */
const discreet = (text: string) => text.replace(/"(?![a-z_.]+")[^"]*"/g, '"…"').replace(/[^\s@<>()]+@[^\s@<>()]+\.\w+/g, '…');
function explain(error: unknown): { message: string; detail: string } {
  if (!(error instanceof Error)) return { message: discreet(String(error ?? '')).slice(0, 300), detail: discreet(String(error ?? '')).slice(0, 4000) };
  const message = discreet(`${error.name}: ${error.message}`).slice(0, 300);
  const frames = (error.stack ?? '').split('\n').filter((l) => /^\s+at |^\S*@\S+:\d+/.test(l));
  return { message, detail: [message, ...frames].join('\n').slice(0, 4000) };
}
const plainKey = (text: string) => text.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '#').replace(/\d+/g, '#');
const count = (n: number) => (n === 1 ? '' : `, ${n} times`);

export interface Options { db: Db; /** Folders that must not fill up: the data and its copies. */ folders?: string[]; channel?: Channel | undefined; log?: (message: string) => void; free?: (folder: string) => Promise<number>; /** Waits for problems that come together, then between messages. */ pause?: [first: number, next: number] }
/** Records what goes wrong and tells someone. It must never fail itself, or make the thing it reports worse. */
export class Alerts {
  readonly #o: Required<Omit<Options, 'channel'>> & { channel: Channel | undefined };
  #soon: NodeJS.Timeout | undefined;
  #hourly: NodeJS.Timeout | undefined;
  #sending: Promise<void> | undefined;
  #last = { tried: 0, at: null as string | null, error: null as string | null };
  /** Problems that could not be written down, for example on a full disk. They are still sent, once a day at most. */
  readonly #unwritten = new Map<string, { title: string; times: number; sent: number }>();
  constructor(o: Options) {
    this.#o = { folders: [], log: () => {}, pause: [10_000, 5 * MINUTE], free: async (f) => { const s = await statfs(f); return s.bavail * s.bsize; }, ...o, channel: o.channel };
  }

  /** Gives the number of the problem, which someone can quote, or nothing if it could not be written down. */
  async report({ kind, title, error, key }: Report): Promise<number | undefined> {
    const { message, detail } = explain(error), same = key ?? plainKey(`${kind} ${title} ${message}`), now = new Date();
    this.#sendSoon();
    try {
      const { id } = await this.#o.db.insertInto('problem').values({ kind, key: same, title, detail, first_at: now, last_at: now })
        // Coming back after being fixed makes it a new problem again.
        .onConflict((c) => c.column('key').doUpdateSet((e) => ({
          title, detail, last_at: now, fixed_at: null,
          times: sql<number>`case when ${e.ref('problem.fixed_at')} is null then ${e.ref('problem.times')} + 1 else 1 end`,
          first_at: sql<Date>`case when ${e.ref('problem.fixed_at')} is null then ${e.ref('problem.first_at')} else ${now.toISOString()} end`,
          alerted_at: sql<Date>`case when ${e.ref('problem.fixed_at')} is null then ${e.ref('problem.alerted_at')} end`,
        }))).returning('id').executeTakeFirstOrThrow();
      return id;
    } catch (failure) {
      this.#o.log(`Could not record a problem (${title}): ${failure instanceof Error ? failure.message : failure}`);
      const known = this.#unwritten.get(same);
      if (known) known.times++; else if (this.#unwritten.size < 100) this.#unwritten.set(same, { title, times: 1, sent: 0 });
      return undefined;
    }
  }
  /** For a lasting condition that has ended, such as a full disk. */
  async over(kind: ProblemKind): Promise<void> {
    try { await this.#o.db.updateTable('problem').set({ fixed_at: new Date() }).where('kind', '=', kind).where('fixed_at', 'is', null).execute(); } catch (e) { this.#o.log(`Could not close a problem: ${e instanceof Error ? e.message : e}`); }
  }

  #sendSoon(): void {
    if (this.#soon || !this.#o.channel) return;
    const [first, next] = this.#o.pause;
    this.#soon = setTimeout(() => { this.#soon = undefined; void (async () => { await this.#sending; await this.flush(); })(); }, Math.max(first, this.#last.tried + next - Date.now()));
    this.#soon.unref();
  }
  /** One message for everything new, and a reminder each day for what is still happening. What cannot be sent is tried again within the hour. */
  flush(): Promise<void> { return (this.#sending ??= this.#flush().finally(() => { this.#sending = undefined; })); }
  async #flush(): Promise<void> {
    const { channel, db, log } = this.#o, now = new Date(), yesterday = new Date(now.getTime() - DAY);
    if (!channel) return;
    let rows: { id: number; title: string; times: number }[] = [];
    try {
      rows = await db.selectFrom('problem').select(['id', 'title', 'times']).where('fixed_at', 'is', null)
        .where((e) => e.or([e('alerted_at', 'is', null), e.and([e('alerted_at', '<', yesterday), e('last_at', '>', e.ref('alerted_at'))])])).orderBy('last_at', 'desc').execute();
    } catch { /* The file cannot be read. What is in memory can still be sent. */ }
    const unwritten = [...this.#unwritten.values()].filter((u) => u.sent < yesterday.getTime());
    const all = [...rows, ...unwritten];
    if (!all.length) return;
    this.#last.tried = now.getTime();
    try {
      await send(channel, [all.length === 1 ? 'Something went wrong in Falcon' : `${all.length} things went wrong in Falcon`, ...all.slice(0, 10).map((p) => `- ${p.title}${count(p.times)}`), ...(all.length > 10 ? [`- and ${all.length - 10} more`] : [])]);
    } catch (e) { this.#last.error = (e as Error).message; log(`An alert could not be sent: ${(e as Error).message}`); return; }
    this.#last = { ...this.#last, at: new Date().toISOString(), error: null };
    for (const u of unwritten) u.sent = now.getTime();
    // One that was fixed and came back while this was being sent is new, and still has to be told.
    if (rows.length) await db.updateTable('problem').set({ alerted_at: now }).where('id', 'in', rows.map((r) => r.id)).where('first_at', '<=', now).execute().catch(() => { /* Sent again within the hour rather than lost. */ });
  }
  async test(username: string): Promise<void> {
    const { channel } = this.#o;
    if (!channel) throw new Error('no address is set');
    try { await send(channel, [`This is a test from Falcon, sent by ${username}. Alerts work.`]); this.#last = { ...this.#last, at: new Date().toISOString(), error: null }; } catch (e) { this.#last.error = (e as Error).message; throw e; }
  }

  /** Room for a few more copies of the data, and never less than half a gigabyte. */
  async checkDisk(): Promise<void> {
    const { folders, free } = this.#o;
    try {
      const size = Number((await sql<{ n: number }>`select page_count * page_size as n from pragma_page_count, pragma_page_size`.execute(this.#o.db)).rows[0]!.n);
      const room = await Promise.all(folders.map(async (folder) => { mkdirSync(folder, { recursive: true, mode: 0o700 }); return { folder, left: await free(folder) }; }));
      const low = room.filter((r) => r.left < Math.max(500 * 1024 * 1024, 3 * size));
      if (low.length) await this.report({ kind: 'disk', key: 'disk', title: 'The disk is nearly full. When it is full, nothing can be saved', error: low.map((r) => `${Math.floor(r.left / 1024 / 1024)} MB left for ${r.folder}`).join('\n') });
      else await this.over('disk');
    } catch (e) { this.#o.log(`Could not check the disk: ${e instanceof Error ? e.message : e}`); }
  }
  async #tidy(): Promise<void> {
    try {
      await this.#o.db.deleteFrom('problem').where((e) => e.or([e('last_at', '<', new Date(Date.now() - KEEP)), e('id', 'in', e.selectFrom('problem').select('id').orderBy('last_at', 'desc').limit(-1).offset(MOST))])).execute();
    } catch (e) { this.#o.log(`Could not clear old problems: ${e instanceof Error ? e.message : e}`); }
  }
  async tick(): Promise<void> { await this.checkDisk(); await this.#tidy(); await this.flush(); }
  start(): void { this.#hourly = setInterval(() => void this.tick(), HOUR); this.#hourly.unref(); void this.tick(); }
  async stop(): Promise<void> { clearInterval(this.#hourly); clearTimeout(this.#soon); this.#soon = undefined; await this.flush(); }

  async open(): Promise<number> { return (await this.#o.db.selectFrom('problem').select(sql<number>`count(*)`.as('n')).where('fixed_at', 'is', null).executeTakeFirstOrThrow()).n; }
  async view(filter: ProblemFilter, timeZone: string): Promise<ProblemsView> {
    let query = this.#o.db.selectFrom('problem').select(['id', 'kind', 'title', 'detail', 'times', 'first_at', 'last_at', 'fixed_at']);
    if (filter.kind) query = query.where('kind', 'in', filter.kind);
    if (filter.show !== 'all') query = query.where('fixed_at', filter.show === 'fixed' ? 'is not' : 'is', null);
    if (filter.from) query = query.where('last_at', '>=', startOfDay(filter.from, timeZone));
    if (filter.to) query = query.where('first_at', '<', startOfDay(filter.to, timeZone, 1));
    const rows = await query.orderBy('last_at', 'desc').orderBy('id', 'desc').execute(), { channel } = this.#o;
    return {
      problems: rows.map(({ first_at, last_at, fixed_at, ...r }) => ({ ...r, firstAt: first_at.toISOString(), lastAt: last_at.toISOString(), fixedAt: fixed_at?.toISOString() ?? null })),
      open: await this.open(), alerts: { to: channel?.url.hostname ?? null, lastAt: this.#last.at, error: this.#last.error },
    };
  }
}

export const markFixed = (db: Db, actor: Actor, id: number) => db.transaction().execute(async (tx) => {
  const row = await tx.selectFrom('problem').select(['title', 'fixed_at']).where('id', '=', id).executeTakeFirst();
  if (!row) throw notFound('problem');
  if (row.fixed_at) return;
  await tx.updateTable('problem').set({ fixed_at: new Date() }).where('id', '=', id).execute();
  await audit(tx, actor, { record: 'problem', recordId: String(id), label: row.title, action: 'mark as fixed' });
});
/** An error can quote what someone typed, so the technical detail goes wherever a name being erased appears. */
export const forgetInProblems = (tx: Tx, name: string) => tx.updateTable('problem').set({ detail: '' }).where(sql<boolean>`instr(fold(detail), fold(${name})) > 0`).execute();
