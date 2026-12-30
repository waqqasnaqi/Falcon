import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { referencePlan, start, type Client } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>;
let manager: Client, resource: Client, viewer: Client, typeId: string;
let n = 0;
beforeAll(async () => {
  s = await start();
  [manager, resource, viewer] = [await s.member('Plan managers'), await s.member('Resource managers'), await s.member('Plan viewers')];
  typeId = (await resource('GET', '/api/people')).body.types.find((t: any) => t.name === 'FTE').id;
});
afterAll(() => s.close());
const ok = async (r: ReturnType<Client>) => { const x = await r; expect(x.body?.message).toBeUndefined(); return x.body; };
const person = async (extra: object = {}) => { const name = `Person ${++n}`; return { name, id: (await ok(resource('POST', '/api/people', { name, typeId, ...extra }))).id as string }; };
type Plan = Awaited<ReturnType<typeof referencePlan>>;
const assign = (p: Plan, personId: string, extra: object = {}, c = resource) =>
  c('POST', `/api/plans/${p.plan}/resourcing`, { personId, teamId: p.team, roleId: p.dev, startDate: '2027-04-01', endDate: '2027-04-30', allocation: 100, ...extra });
const view = async (p: Plan, query = '', c = manager) => ok(c('GET', `/api/plans/${p.plan}/resourcing?${query}`));
const commit = (p: Plan, body: object = {}) => manager('POST', `/api/plans/${p.plan}/committed`, { committed: true, ...body });

it('compares what the work needs with who is assigned', async () => {
  const p = await referencePlan(manager);
  const a = await person();
  await ok(assign(p, a.id, { allocation: 60 }));
  const april = await view(p, 'from=2027-04-01&to=2027-04-30');
  // The line takes half of the team: 2 developers at 50% and 1 tester at 50%.
  expect(april.teams[0].places.map((x: any) => [x.name, x.quantity, x.figures[0]])).toEqual([
    ['Developer', 2, { needed: 1, filled: 0.6, open: 0.4 }], ['Tester', 1, { needed: 0.5, filled: 0, open: 0.5 }]]);
  expect(april.totals[0]).toEqual({ needed: 1.5, filled: 0.6, open: 0.9 });
  expect(april.teams[0].load).toEqual([50]);
  // Too much work for the team is load, not places somebody could fill.
  const { id: extra } = await ok(manager('POST', `/api/plans/${p.plan}/lines`, { name: 'Extra', workstream: 'Build', startDate: '2027-04-01', endDate: '2027-04-30' }));
  await ok(manager('POST', `/api/plans/${p.plan}/lines/${extra}/teams`, { teamId: p.team, allocation: 100 }));
  const busy = (await view(p, 'from=2027-04-01&to=2027-04-30')).teams[0];
  expect([busy.load, busy.places[0].figures[0]]).toEqual([[150], { needed: 2, filled: 0.6, open: 1.4 }]);
  await ok(manager('DELETE', `/api/plans/${p.plan}/lines/${extra}`));
  const quarter = await view(p, 'by=quarter&year=2027/28');
  expect(quarter.periods.map((x: any) => x.label)).toEqual(['Q1', 'Q2', 'Q3']);
  expect(quarter.totals[0].needed).toBe(0.5);
  expect((await view(p, 'by=year&year=2027/28')).overall).toEqual(quarter.overall);
  await ok(manager('PATCH', `/api/plans/${p.plan}/lines/${p.line}`, { changes: { status: { from: 'Not Started', to: 'Cancelled' } } }));
  expect((await view(p)).overall.needed).toBe(0);
});
it('never fills more places than the team has', async () => {
  const p = await referencePlan(manager);
  const [a, b, c] = [await person(), await person(), await person()];
  await ok(assign(p, a.id)); await ok(assign(p, b.id));
  expect((await assign(p, c.id, { allocation: 10 })).body.message).toMatch(/2 places for Developer, and this would fill 2.1/);
  await ok(assign(p, c.id, { startDate: '2027-05-01', endDate: '2027-05-31' }));
  const from = [{ roleId: p.dev, quantity: 2 }, { roleId: p.tester, quantity: 1 }];
  const team = (to: object[]) => manager('PATCH', `/api/plans/${p.plan}/teams/${p.team}`, { changes: { roles: { from, to } } });
  expect((await team([{ roleId: p.dev, quantity: 1 }])).body.message).toMatch(/this would fill 2/);
  expect((await team([{ roleId: p.tester, quantity: 1 }])).body.message).toMatch(/taking out of Squad/);
  await ok(team([{ roleId: p.dev, quantity: 3 }]));
  await ok(manager('DELETE', `/api/plans/${p.plan}/lines/${p.line}`));
  expect((await manager('DELETE', `/api/plans/${p.plan}/teams/${p.team}`)).body.message).toMatch(/people assigned/);
  expect((await manager('PATCH', `/api/plans/${p.plan}`, { changes: { endDate: { from: '2027-12-31', to: '2027-05-15' } } })).body.message).toMatch(/leave 1 person assignment outside/);
});
it('lets places that are too full be put right one at a time', async () => {
  const p = await referencePlan(manager), role = { roleId: p.tester, quantity: 1 };
  const second = (await ok(manager('POST', `/api/plans/${p.plan}/teams`, { name: 'Second', roles: [role] }))).id as string;
  const [a, b] = [await person(), await person()], all = { roleId: p.tester, startDate: '2027-01-01', endDate: '2027-12-31', confirmed: true }, ids: string[] = [];
  for (const [who, teamId] of [[a, p.team], [b, second]] as const) {
    ids.push((await ok(assign(p, who.id, { ...all, teamId }))).id);
    await ok(resource('PATCH', `/api/people/${who.id}`, { changes: { endDate: { from: null, to: '2027-03-31' } } }));
    await ok(assign(p, (await person()).id, { ...all, teamId, startDate: '2027-04-01' }));
    await ok(resource('PATCH', `/api/people/${who.id}`, { changes: { endDate: { from: '2027-03-31', to: null } } })); // They came back, and someone has their place.
  }
  expect((await assign(p, (await person()).id, { ...all, teamId: second })).body.message).toMatch(/Second has 1 place for Tester/);
  await ok(assign(p, (await person()).id)); // Another role in a team that is too full.
  await ok(manager('PATCH', `/api/plans/${p.plan}/teams/${second}`, { changes: { name: { from: 'Second', to: 'Crew' } } }));
  await ok(resource('DELETE', `/api/plans/${p.plan}/resourcing/${ids[0]}`));
  await ok(manager('PATCH', `/api/plans/${p.plan}/teams/${second}`, { changes: { roles: { from: [role], to: [{ ...role, quantity: 2 }] } } }));
});
it('counts this plan and Committed plans towards 100%, and asks before going over', async () => {
  const [p, q] = [await referencePlan(manager), await referencePlan(manager)];
  const a = await person();
  await ok(assign(p, a.id)); await ok(assign(q, a.id, { allocation: 50 })); // q is a draft, so p does not see it
  expect((await view(q)).overloads).toEqual([]);
  const refused = await commit(p);
  expect(refused.status).toBe(200); // Nothing else is committed yet.
  expect((await view(q)).overloads).toMatchObject([{ name: a.name, total: 150, from: '2027-04-01', to: '2027-04-30', plans: ['Payments'] }]);
  const second = await commit(q);
  expect([second.status, second.body.code]).toEqual([409, 'over-allocated']);
  expect(second.body.message).toContain(`${a.name} to 150% between 1 Apr 2027 and 30 Apr 2027`);
  expect((await ok(manager('GET', `/api/plans/${q.plan}`))).committed).toBe(false);
  await ok(commit(q, { confirmed: true }));
  const id = (await view(q)).teams[0].places[0].people[0].id;
  const edit = (body: object) => resource('PATCH', `/api/plans/${q.plan}/resourcing/${id}`, body);
  // Less is always fine, even if still too much. More is not.
  await ok(edit({ changes: { allocation: { from: 50, to: 40 } } }));
  expect((await edit({ changes: { allocation: { from: 40, to: 45 } } })).status).toBe(409);
  await ok(edit({ changes: { allocation: { from: 40, to: 45 } }, confirmed: true }));
  expect((await edit({ changes: { allocation: { from: 10, to: 20 } } })).body.code).toBe('conflict');
});
it('stops two plans taking the same free time at the same moment', async () => {
  const plans = [await referencePlan(manager), await referencePlan(manager)];
  for (const p of plans) await ok(commit(p));
  for (let i = 0; i < 5; i++) {
    const a = await person();
    const at = { startDate: `2027-0${i + 5}-01`, endDate: `2027-0${i + 5}-20` };
    const results = await Promise.all(plans.map((p) => assign(p, a.id, at)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  }
});
it('transfers someone without a gap or an overlap', async () => {
  const p = await referencePlan(manager);
  const a = await person();
  const { id } = await ok(assign(p, a.id));
  const move = (body: object) => resource('POST', `/api/plans/${p.plan}/resourcing/${id}/transfer`, { place: `${p.team} ${p.tester}`, startDate: '2027-04-16', allocation: 100, ...body });
  expect((await move({ startDate: '2027-04-01' })).status).toBe(422);
  expect((await move({ place: `${p.team} ${p.dev}` })).status).toBe(422);
  await ok(move({}));
  const { places } = (await view(p)).teams[0];
  expect(places.map((x: any) => x.people.map((y: any) => [y.startDate, y.endDate]))).toEqual([[['2027-04-01', '2027-04-15']], [['2027-04-16', '2027-04-30']]]);
});
it('opens the place again when someone leaves', async () => {
  const p = await referencePlan(manager);
  const a = await person();
  await ok(assign(p, a.id, { endDate: '2027-12-31' }));
  const change = (changes: object) => resource('PATCH', `/api/people/${a.id}`, { changes });
  expect((await change({ active: { from: true, to: false } })).body.fields).toHaveProperty('endDate');
  await ok(change({ endDate: { from: null, to: '2027-03-31' } }));
  const role = (await view(p, 'from=2027-04-01&to=2027-04-30')).teams[0].places[0];
  expect(role.figures[0]).toEqual({ needed: 1, filled: 0, open: 1 });
  expect(role.people[0].problem).toBe('Leaves 2027-03-31');
  expect((await assign(p, a.id)).body.message).toMatch(/leaves on 31 Mar 2027/);
  const people = await ok(resource('GET', `/api/plans/${p.plan}/resourcing/candidates?from=2027-04-01&to=2027-04-30`));
  expect(people.find((x: any) => x.id === a.id)).toMatchObject({ free: 100, problem: 'Leaves 2027-03-31' });
});
it('copies, restores and moves assignments with the plan', async () => {
  const p = await referencePlan(manager);
  const [a, b] = [await person(), await person()];
  const { id: empty } = await ok(manager('POST', `/api/plans/${p.plan}/versions`, { name: 'Empty' }));
  await ok(assign(p, a.id, { startDate: '2027-01-01', endDate: '2027-12-31' }));
  await ok(assign(p, b.id));
  const people = async (plan: string) => (await view({ ...p, plan })).teams[0].places[0].people.map((x: any) => [x.personName, x.startDate, x.endDate]);
  const now = [[a.name, '2027-01-01', '2027-12-31'], [b.name, '2027-04-01', '2027-04-30']];
  const { id: copy } = await ok(manager('POST', `/api/plans/${p.plan}/duplicate`, { name: 'Copy' }));
  expect(await people(copy)).toEqual(now);
  const { id: next } = await ok(manager('POST', '/api/plans', { name: 'Next year', currency: 'AED', startDate: '2028-01-01', endDate: '2028-12-31', copySetupFrom: p.plan }));
  expect(await people(next)).toEqual([[a.name, '2028-01-01', '2028-12-31'], [b.name, '2028-04-01', '2028-04-30']]);
  const { id: full } = await ok(manager('POST', `/api/plans/${p.plan}/versions`, { name: 'Full' }));
  await ok(manager('POST', `/api/plans/${p.plan}/versions/${empty}/restore`));
  expect(await people(p.plan)).toEqual([]);
  // Someone was promised elsewhere since; restoring into a Committed plan has to ask.
  await ok(commit(p));
  const q = await referencePlan(manager);
  await ok(assign(q, a.id)); await ok(commit(q));
  const restore = (body?: object) => manager('POST', `/api/plans/${p.plan}/versions/${full}/restore`, body);
  expect((await restore()).body.code).toBe('over-allocated');
  expect(await people(p.plan)).toEqual([]);
  await ok(restore({ confirmed: true }));
  expect(await people(p.plan)).toEqual(now);
  await ok(manager('DELETE', `/api/plans/${copy}`));
});
it('filters people without inventing vacancies, and keeps the directory private', async () => {
  const p = await referencePlan(manager);
  const [a, b] = [await person({ employer: 'Acme', email: `x${n}@example.com` }), await person({ employer: 'Brightline' })];
  await ok(assign(p, a.id, { allocation: 50 })); await ok(assign(p, b.id, { allocation: 50 }));
  const acme = (await view(p, 'employer=Acme&from=2027-04-01&to=2027-04-30')).teams[0].places;
  expect(acme).toHaveLength(1);
  expect(acme[0].people.map((x: any) => x.personName)).toEqual([a.name]);
  expect(acme[0].figures[0]).toEqual({ needed: 1, filled: 1, open: 0 });
  expect((await view(p, 'show=open')).teams[0].places.map((x: any) => x.name)).toEqual(['Tester']);
  expect((await view(p, 'show=filled')).teams[0].places.map((x: any) => x.name)).toEqual(['Developer']);
  const seen = await view(p, 'employer=Acme', viewer);
  expect(seen.facets).toMatchObject({ employers: [], locations: [] });
  expect(seen.teams[0].places[0].people).toHaveLength(2);
  expect(JSON.stringify(seen)).not.toMatch(/Acme|@example/);
  expect((await assign(p, a.id, {}, viewer)).status).toBe(403);
  // Workload needs both the directory and Resourcing. Each of these people has only one of them.
  const capacityManager = await s.member('Capacity managers');
  await sql`delete from role_page_level where page = 'plan.resourcing' and role_id = (select id from access_role where name = 'Capacity manager')`.execute(s.db);
  for (const url of ['/api/workload', '/api/excel/workload']) for (const call of [viewer, capacityManager]) expect((await call('GET', url)).status).toBe(403);
});
it('shows workload across Committed plans, or all plans when asked', async () => {
  const p = await referencePlan(manager);
  const a = await person({ endDate: '2027-05-31' });
  await ok(assign(p, a.id, { allocation: 80 }));
  const load = async (query: string) => (await ok(resource('GET', `/api/workload?from=2027-04-01&to=2027-06-30&q=${encodeURIComponent(a.name)}&${query}`))).people;
  expect((await load(''))[0].load).toEqual([0, 0, null]);
  expect((await load('plans=all'))[0]).toMatchObject({ load: [80, 0, null], assignments: [{ planName: 'Payments', roleName: 'Developer', teamName: 'Squad' }] });
  expect(await load('plans=all&show=over')).toEqual([]);
  expect(await load('show=unassigned')).toHaveLength(1);
});
