import type { z } from 'zod';
import { dependencyFields, type DependencyView, type MovedLine, type lineDates, type lineMove, type newDependency } from '@falcon/shared';
import { applyChanges, outOfDate, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { changePlan, type Entry, type PlanRow } from './core.ts';

const DAY = 86_400_000;
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY;

interface LineRow { id: string; name: string; start_date: string; end_date: string; status: string; archived: boolean }
interface Link { id: string; line_id: string; after_id: string; gap_days: number }
/** Work that has begun, ended or been dropped no longer waits for anything. */
const waits = (l: LineRow) => !l.archived && !['In Progress', 'Complete', 'Cancelled'].includes(l.status);
const counts = (l: LineRow) => !l.archived && l.status !== 'Cancelled';
const earliest = (after: LineRow, gap: number) => addDays(after.end_date, 1 + gap);
const isEarly = (line: LineRow, after: LineRow, gap: number) => waits(line) && counts(after) && line.start_date < earliest(after, gap);

async function read(tx: Db | Tx, planId: string) {
  const [lines, links] = await Promise.all([
    tx.selectFrom('project_line').select(['id', 'name', 'start_date', 'end_date', 'status', 'archived']).where('plan_id', '=', planId).execute(),
    tx.selectFrom('line_dependency').select(['id', 'line_id', 'after_id', 'gap_days']).where('plan_id', '=', planId).execute(),
  ]);
  return { lines: new Map(lines.map((l) => [l.id, l])), links };
}

/** What each line starts after, and what starts after it, by line. */
export async function getDependencies(tx: Db | Tx, planId: string): Promise<{ after: Map<string, DependencyView[]>; before: Map<string, DependencyView[]> }> {
  const { lines, links } = await read(tx, planId);
  const view = (l: Link, other: string): DependencyView => { const o = lines.get(other)!; return { id: l.id, lineId: other, name: o.name, archived: o.archived, gapDays: l.gap_days, early: isEarly(lines.get(l.line_id)!, lines.get(l.after_id)!, l.gap_days) }; };
  const by = (key: 'line_id' | 'after_id', other: 'line_id' | 'after_id') => new Map([...Map.groupBy(links, (l) => l[key])].map(([id, ls]) => [id, ls.map((l) => view(l, l[other])).sort((a, b) => a.name.localeCompare(b.name))]));
  return { after: by('line_id', 'after_id'), before: by('after_id', 'line_id') };
}

/** From `from` along the links to `to`, or nothing. */
function route(links: Link[], from: string, to: string): string[] | undefined {
  const next = Map.groupBy(links, (l) => l.after_id), seen = new Set([from]), waiting = [[from]];
  for (let path = waiting.shift(); path; path = waiting.shift()) {
    if (path.at(-1) === to) return path;
    for (const { line_id: id } of next.get(path.at(-1)!) ?? []) if (!seen.has(id)) { seen.add(id); waiting.push([...path, id]); }
  }
  return undefined;
}

export const createDependency = (db: Db, actor: Actor, planId: string, { lineId, afterId, gapDays }: z.output<typeof newDependency>) => changePlan(db, actor, planId, async (tx) => {
  const { lines, links } = await read(tx, planId), [line, after] = [lines.get(lineId), lines.get(afterId)];
  if (!line || !after) throw notFound('line');
  if (lineId === afterId) throw invalid('A line cannot start after itself');
  if (links.some((l) => l.line_id === lineId && l.after_id === afterId)) throw invalid(`${line.name} already starts after ${after.name}`);
  const loop = route(links, lineId, afterId);
  if (loop) throw invalid(loop.length === 2 ? `${after.name} already starts after ${line.name}, so this would go round in a circle` : `This would go round in a circle: ${loop.map((id) => lines.get(id)!.name).join(', then ')}`);
  const { id } = await tx.insertInto('line_dependency').values({ plan_id: planId, line_id: lineId, after_id: afterId, gap_days: gapDays }).returning('id').executeTakeFirstOrThrow();
  return { entries: [{ record: 'dependency', recordId: id, label: `${line.name} after ${after.name}`, action: 'create', changes: { ...(gapDays && { gapDays }) } }], result: { id, early: isEarly(line, after, gapDays) } };
});

async function find(tx: Tx, planId: string, id: string) {
  const { lines, links } = await read(tx, planId), link = links.find((l) => l.id === id);
  if (!link) throw notFound('dependency');
  return { link, line: lines.get(link.line_id)!, after: lines.get(link.after_id)!, label: `${lines.get(link.line_id)!.name} after ${lines.get(link.after_id)!.name}` };
}
export const updateDependency = (db: Db, actor: Actor, planId: string, id: string, changes: Changes<string>) => changePlan(db, actor, planId, async (tx) => {
  const { link, line, after, label } = await find(tx, planId, id);
  // The field sends text and the page shows a number.
  const plain = (v: unknown) => (typeof v === 'string' && /^-?\d+$/.test(v.trim()) ? Number(v) : v), c = changes.gapDays;
  const { next, changed, log } = applyChanges(dependencyFields, { gapDays: link.gap_days }, c ? { gapDays: { from: plain(c.from), to: plain(c.to) } } : {});
  const result = { early: isEarly(line, after, next.gapDays) };
  if (!changed.length) return { entries: [], result };
  await tx.updateTable('line_dependency').set({ gap_days: next.gapDays }).where('id', '=', id).execute();
  return { entries: [{ record: 'dependency', recordId: id, label, action: 'change', changes: log }], result };
});
export const deleteDependency = (db: Db, actor: Actor, planId: string, id: string) => changePlan(db, actor, planId, async (tx) => {
  const { label } = await find(tx, planId, id);
  await tx.deleteFrom('line_dependency').where('id', '=', id).execute();
  return { entries: [{ record: 'dependency', recordId: id, label, action: 'delete' }], result: undefined };
});

/** The line, then everything after it, each once all it waits for has come. */
function inOrder(links: Link[], from: string): string[] {
  const next = Map.groupBy(links, (l) => l.after_id), seen = new Set<string>(), order: string[] = [];
  // Kept as a list rather than a recursion, so a very long chain cannot run out of room.
  const stack = [{ id: from, done: false }];
  while (stack.length) {
    const { id, done } = stack.pop()!;
    if (done) { order.push(id); continue; }
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push({ id, done: true }, ...(next.get(id) ?? []).map((l) => ({ id: l.line_id, done: false })));
  }
  return order.reverse();
}

const datesOf = (l: LineRow) => ({ startDate: l.start_date, endDate: l.end_date });
/**
 * What moving a line would do, without doing it. Without dates, it moves just late enough for the work it follows.
 * Lines after it move later by just enough: each keeps its length, and nothing moves earlier. `blocked` says why they cannot.
 */
export async function planMove(tx: Db | Tx, plan: { id: string; startDate: string; endDate: string }, lineId: string, to?: { startDate: string; endDate: string }): Promise<{ line: MovedLine; following: MovedLine[]; blocked?: string }> {
  const { lines, links } = await read(tx, plan.id), waitsFor = Map.groupBy(links, (l) => l.line_id);
  const chosen = lines.get(lineId);
  if (!chosen) throw notFound('line');
  const needed = (line: LineRow) => (waitsFor.get(line.id) ?? []).filter((l) => isEarly(line, lines.get(l.after_id)!, l.gap_days)).map((l) => earliest(lines.get(l.after_id)!, l.gap_days)).sort().at(-1);
  const shift = (line: LineRow): MovedLine | undefined => { const startDate = needed(line); return startDate === undefined ? undefined : { id: line.id, name: line.name, from: datesOf(line), to: { startDate, endDate: addDays(line.end_date, daysBetween(line.start_date, startDate)) } }; };
  const apply = (m: MovedLine) => lines.set(m.id, { ...lines.get(m.id)!, start_date: m.to.startDate, end_date: m.to.endDate });
  const line = to ? { id: lineId, name: chosen.name, from: datesOf(chosen), to } : shift(chosen) ?? { id: lineId, name: chosen.name, from: datesOf(chosen), to: datesOf(chosen) };
  const outside = whyOutside(plan, line);
  if (outside) throw invalid(outside, { [line.to.endDate > plan.endDate ? 'endDate' : 'startDate']: 'Outside the plan' });
  apply(line);
  const following: MovedLine[] = [];
  for (const id of inOrder(links, lineId).slice(1)) { const m = shift(lines.get(id)!); if (m) { following.push(m); apply(m); } }
  const blocked = following.map((m) => whyOutside(plan, m)).find(Boolean);
  return { line, following, ...(blocked && { blocked }) };
}
const whyOutside = (plan: { startDate: string; endDate: string }, { name, to }: MovedLine) =>
  (to.startDate < plan.startDate ? `${name} would start on ${to.startDate}, before the plan starts on ${plan.startDate}` : to.endDate > plan.endDate ? `${name} would end on ${to.endDate}, after the plan ends on ${plan.endDate}` : undefined);

async function save(tx: Tx, plan: PlanRow, moves: MovedLine[]): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (const m of moves) {
    const changed = (['startDate', 'endDate'] as const).filter((k) => m.from[k] !== m.to[k]);
    if (!changed.length) continue;
    const outside = whyOutside(plan, m);
    if (outside) throw invalid(`${outside}. Nothing was moved.`);
    await tx.updateTable('project_line').set({ start_date: m.to.startDate, end_date: m.to.endDate }).where('id', '=', m.id).execute();
    entries.push({ record: 'project line', recordId: m.id, label: m.name, action: 'change', changes: Object.fromEntries(changed.map((k) => [k, { from: m.from[k], to: m.to[k] }])) });
  }
  return entries;
}
/** `expected` is every line the person was shown moving. If the plan has changed so that others would move, nothing does. */
export const moveLine = (db: Db, actor: Actor, planId: string, lineId: string, { from, to, following: expected }: z.output<typeof lineMove>) => changePlan(db, actor, planId, async (tx, plan) => {
  const { line, following } = await planMove(tx, plan, lineId, to);
  if (line.from.startDate !== from.startDate || line.from.endDate !== from.endDate) throw outOfDate([line.name]);
  const same = (a: MovedLine[], b: typeof expected) => JSON.stringify(a.map((m) => [m.id, m.to.startDate, m.to.endDate]).sort()) === JSON.stringify(b!.map((m) => [m.id, m.to.startDate, m.to.endDate]).sort());
  if (expected && !same(following, expected)) throw outOfDate(['the lines after it']);
  const moved = [line, ...(expected ? following : [])];
  return { entries: await save(tx, plan, moved), result: moved };
});

/** Gives lines the dates sent, all or none. Used to undo a move. */
export const setLineDates = (db: Db, actor: Actor, planId: string, wanted: z.output<typeof lineDates>['lines']) => changePlan(db, actor, planId, async (tx, plan) => {
  const { lines } = await read(tx, planId);
  if (wanted.some((w) => !lines.has(w.id))) throw notFound('line');
  const newer = wanted.filter((w) => { const l = lines.get(w.id)!; return l.start_date !== w.from.startDate || l.end_date !== w.from.endDate; });
  if (newer.length) throw outOfDate(newer.map((w) => lines.get(w.id)!.name));
  return { entries: await save(tx, plan, wanted.map((w) => ({ ...w, name: lines.get(w.id)!.name }))), result: undefined };
});

/** A backup can be edited by hand, so a restore checks that no plan's lines wait for each other in a circle. */
export async function checkDependencies(tx: Tx): Promise<void> {
  const links = await tx.selectFrom('line_dependency').select(['id', 'line_id', 'after_id', 'gap_days']).execute();
  const left = new Map([...Map.groupBy(links, (l) => l.line_id)].map(([id, ls]) => [id, ls.length])), next = Map.groupBy(links, (l) => l.after_id);
  const free = [...new Set(links.map((l) => l.after_id))].filter((id) => !left.has(id));
  for (let id = free.pop(); id; id = free.pop()) for (const l of next.get(id) ?? []) { const n = left.get(l.line_id)! - 1; if (n) left.set(l.line_id, n); else { left.delete(l.line_id); free.push(l.line_id); } }
  if (!left.size) return;
  const { name } = await tx.selectFrom('project_line').select('name').where('id', 'in', [...left.keys()].slice(0, 500)).orderBy('name').executeTakeFirstOrThrow();
  throw invalid(`Dependencies: ${name} waits for work that waits for it in turn`);
}
