import { sql } from 'kysely';
import type { z } from 'zod';
import { lineFields, newLine, newLineTeam, newPlan, newRole, newTeam, type CatalogueView, type LineField, type LineFilter, type PlanSummary } from '@falcon/shared';
import type { Db, Tx } from '../../db.ts';
import { AppError, invalid, notFound, parse } from '../../errors.ts';
import { audit, type Actor, type Change } from '../audit/index.ts';

export interface PlanRow { id: string; name: string; currency: string; startDate: string; endDate: string; hoursPerDay: string; weekend: number[] }
type Entry = Omit<Change, 'planId'>;
type Check = (tx: Tx, planId: string) => Promise<void>;

const checks: Check[] = [];
/** Lets another module refuse a plan change before it is saved, for example when it cannot be costed. */
export const beforePlanSave = (check: Check) => { if (!checks.includes(check)) checks.push(check); };

/** Every plan change goes through here: lock, change, check, audit and new revision, all or nothing. */
export function changePlan<T>(db: Db, actor: Actor, planId: string, work: (tx: Tx, plan: PlanRow) => Promise<{ entries: Entry[]; result: T }>): Promise<T> {
  return db.transaction().execute(async (tx) => {
    const row = await tx.selectFrom('plan').selectAll().where('id', '=', planId).forUpdate().executeTakeFirst();
    if (!row) throw notFound('plan');
    const { entries, result } = await work(tx, { id: row.id, name: row.name, currency: row.currency, startDate: row.start_date, endDate: row.end_date, hoursPerDay: row.hours_per_day, weekend: row.weekend });
    if (entries.length) {
      for (const check of checks) await check(tx, planId);
      await tx.updateTable('plan').set({ revision: sql`revision + 1` }).where('id', '=', planId).execute();
      await audit(tx, actor, ...entries.map((e) => ({ ...e, planId })));
    }
    return result;
  });
}

const summaries = (db: Db | Tx) => db.selectFrom('plan').select((eb) => [
  'id', 'name', 'currency', 'start_date as startDate', 'end_date as endDate', 'status', 'committed', 'revision',
  eb.selectFrom('project_line').whereRef('plan_id', '=', 'plan.id').where('archived', '=', false).select(sql<number>`count(*)::int`.as('n')).as('lineCount'),
]);
export const listPlans = (db: Db): Promise<PlanSummary[]> => summaries(db).orderBy('created_at', 'desc').execute() as Promise<PlanSummary[]>;
export async function getPlan(db: Db | Tx, id: string): Promise<PlanSummary> {
  const plan = await summaries(db).where('id', '=', id).executeTakeFirst();
  if (!plan) throw notFound('plan');
  return plan as PlanSummary;
}

export function createPlan(db: Db, actor: Actor, input: z.output<typeof newPlan>, prepare: (tx: Tx, planId: string, currency: string) => Promise<void>): Promise<string> {
  return db.transaction().execute(async (tx) => {
    const { id } = await tx.insertInto('plan').values({ name: input.name, currency: input.currency, start_date: input.startDate, end_date: input.endDate }).returning('id').executeTakeFirstOrThrow();
    await tx.insertInto('role_type').values(['FTE', 'Flexi', 'Contract'].map((name) => ({ plan_id: id, name }))).execute();
    await prepare(tx, id, input.currency);
    await audit(tx, actor, { record: 'plan', recordId: id, planId: id, action: 'create', changes: input });
    return id;
  });
}

function insidePlan(plan: PlanRow, line: { startDate: string; endDate: string }): void {
  if (line.startDate > line.endDate) throw invalid('The end date must be on or after the start date', { endDate: 'Before the start date' });
  if (line.startDate < plan.startDate) throw invalid(`The plan starts on ${plan.startDate}`, { startDate: 'Before the plan starts' });
  if (line.endDate > plan.endDate) throw invalid(`The plan ends on ${plan.endDate}`, { endDate: 'After the plan ends' });
}

export const createLine = (db: Db, actor: Actor, planId: string, input: z.output<typeof newLine>) => changePlan(db, actor, planId, async (tx, plan) => {
  insidePlan(plan, input);
  const { id } = await tx.insertInto('project_line').values({ plan_id: planId, name: input.name, workstream: input.workstream, start_date: input.startDate, end_date: input.endDate, status: input.status, description: input.description }).returning('id').executeTakeFirstOrThrow();
  return { entries: [{ record: 'project line', recordId: id, action: 'create', changes: input }], result: id };
});

const COLUMN = { name: 'name', workstream: 'workstream', startDate: 'start_date', endDate: 'end_date', status: 'status', description: 'description' } as const satisfies Record<LineField, string>;

/** Saves only the fields sent. A field someone else has changed since it was loaded is a conflict; other fields are not. */
export const updateLine = (db: Db, actor: Actor, planId: string, lineId: string, changes: Partial<Record<LineField, { from: string; to: string }>>) => changePlan(db, actor, planId, async (tx, plan) => {
  const row = await tx.selectFrom('project_line').selectAll().where('plan_id', '=', planId).where('id', '=', lineId).executeTakeFirst();
  if (!row) throw notFound('line');
  const saved = Object.fromEntries(Object.entries(COLUMN).map(([f, c]) => [f, row[c]])) as Record<LineField, string>;
  const wanted = Object.entries(changes) as [LineField, { from: string; to: string }][];
  const conflicts = wanted.filter(([f, c]) => saved[f] !== c.from && saved[f] !== c.to).map(([field, c]) => ({ field, yours: c.to, saved: saved[field] }));
  if (conflicts.length) throw new AppError(409, { code: 'conflict', message: 'Someone else changed this while you were editing', conflicts });

  const next = parse(lineFields, { ...saved, ...Object.fromEntries(wanted.map(([f, c]) => [f, c.to])) });
  insidePlan(plan, next);
  const changed = (Object.keys(COLUMN) as LineField[]).filter((f) => next[f] !== saved[f]);
  if (!changed.length) return { entries: [], result: undefined };
  await tx.updateTable('project_line').set(Object.fromEntries(changed.map((f) => [COLUMN[f], next[f]]))).where('id', '=', lineId).execute();
  return { entries: [{ record: 'project line', recordId: lineId, action: 'change', changes: Object.fromEntries(changed.map((f) => [f, { from: saved[f], to: next[f] }])) }], result: undefined };
});

export const deleteLine = (db: Db, actor: Actor, planId: string, lineId: string) => changePlan(db, actor, planId, async (tx) => {
  const row = await tx.deleteFrom('project_line').where('plan_id', '=', planId).where('id', '=', lineId).returning(['name', 'workstream']).executeTakeFirst();
  if (!row) throw notFound('line');
  return { entries: [{ record: 'project line', recordId: lineId, action: 'delete', changes: row }], result: undefined };
});

export const assignTeam = (db: Db, actor: Actor, planId: string, lineId: string, input: z.output<typeof newLineTeam>) => changePlan(db, actor, planId, async (tx) => {
  const { id } = await tx.insertInto('line_team').values({ plan_id: planId, line_id: lineId, team_id: input.teamId, allocation: input.allocation }).returning('id').executeTakeFirstOrThrow();
  return { entries: [{ record: 'team assignment', recordId: id, action: 'create', changes: { lineId, ...input } }], result: id };
});
export const unassignTeam = (db: Db, actor: Actor, planId: string, id: string) => changePlan(db, actor, planId, async (tx) => {
  const row = await tx.deleteFrom('line_team').where('plan_id', '=', planId).where('id', '=', id).returning(['line_id as lineId', 'team_id as teamId', 'allocation']).executeTakeFirst();
  if (!row) throw notFound('assignment');
  return { entries: [{ record: 'team assignment', recordId: id, action: 'delete', changes: row }], result: undefined };
});

export async function insertRole(tx: Tx, planId: string, input: Omit<z.output<typeof newRole>, 'rate'>): Promise<Entry> {
  const { id } = await tx.insertInto('role').values({ plan_id: planId, name: input.name, grade: input.grade, type_id: input.typeId }).returning('id').executeTakeFirstOrThrow();
  return { record: 'role', recordId: id, action: 'create', changes: input };
}
export const createTeam = (db: Db, actor: Actor, planId: string, input: z.output<typeof newTeam>) => changePlan(db, actor, planId, async (tx) => {
  const { id } = await tx.insertInto('delivery_team').values({ plan_id: planId, name: input.name }).returning('id').executeTakeFirstOrThrow();
  await tx.insertInto('delivery_team_role').values(input.roles.map((r) => ({ plan_id: planId, team_id: id, role_id: r.roleId, quantity: r.quantity }))).execute();
  return { entries: [{ record: 'delivery team', recordId: id, action: 'create', changes: input }], result: id };
});

export async function getCatalogue(db: Db | Tx, planId: string): Promise<Omit<CatalogueView, 'plan'>> {
  const [roleTypes, roles, teams, teamRoles] = await Promise.all([
    db.selectFrom('role_type').select(['id', 'name']).where('plan_id', '=', planId).orderBy('name').execute(),
    db.selectFrom('role').innerJoin('role_type', 'role_type.id', 'role.type_id').select(['role.id', 'role.name', 'grade', 'role_type.name as type']).where('role.plan_id', '=', planId).orderBy('role.name').orderBy('grade').execute(),
    db.selectFrom('delivery_team').select(['id', 'name']).where('plan_id', '=', planId).orderBy('name').execute(),
    db.selectFrom('delivery_team_role as tr').innerJoin('role', 'role.id', 'tr.role_id').select(['team_id', 'role_id as roleId', 'role.name as roleName', 'quantity']).where('tr.plan_id', '=', planId).orderBy('role.name').execute(),
  ]);
  return { roleTypes, roles, teams: teams.map((t) => ({ ...t, roles: teamRoles.filter((r) => r.team_id === t.id).map(({ team_id: _, ...r }) => r) })) };
}

/** Lines overlapping the dates and matching the filter, each with its team assignments. */
export async function getLines(db: Db | Tx, planId: string, filter: LineFilter = {}) {
  let query = db.selectFrom('project_line').select(['id', 'name', 'workstream', 'start_date as startDate', 'end_date as endDate', 'status', 'description', 'archived']).where('plan_id', '=', planId);
  if (filter.workstream) query = query.where('workstream', '=', filter.workstream);
  if (filter.status) query = query.where('status', '=', filter.status);
  if (filter.from) query = query.where('end_date', '>=', filter.from);
  if (filter.to) query = query.where('start_date', '<=', filter.to);
  if (filter.q) query = query.where(sql<boolean>`strpos(lower(name || ' ' || workstream || ' ' || description), lower(${filter.q})) > 0`);
  const [lines, teams] = await Promise.all([
    query.orderBy('workstream').orderBy('start_date').orderBy('name').execute(),
    db.selectFrom('line_team as lt').innerJoin('delivery_team as t', 't.id', 'lt.team_id').select(['lt.id', 'line_id', 'team_id as teamId', 't.name as teamName', 'allocation', 'cost_excluded as costExcluded']).where('lt.plan_id', '=', planId).orderBy('t.name').execute(),
  ]);
  const byLine = Map.groupBy(teams, (t) => t.line_id);
  return lines.map((l) => ({ ...l, teams: (byLine.get(l.id) ?? []).map(({ line_id: _, ...t }) => t) }));
}
export const getWorkstreams = async (db: Db | Tx, planId: string) =>
  (await db.selectFrom('project_line').select('workstream').distinct().where('plan_id', '=', planId).orderBy('workstream').execute()).map((r) => r.workstream);

export async function getPlanCalendar(db: Db | Tx, planId: string) {
  const plan = await db.selectFrom('plan').select(['currency', 'hours_per_day', 'weekend']).where('id', '=', planId).executeTakeFirst();
  if (!plan) throw notFound('plan');
  const holidays = await db.selectFrom('plan_holiday').select('date').where('plan_id', '=', planId).execute();
  return { currency: plan.currency, hoursPerDay: plan.hours_per_day, weekend: plan.weekend, holidays: holidays.map((h) => h.date) };
}
