import { copyFileSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { sql } from 'kysely';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { connect } from '../src/db.ts';
import { MIGRATIONS, PASSWORD, referencePlan, start, type Client } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>, typeId: string;
const ok = async (r: ReturnType<Client>) => { const x = await r; expect(x.body?.message).toBeUndefined(); return x.body; };
const person = async (name: string, extra: object = {}) => (await ok(s.admin('POST', '/api/people', { name, typeId, confirmed: true, ...extra }))).id as string;
const leaveCompany = (id: string) => ok(s.admin('PATCH', `/api/people/${id}`, { changes: { active: { from: true, to: false }, endDate: { from: null, to: '2027-12-31' } } }));
beforeEach(async () => { s = await start(); typeId = (await ok(s.admin('GET', '/api/people'))).types[0].id; });
afterEach(() => s.close());
/** Every word Falcon holds, from every table. */
const everything = async () => {
  const { rows } = await sql<{ name: string }>`select name from sqlite_schema where type = 'table' and name not like 'sqlite_%'`.execute(s.db);
  return JSON.stringify(await Promise.all(rows.map(async (t) => (await sql`select * from ${sql.table(t.name)}`.execute(s.db)).rows)));
};

it('deletes someone added by mistake, but nobody a plan, login, capacity or saved version refers to', async () => {
  const p = await referencePlan(s.admin), spare = await person('Added Twice');
  const { id: unit } = await ok(s.admin('POST', '/api/organisation/units', { kind: 'team', name: 'Cards', parentId: null }));
  await ok(s.admin('POST', '/api/organisation/placements', { people: [{ id: spare, teams: [] }], startDate: '2027-01-01', teams: [{ teamId: unit, share: 100 }] }));
  expect((await (await s.member('Plan managers'))('DELETE', `/api/people/${spare}`)).status).toBe(403);
  await ok(s.admin('DELETE', `/api/people/${spare}`));
  expect((await ok(s.admin('GET', '/api/people'))).people).toEqual([]);
  expect((await s.admin('DELETE', `/api/people/${spare}`)).status).toBe(404);

  const id = await person('Lina Aziz'), refused = async (why: RegExp) => { const x = await s.admin('DELETE', `/api/people/${id}`); expect([x.status, x.body.message]).toEqual([422, expect.stringMatching(why)]); };
  const { id: work } = await ok(s.admin('POST', `/api/plans/${p.plan}/resourcing`, { personId: id, teamId: p.team, roleId: p.dev, startDate: '2027-04-01', endDate: '2027-04-30', allocation: 50 }));
  await refused(/assignments in a plan/);
  await ok(s.admin('DELETE', `/api/plans/${p.plan}/resourcing/${work}`));
  const { id: milestone } = await ok(s.admin('POST', `/api/plans/${p.plan}/milestones`, { name: 'Go live', targetDate: '2027-04-30', ownerId: id }));
  await refused(/the milestone Go live/);
  await ok(s.admin('POST', `/api/plans/${p.plan}/versions`, { name: 'Baseline' }));
  await ok(s.admin('DELETE', `/api/plans/${p.plan}/milestones/${milestone}`));
  await refused(/saved version Baseline of Payments/);

  const away = await person('Omar'), leave = (await ok(s.admin('GET', '/api/capacity/settings'))).types[0].id;
  await ok(s.admin('POST', '/api/leave', { personId: away, typeId: leave, startDate: '2027-04-06', endDate: '2027-04-07' }));
  expect((await s.admin('DELETE', `/api/people/${away}`)).body.message).toMatch(/has leave/);
  const linked = await person('Sara'), user = (await ok(s.admin('GET', '/api/users'))).users[0];
  await ok(s.admin('PATCH', `/api/users/${user.id}`, { changes: { personId: { from: user.personId, to: linked } } }));
  expect((await s.admin('DELETE', `/api/people/${linked}`)).body.message).toMatch(/has a login/);
});

async function known() {
  const p = await referencePlan(s.admin);
  const id = await person('Lena Aziz', { employeeId: 'E-7781', email: 'lina@example.com', phone: '+971 50 123', employer: 'Umbrella', location: 'Sharjah' });
  await ok(s.admin('PATCH', `/api/people/${id}`, { changes: { name: { from: 'Lena Aziz', to: 'Lina Aziz' } } }));
  const { id: work } = await ok(s.admin('POST', `/api/plans/${p.plan}/resourcing`, { personId: id, teamId: p.team, roleId: p.dev, startDate: '2027-04-01', endDate: '2027-04-30', allocation: 50 }));
  await ok(s.admin('DELETE', `/api/plans/${p.plan}/resourcing/${work}`));
  await ok(s.admin('POST', `/api/plans/${p.plan}/resourcing`, { personId: id, teamId: p.team, roleId: p.dev, startDate: '2027-04-01', endDate: '2027-04-30', allocation: 40 }));
  const { id: milestone } = await ok(s.admin('POST', `/api/plans/${p.plan}/milestones`, { name: 'Go live', targetDate: '2027-04-30' }));
  await ok(s.admin('PATCH', `/api/plans/${p.plan}/milestones/${milestone}`, { changes: { ownerId: { from: null, to: id } } }));
  const { id: unit } = await ok(s.admin('POST', '/api/organisation/units', { kind: 'team', name: 'Cards', parentId: null }));
  await ok(s.admin('POST', '/api/organisation/placements', { people: [{ id, teams: [] }], startDate: '2027-01-01', teams: [{ teamId: unit, share: 100 }] }));
  await ok(s.admin('POST', '/api/leave', { personId: id, typeId: (await ok(s.admin('GET', '/api/capacity/settings'))).types[0].id, startDate: '2027-04-06', endDate: '2027-04-07', note: 'Knee surgery' }));
  const { id: pi } = await ok(s.admin('POST', '/api/capacity/pis', { name: 'PI 1', startDate: '2027-04-01', endDate: '2027-04-30', activeCapacity: 80 }));
  const sprint = (await ok(s.admin('GET', '/api/capacity/pis'))).pis[0].sprints[0].id;
  await ok(s.admin('PATCH', `/api/capacity/pis/${pi}/sprints/${sprint}/people/${id}`, { changes: { adjustment: { from: null, to: -0.5 } }, reason: 'Knee clinic' }));
  await ok(s.admin('POST', `/api/plans/${p.plan}/versions`, { name: 'Baseline' }));
  const { groups } = await ok(s.admin('GET', '/api/users'));
  const { id: user } = await ok(s.admin('POST', '/api/users', { username: 'viewer', password: PASSWORD, groupIds: [groups[0].id] }));
  await ok(s.admin('PATCH', `/api/users/${user}`, { changes: { personId: { from: null, to: id } } }));
  return { ...p, id, user };
}
const TRACES = ['Lina', 'Lena', 'E-7781', 'lina@', '971 50', 'Umbrella', 'Sharjah', 'Knee'];

it('erases who someone was everywhere, history included, and keeps the figures', async () => {
  const p = await known(), days = '/api/capacity/days?from=2027-04-01&to=2027-04-30&by=month';
  const rows = async () => { const { filters: _, ...v } = await ok(s.admin('GET', days)); return v.rows ?? v; };
  const figures = async () => ({ cost: (await ok(s.admin('GET', `/api/plans/${p.plan}/project`))).costs.total, days: JSON.stringify(await rows()).replaceAll('Former person 1', 'Lina Aziz') });
  for (const t of TRACES) expect(await everything(), t).toContain(t);
  const erase = (c = s.admin) => c('POST', `/api/people/${p.id}/erase`);
  expect((await erase(await s.member('Resource managers'))).status).toBe(403);
  expect((await erase()).body.message).toMatch(/still active/);
  await leaveCompany(p.id);
  expect((await erase()).body.message).toMatch(/can still sign in as viewer/);
  await ok(s.admin('PATCH', `/api/users/${p.user}`, { changes: { active: { from: true, to: false } } }));
  const before = await figures(), history = (await sql<any>`select id, at, username, record, record_id, action from audit_entry order by id`.execute(s.db)).rows;
  await ok(erase());
  const now = await everything();
  for (const t of TRACES) expect(now, t).not.toContain(t);
  expect(await figures()).toEqual(before);
  // Who did what and when is untouched, and the erasure itself is on record.
  const after = (await sql<any>`select id, at, username, record, record_id, action from audit_entry order by id`.execute(s.db)).rows;
  expect(after.slice(0, -1)).toEqual(history);
  expect(after.at(-1)).toMatchObject({ record: 'person', record_id: p.id, action: 'erase personal details', username: 'Admin' });
  expect((await ok(s.admin('GET', '/api/people'))).people).toMatchObject([{ name: 'Former person 1', active: false, erased: true, endDate: '2027-12-31' }]);
  expect((await erase()).body.message).toMatch(/already erased/);
  expect((await s.admin('PATCH', `/api/people/${p.id}`, { changes: { name: { from: 'Former person 1', to: 'Lina Aziz' } } })).body.message).toMatch(/erased/);
  expect((await s.admin('PATCH', `/api/users/${p.user}`, { changes: { personId: { from: null, to: p.id } } })).body.message).toMatch(/erased/);
  // Afterwards history is closed again.
  await expect(sql`update audit_entry set label = 'x'`.execute(s.db)).rejects.toThrow(/cannot be changed/);
  await expect(sql`delete from audit_entry`.execute(s.db)).rejects.toThrow();
});
it('never lets an erasure change who did something or when', async () => {
  await person('Omar');
  await expect(s.db.transaction().execute(async (tx) => { await sql`insert into erasing values ('x')`.execute(tx); await sql`update audit_entry set username = 'someone'`.execute(tx); })).rejects.toThrow(/cannot be changed/);
});
it('leaves the history of a namesake alone', async () => {
  const [one, two] = [await person('Sam Lee'), await person('Sam Lee')];
  await leaveCompany(one);
  await ok(s.admin('POST', `/api/people/${one}/erase`));
  const labels = async (id: string) => new Set((await sql<{ label: string }>`select label from audit_entry where record_id = ${id}`.execute(s.db)).rows.map((r) => r.label));
  expect([await labels(one), await labels(two)]).toEqual([new Set(['Former person 1']), new Set(['Sam Lee'])]);
});
it('does not bring the details back when an older backup is restored', async () => {
  const p = await known();
  const signIn = await s.app.inject({ method: 'POST', url: '/api/sign-in', payload: { username: 'Admin', password: PASSWORD } }), headers = { cookie: String(signIn.headers['set-cookie']).split(';')[0]! };
  const older = (await s.app.inject({ url: '/api/backup/file', headers })).rawPayload;
  await leaveCompany(p.id);
  await ok(s.admin('PATCH', `/api/users/${p.user}`, { changes: { active: { from: true, to: false } } }));
  await ok(s.admin('POST', `/api/people/${p.id}/erase`));
  const before = (await sql`select id from audit_entry`.execute(s.db)).rows.length;
  const r = await s.app.inject({ method: 'POST', url: '/api/backup/restore', payload: older, headers: { ...headers, 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } });
  expect(r.json().message).toBeUndefined();
  const now = await everything();
  for (const t of TRACES) expect(now, t).not.toContain(t);
  expect((await ok(s.admin('GET', '/api/people'))).people).toMatchObject([{ name: 'Former person 1', active: false, erased: true, endDate: '2027-12-31' }]);
  // Reworded entries were not added a second time.
  expect((await sql`select id from audit_entry`.execute(s.db)).rows.length - before).toBeLessThanOrEqual(2);
});
it('upgrades data saved before erasing existed, and leaves no trace of a name in the file', async () => {
  const folder = await mkdtemp(`${tmpdir()}/falcon-erase-`), five = await mkdtemp(`${tmpdir()}/falcon-five-`), file = `${folder}/falcon.db`;
  for (const f of readdirSync(MIGRATIONS).filter((f) => f < '006')) copyFileSync(`${MIGRATIONS}/${f}`, `${five}/${f}`);
  const old = connect(file, five);
  await sql`insert into person (name, type_id) select 'Zebedee Quux', id from worker_type limit 1`.execute(old);
  await old.destroy();
  const now = connect(file, MIGRATIONS);
  expect(await now.selectFrom('person').select(['name', 'erased']).execute()).toEqual([{ name: 'Zebedee Quux', erased: false }]);
  await sql`update person set name = 'Former person 1'`.execute(now);
  // Removed rows are what stays readable in a file unless it is overwritten.
  for (let i = 0; i < 50; i++) await sql`insert into worker_type (name) values (${`Zebedee ${i}`})`.execute(now);
  await sql`delete from worker_type where name like 'Zebedee%'`.execute(now);
  await now.destroy();
  expect(readFileSync(file).includes('Zebedee')).toBe(false);
});
