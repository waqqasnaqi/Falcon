import { afterAll, beforeAll, expect, it } from 'vitest';
import { readExcel, writeExcel } from '../src/excel.ts';
import { PASSWORD, start, type Client } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>, payments: string, customers: string;
const people: Record<string, string> = {}, users: Record<string, string> = {}, as: Record<string, Client> = {};
const post = async (url: string, body: object) => { const r = await s.admin('POST', url, body); if (r.status !== 200) throw new Error(JSON.stringify(r.body)); return r.body.id as string; };
const thank = (who: string, to: string, extra: object = {}) => as[who]!('POST', '/api/kudos', { toId: people[to], kind: 'thanks', ...extra });
const names = (r: { body: any }) => r.body.areas.map((a: any) => `${a.name}${a.thank ? ' +' : ''}`);
const usersNow = async () => (await s.admin('GET', '/api/users')).body;
const setArea = (who: string, areaId: string, from: string | null, to: string | null) => s.admin('PUT', `/api/users/${users[who]}/area`, { areaId, from, to });

beforeAll(async () => {
  s = await start();
  const digital = await post('/api/organisation/units', { kind: 'portfolio', name: 'Digital', parentId: null });
  payments = await post('/api/organisation/units', { kind: 'area', name: 'Payments', parentId: digital });
  customers = await post('/api/organisation/units', { kind: 'area', name: 'Customers', parentId: digital });
  const teams = { rails: await post('/api/organisation/units', { kind: 'team', name: 'Rails', parentId: payments }), care: await post('/api/organisation/units', { kind: 'team', name: 'Care', parentId: customers }), alone: await post('/api/organisation/units', { kind: 'team', name: 'Alone', parentId: null }) };
  const { types } = (await s.admin('GET', '/api/people')).body, { groups } = await usersNow();
  // Everyone starts out seeing every island. The tests below need a role that sees only its own.
  const { roles } = await usersNow(), member = roles.find((r: any) => r.name === 'Team member');
  expect(roles.every((r: any) => r.areas.all === 'read' && r.areas.own === 'write')).toBe(true);
  expect((await s.admin('PATCH', `/api/roles/${member.id}`, { changes: { areas: { from: member.areas, to: { own: 'write' } } } })).status).toBe(200);
  const place = async (name: string, shares: [string, number][]) => {
    people[name] = await post('/api/people', { name, typeId: types[0].id });
    if (shares.length) await s.admin('POST', '/api/organisation/placements', { people: [{ id: people[name], teams: [] }], startDate: '2024-01-01', teams: shares.map(([teamId, share]) => ({ teamId, share })) });
  };
  await place('Ada', [[teams.rails, 100]]); await place('Ben', [[teams.rails, 60], [teams.care, 40]]); await place('Cleo', [[teams.care, 100]]); await place('Dan', [[teams.alone, 100]]); await place('Eve', []);
  for (const name of ['Ada', 'Cleo', 'Dan']) {
    users[name] = await post('/api/users', { username: name.toLowerCase(), password: PASSWORD, groupIds: [groups.find((g: any) => /team member/i.test(g.name)).id], personId: people[name] });
    as[name] = await s.as(name.toLowerCase());
  }
});
afterAll(() => s.close());

it('gives every area an island, and puts each person where most of their time goes', async () => {
  const { body } = await s.admin('GET', '/api/garden');
  expect(names({ body })).toEqual(['Customers +', 'Payments +']);
  expect(Object.fromEntries(body.people.map((p: any) => [p.name, p.areaId]))).toEqual({ Ada: payments, Ben: payments, Cleo: customers });
  expect(body.homeless).toBe(2);
});
it('starts everyone with their own area only, and hides the garden from those without one', async () => {
  const { body } = await as.Ada!('GET', '/api/garden');
  expect(names({ body })).toEqual(['Payments +']);
  expect(body.people.map((p: any) => p.name)).toEqual(['Ada', 'Ben']);
  expect(body.homeless).toBe(0);
  expect((await as.Dan!('GET', '/api/garden')).status).toBe(403);
  expect((await as.Dan!('GET', '/api/session')).body.access.areas).toEqual({});
  expect((await s.anonymous('GET', '/api/garden')).status).toBe(401);
});
it('lets people thank only where they may, and never says who lives elsewhere', async () => {
  expect((await thank('Ada', 'Ben', { note: 'Fixed the retry' })).status).toBe(200);
  expect((await thank('Ada', 'Cleo')).status).toBe(404);
  expect((await thank('Ada', 'Eve')).status).toBe(404);
  expect((await thank('Ada', 'Ada')).body.fields.toId).toBeTruthy();
  expect((await s.admin('POST', '/api/kudos', { toId: people.Ada, kind: 'thanks' })).body.message).toMatch(/not linked to a person/);
});
it('separates seeing an area from thanking in it, for one user', async () => {
  expect((await setArea('Ada', customers, null, 'read')).status).toBe(200);
  const { body } = await as.Ada!('GET', '/api/garden');
  expect(names({ body })).toEqual(['Customers', 'Payments +']);
  const refused = await thank('Ada', 'Cleo');
  expect([refused.status, refused.body.message]).toEqual([403, 'You can see Customers, but not thank people there']);
  expect((await setArea('Ada', customers, null, 'write')).status).toBe(409);
  await setArea('Ada', customers, 'read', 'write');
  expect((await thank('Ada', 'Cleo', { note: 'Calm on a hard call' })).status).toBe(200);
  // A choice for one user also takes away what their roles give.
  await setArea('Ada', payments, null, 'none');
  expect(names(await as.Ada!('GET', '/api/garden'))).toEqual(['Customers +']);
  expect((await as.Ada!('GET', '/api/kudos')).body.kudos.map((k: any) => k.to)).toEqual(['Cleo']);
  await setArea('Ada', payments, 'none', null);
  const { users: list } = await usersNow();
  expect(list.find((u: any) => u.username === 'ada').areas).toEqual({ [payments]: { roles: 'write', set: null }, [customers]: { roles: 'none', set: 'write' } });
  expect((await s.admin('GET', '/api/history?record=user')).body.entries.find((e: any) => e.changes['Kudos garden: Customers']).changes['Kudos garden: Customers']).toEqual({ from: 'see', to: 'see and thank' });
  expect((await as.Cleo!('PUT', `/api/users/${users.Cleo}/area`, { areaId: payments, from: null, to: 'write' })).status).toBe(403);
});
it('takes levels from roles: one area replaces their own, which replaces all, and the highest role wins', async () => {
  const none = { capabilities: {}, pages: {}, permissions: [] };
  const seesAll = await post('/api/roles', { name: 'Garden visitor', ...none, areas: { all: 'read', own: 'write', [payments]: 'none' } });
  const group = await post('/api/groups', { name: 'Visitors', roleIds: [seesAll] });
  const levels = async () => (await as.Cleo!('GET', '/api/session')).body.access.areas;
  await s.admin('PATCH', `/api/users/${users.Cleo}`, { changes: { groupIds: { from: (await usersNow()).users.find((u: any) => u.username === 'cleo').groupIds, to: [group] } } });
  expect(await levels()).toEqual({ [customers]: 'write' });
  const { roles } = await usersNow(), role = roles.find((r: any) => r.id === seesAll);
  expect((await s.admin('PATCH', `/api/roles/${seesAll}`, { changes: { areas: { from: role.areas, to: { all: 'read', own: 'write' } } } })).status).toBe(200);
  expect(await levels()).toEqual({ [customers]: 'write', [payments]: 'read' });
  expect((await s.admin('PATCH', `/api/roles/${seesAll}`, { changes: { areas: { from: role.areas, to: { all: 'write' } } } })).status).toBe(409);
  const [entry] = (await s.admin('GET', '/api/history?record=role+in+access&action=change')).body.entries;
  expect(entry.changes).toEqual({ 'Kudos garden: Payments': { from: 'no access', to: 'same as the rest' } });
  expect((await as.Cleo!('GET', '/api/access')).body.areas).toEqual([{ name: 'Customers', thank: true }, { name: 'Payments', thank: false }]);
});
it('keeps notes to the people they concern', async () => {
  const { kudos } = (await as.Ada!('GET', '/api/garden')).body, mine = kudos.find((k: any) => k.to === 'Cleo');
  expect([mine.canEdit, mine.canRemove]).toEqual([true, true]);
  expect((await as.Cleo!('PATCH', `/api/kudos/${mine.id}`, { changes: { note: { from: mine.note, to: 'x' } } })).status).toBe(403);
  expect((await as.Ada!('PATCH', `/api/kudos/${mine.id}`, { changes: { note: { from: 'older', to: 'x' } } })).status).toBe(409);
  expect((await as.Ada!('PATCH', `/api/kudos/${mine.id}`, { changes: { note: { from: mine.note, to: 'So calm' } } })).status).toBe(200);
  // Cleo can see Ben's plot but had no part in this one.
  const bens = kudos.find((k: any) => k.to === 'Ben');
  expect((await as.Cleo!('DELETE', `/api/kudos/${bens.id}`)).status).toBe(403);
  expect((await as.Dan!('DELETE', `/api/kudos/${bens.id}`)).status).toBe(403);
  expect((await as.Cleo!('DELETE', `/api/kudos/${mine.id}`)).status).toBe(200);
  expect(JSON.stringify((await s.admin('GET', '/api/history?record=thank-you')).body.entries)).not.toMatch(/calm/i);
});
it('allows two shout-outs a week and grows every tenth of a month in gold', async () => {
  for (let i = 0; i < 2; i++) expect((await thank('Ada', 'Ben', { kind: 'shout-out' })).status).toBe(200);
  expect((await thank('Ada', 'Ben', { kind: 'shout-out' })).body.fields.kind).toBeTruthy();
  for (let i = 0; i < 7; i++) await thank('Ada', 'Ben');
  const { body } = await as.Ada!('GET', '/api/garden');
  expect(body.shoutOutsLeft).toBe(0);
  expect(body.kudos.map((k: any) => k.golden)).toEqual([true, ...Array(9).fill(false)]);
  for (let i = 0; i < 10; i++) await thank('Ada', 'Ben');
  expect((await thank('Ada', 'Ben')).body.message).toMatch(/20 times today/);
});
it('lets flowers fade after 60 days, while the list keeps them', async () => {
  await s.db.insertInto('kudos').values({ from_id: people.Cleo!, to_id: people.Ada!, kind: 'kudos', note: 'Long ago', at: new Date(Date.now() - 70 * 86_400_000) }).execute();
  expect((await s.admin('GET', '/api/garden')).body.kudos.some((k: any) => k.note === 'Long ago')).toBe(false);
  expect((await s.admin('GET', '/api/kudos?q=long+ago')).body.kudos).toHaveLength(1);
  expect((await s.admin('GET', `/api/kudos?area=${customers}`)).body.total).toBe(0);
  expect((await s.admin('GET', `/api/kudos?giver=${people.Cleo}&kind=kudos`)).body.total).toBe(1);
  expect((await s.admin('GET', '/api/kudos?dates=this-month')).body.total).toBe((await s.admin('GET', '/api/kudos')).body.total - 1);
});
it('exports only the islands someone can see', async () => {
  const file = async (url: string, cookie: string) => { const r = await s.app.inject({ url, headers: { cookie } }); expect(r.statusCode).toBe(200); return JSON.stringify([...readExcel(r.rawPayload)]); };
  const cookie = async (username: string) => String((await s.anonymous('POST', '/api/sign-in', { username, password: PASSWORD })).headers['set-cookie']).split(';')[0]!;
  await setArea('Ada', customers, 'write', null);
  await thank('Cleo', 'Ben');
  await s.db.insertInto('kudos').values({ from_id: people.Ada!, to_id: people.Cleo!, kind: 'kudos', note: 'For Customers only' }).execute();
  expect(await file('/api/excel/kudos', await cookie('ada'))).not.toContain('For Customers only');
  expect(await file('/api/excel/kudos', await cookie('admin'))).toContain('For Customers only');
  expect(await file('/api/excel/users', await cookie('admin'))).toContain('See and thank');
});
it('takes the garden along when someone changes team, and keeps what they were given', async () => {
  const { units } = (await s.admin('GET', '/api/organisation')).body, care = units.find((u: any) => u.name === 'Care').id, rails = units.find((u: any) => u.name === 'Rails').id;
  const today = new Date().toISOString().slice(0, 10);
  await s.admin('POST', '/api/organisation/placements', { people: [{ id: people.Ben, teams: [{ teamId: rails, share: 60 }, { teamId: care, share: 40 }] }], startDate: today, teams: [{ teamId: care, share: 100 }] });
  const { body } = await s.admin('GET', '/api/garden');
  expect(body.kudos.filter((k: any) => k.to === 'Ben').every((k: any) => k.areaId === customers)).toBe(true);
  expect((await as.Ada!('GET', '/api/garden')).body.people.map((p: any) => p.name)).toEqual(['Ada']);
});
it('comes back from a backup exactly, and an older backup without it still restores', async () => {
  const signIn = async (x: typeof s) => String((await x.app.inject({ method: 'POST', url: '/api/sign-in', payload: { username: 'Admin', password: PASSWORD } })).headers['set-cookie']).split(';')[0]!;
  const file = (await s.app.inject({ url: '/api/backup/file', headers: { cookie: await signIn(s) } })).rawPayload, rows = (x: typeof s) => x.db.selectFrom('kudos').selectAll().orderBy('id').execute();
  const restore = async (x: typeof s, payload: Uint8Array) => (await x.app.inject({ method: 'POST', url: '/api/backup/restore', payload: Buffer.from(payload), headers: { cookie: await signIn(x), 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } })).json();
  const fresh = await start(), before = await rows(s);
  expect(before.length).toBeGreaterThan(3);
  expect((await restore(fresh, file)).message).toBeUndefined();
  expect(await rows(fresh)).toEqual(before);
  const book = readExcel(file);
  expect(book.delete('Kudos')).toBe(true);
  book.set('About', book.get('About')!.filter((r) => !r.includes('Kudos')));
  const older = writeExcel([...book].map(([name, r]) => ({ name, tables: [{ data: true, columns: Array.from({ length: Math.max(1, ...r.map((x) => x.length)) }, (_, i) => ({ header: r[0]?.[i] ?? '', kind: 'exact' as const })), rows: r.slice(1) }] })));
  expect((await restore(fresh, older)).message).toBeUndefined();
  expect(await rows(fresh)).toEqual([]);
  await fresh.close();
});
it('keeps someone who was thanked, forgets their notes with them, and drops a deleted area from access', async () => {
  expect((await s.admin('DELETE', `/api/people/${people.Ben}`)).body.message).toMatch(/thank-yous in the Kudos garden/);
  await s.admin('PATCH', `/api/people/${people.Ben}`, { changes: { active: { from: true, to: false }, endDate: { from: null, to: '2026-01-01' } } });
  expect((await s.admin('POST', `/api/people/${people.Ben}/erase`)).status).toBe(200);
  const rows = await s.db.selectFrom('kudos').selectAll().where('to_id', '=', people.Ben!).execute();
  expect(rows.length > 0 && rows.every((r) => r.note === '')).toBe(true);
  expect(JSON.stringify((await s.admin('GET', '/api/history')).body.entries.filter((e: any) => e.record === 'thank-you'))).not.toContain('Ben');
  expect((await s.admin('GET', '/api/garden')).body.people.map((p: any) => p.name)).not.toContain('Former person 1');
});
