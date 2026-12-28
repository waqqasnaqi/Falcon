import type { z } from 'zod';
import { newTeam, roleFields, type CatalogueView, type roleCapabilities } from '@falcon/shared';
import { applyChanges, outOfDate, type Changes } from '../../changes.ts';
import type { Db, Tx } from '../../db.ts';
import { invalid, notFound } from '../../errors.ts';
import type { Actor } from '../audit/index.ts';
import { capabilityNames, capabilityToGive, getCapabilities, getUnits, getWorkerTypes } from '../people/index.ts';
import { changePlan, insertAll, type Entry } from './core.ts';

export async function insertRole(tx: Tx, planId: string, input: z.output<typeof roleFields>): Promise<Entry> {
  const capability = await capabilityToGive(tx, input.capabilityId);
  const { id } = await tx.insertInto('role').values({ plan_id: planId, name: input.name, grade: input.grade, type_id: input.typeId, capability_id: input.capabilityId }).returning('id').executeTakeFirstOrThrow();
  return { record: 'role', recordId: id, label: input.name, action: 'create', changes: { grade: input.grade, ...(capability && { capability }) } };
}
async function findRole(tx: Tx, planId: string, id: string) {
  const row = await tx.selectFrom('role').selectAll().where('plan_id', '=', planId).where('id', '=', id).executeTakeFirst();
  if (!row) throw notFound('role');
  return row;
}
export const getRoleName = async (tx: Tx, planId: string, id: string) => (await findRole(tx, planId, id)).name;

export const updateRole = (db: Db, actor: Actor, planId: string, id: string, changes: Changes<string>) => changePlan(db, actor, planId, async (tx) => {
  const row = await findRole(tx, planId, id);
  const { next, changed, log } = applyChanges(roleFields, { name: row.name, grade: row.grade, typeId: row.type_id, capabilityId: row.capability_id }, changes);
  if (!changed.length) return { entries: [], result: undefined };
  await tx.updateTable('role').set({ name: next.name, grade: next.grade, type_id: next.typeId, capability_id: next.capabilityId }).where('id', '=', id).execute();
  if (log.typeId) {
    const types = new Map((await getWorkerTypes(tx)).map((t) => [t.id, t.name]));
    log.type = { from: types.get(row.type_id), to: types.get(next.typeId) };
    delete log.typeId;
  }
  if (log.capabilityId) {
    log.capability = { from: (await capabilityNames(tx)).get(row.capability_id ?? '') ?? null, to: await capabilityToGive(tx, next.capabilityId) };
    delete log.capabilityId;
  }
  return { entries: [{ record: 'role', recordId: id, label: next.name, action: 'change', changes: log }], result: undefined };
});
/** Sets the capability of several roles at once, or of none if someone else changed one. */
export const setRoleCapabilities = (db: Db, actor: Actor, planId: string, { roles }: z.output<typeof roleCapabilities>) => changePlan(db, actor, planId, async (tx) => {
  const names = await capabilityNames(tx), rows = await Promise.all(roles.map(async (r) => ({ ...r, row: await findRole(tx, planId, r.id) })));
  const newer = rows.filter(({ row, from, to }) => row.capability_id !== from && row.capability_id !== to);
  if (newer.length) throw outOfDate(newer.map(({ row }) => `the capability of ${row.name}`));
  const changing = rows.filter(({ row, to }) => row.capability_id !== to);
  for (const { id, to } of changing) { await capabilityToGive(tx, to); await tx.updateTable('role').set({ capability_id: to }).where('id', '=', id).execute(); }
  return { entries: changing.map(({ id, row, to }): Entry => ({ record: 'role', recordId: id, label: row.name, action: 'change', changes: { capability: { from: names.get(row.capability_id ?? '') ?? null, to: names.get(to ?? '') ?? null } } })), result: undefined };
});
export const deleteRole = (db: Db, actor: Actor, planId: string, id: string) => changePlan(db, actor, planId, async (tx) => {
  const role = await findRole(tx, planId, id);
  const teams = await tx.selectFrom('delivery_team_role as tr').innerJoin('delivery_team as t', 't.id', 'tr.team_id').select('t.name').where('tr.role_id', '=', id).orderBy('t.name', (o) => o.collate('nocase').asc()).execute();
  if (teams.length) throw invalid(`${role.name} is used by ${teams.map((t) => t.name).join(', ')}. Remove it from there first.`);
  await tx.deleteFrom('role').where('id', '=', id).execute();
  return { entries: [{ record: 'role', recordId: id, label: role.name, action: 'delete' }], result: undefined };
});

const teamRoles = (planId: string, id: string, roles: { roleId: string; quantity: number }[]) => roles.map((r) => ({ plan_id: planId, team_id: id, role_id: r.roleId, quantity: r.quantity }));
async function mustBeTeam(tx: Tx, id: string | null): Promise<string | null> {
  if (!id) return null;
  const unit = (await getUnits(tx)).find((u) => u.id === id && u.kind === 'team');
  if (!unit) throw notFound('organisation team');
  return unit.name;
}
/** The delivery teams that count on an organisation team, in words. */
export async function teamUsing(db: Db | Tx, unitId: string): Promise<string | undefined> {
  const t = await db.selectFrom('delivery_team').innerJoin('plan', 'plan.id', 'delivery_team.plan_id').select(['delivery_team.name', 'plan.name as plan']).where('organisation_team_id', '=', unitId).executeTakeFirst();
  return t && `linked to ${t.name} in ${t.plan}. Remove the link there first.`;
}
export const createTeam = (db: Db, actor: Actor, planId: string, input: z.output<typeof newTeam>) => changePlan(db, actor, planId, async (tx) => {
  const { id } = await tx.insertInto('delivery_team').values({ plan_id: planId, name: input.name, organisation_team_id: input.organisationTeamId }).returning('id').executeTakeFirstOrThrow();
  await mustBeTeam(tx, input.organisationTeamId);
  await insertAll(tx, 'delivery_team_role', teamRoles(planId, id, input.roles));
  return { entries: [{ record: 'delivery team', recordId: id, label: input.name, action: 'create' }], result: id };
});

type TeamRole = { roleId: string; quantity: string | number };
/** Same order and number format on both sides, so only a real difference counts as a change. */
const tidy = (roles: TeamRole[]) => roles.map((r) => ({ roleId: r.roleId, quantity: Number(r.quantity) })).sort((a, b) => a.roleId.localeCompare(b.roleId));
export const updateTeam = (db: Db, actor: Actor, planId: string, id: string, changes: Changes<string>) => changePlan(db, actor, planId, async (tx) => {
  const team = await tx.selectFrom('delivery_team').select(['name', 'organisation_team_id']).where('plan_id', '=', planId).where('id', '=', id).executeTakeFirst();
  if (!team) throw notFound('team');
  const roles = await tx.selectFrom('delivery_team_role').select(['role_id as roleId', 'quantity']).where('team_id', '=', id).execute();
  if (changes.roles) {
    if (![changes.roles.from, changes.roles.to].every(Array.isArray)) throw invalid('Choose the roles in this team');
    changes = { ...changes, roles: { from: tidy(changes.roles.from as TeamRole[]), to: tidy(changes.roles.to as TeamRole[]) } };
  }
  const { next, changed } = applyChanges(newTeam, { name: team.name, roles: tidy(roles), organisationTeamId: team.organisation_team_id }, changes);
  if (!changed.length) return { entries: [], result: undefined };
  await tx.updateTable('delivery_team').set({ name: next.name, organisation_team_id: next.organisationTeamId }).where('id', '=', id).execute();
  const names = new Map((await tx.selectFrom('role').select(['id', 'name']).where('plan_id', '=', planId).execute()).map((r) => [r.id, r.name]));
  const organisationTeam = changed.includes('organisationTeamId') && { from: await mustBeTeam(tx, team.organisation_team_id), to: await mustBeTeam(tx, next.organisationTeamId) };
  const inWords = (list: TeamRole[]) => list.map((r) => `${Number(r.quantity)} × ${names.get(r.roleId)}`).sort().join(', ');
  if (changed.includes('roles')) {
    await tx.deleteFrom('delivery_team_role').where('team_id', '=', id).execute();
    await insertAll(tx, 'delivery_team_role', teamRoles(planId, id, next.roles));
  }
  return { entries: [{ record: 'delivery team', recordId: id, label: next.name, action: 'change', changes: {
    ...(changed.includes('name') && { name: { from: team.name, to: next.name } }), ...(organisationTeam && { organisationTeam }), ...(changed.includes('roles') && { roles: { from: inWords(roles), to: inWords(next.roles) } }) } }], result: undefined };
});
export const deleteTeam = (db: Db, actor: Actor, planId: string, id: string) => changePlan(db, actor, planId, async (tx) => {
  const lines = await tx.selectFrom('line_team as lt').innerJoin('project_line as l', 'l.id', 'lt.line_id').select(['l.name', 'l.archived']).where('lt.plan_id', '=', planId).where('lt.team_id', '=', id).orderBy('l.name', (o) => o.collate('nocase').asc()).execute();
  if (lines.length) {
    const names = lines.slice(0, 3).map((l) => l.name + (l.archived ? ' (archived)' : '')).join(', ');
    throw invalid(`This team is assigned to ${names}${lines.length > 3 ? ` and ${lines.length - 3} more` : ''}. Remove it from there first.`);
  }
  const team = await tx.deleteFrom('delivery_team').where('plan_id', '=', planId).where('id', '=', id).returning('name').executeTakeFirst();
  if (!team) throw notFound('team');
  return { entries: [{ record: 'delivery team', recordId: id, label: team.name, action: 'delete' }], result: undefined };
});

export async function getCatalogue(db: Db | Tx, planId: string): Promise<Omit<CatalogueView, 'plan' | 'exchange' | 'organisationTeams' | 'shown'>> {
  const [roleTypes, capabilities, roles, teams, members] = await Promise.all([
    getWorkerTypes(db),
    getCapabilities(db),
    db.selectFrom('role').select(['id', 'name', 'grade', 'type_id as typeId', 'capability_id as capabilityId']).where('plan_id', '=', planId).orderBy('name', (o) => o.collate('nocase').asc()).orderBy('grade').execute(),
    db.selectFrom('delivery_team').select(['id', 'name', 'organisation_team_id as organisationTeamId']).where('plan_id', '=', planId).orderBy('name', (o) => o.collate('nocase').asc()).execute(),
    db.selectFrom('delivery_team_role as tr').innerJoin('role', 'role.id', 'tr.role_id').select(['team_id', 'role_id as roleId', 'role.name as roleName', 'quantity']).where('tr.plan_id', '=', planId).orderBy('role.name', (o) => o.collate('nocase').asc()).execute(),
  ]);
  const types = new Map(roleTypes.map((t) => [t.id, t.name])), work = new Map(capabilities.map((c) => [c.id, c.name]));
  return { roleTypes, capabilities, roles: roles.map((r) => ({ ...r, type: types.get(r.typeId)!, capability: work.get(r.capabilityId ?? '') ?? '' })), teams: teams.map((t) => ({ ...t, roles: members.filter((r) => r.team_id === t.id).map(({ team_id: _, ...r }) => r) })) };
}
