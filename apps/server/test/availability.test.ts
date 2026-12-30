import { afterAll, beforeAll, expect, it } from 'vitest';
import { readExcel } from '../src/excel.ts';
import { PASSWORD, referencePlan, start, type Client } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>, plan: Awaited<ReturnType<typeof referencePlan>>, planner: Client, resource: Client, capacity: Client;
let work: Record<string, string>, team: string, area: string, nadia: string, rami: string;
const ok = async (r: ReturnType<Client>) => { const x = await r; expect(x.body?.message).toBeUndefined(); return x.body; };
const no = async (r: ReturnType<Client>, status = 422) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(status); return x.body.message as string; };
const APRIL = 'from=2027-04-01&to=2027-04-30';
const see = (query = '', c = resource) => ok(c('GET', `/api/capacity/availability?${APRIL}&${query}`));
const figures = (f: any) => [f.available, f.allocated, f.free, f.over, f.needed];
const person = async (name: string, capabilityId: string | null) => (await ok(s.admin('POST', '/api/people', { name, typeId: plan.typeId, capabilityId }))).id as string;
const assign = (personId: string, roleId: string, allocation: number, more: object = {}) => resource('POST', `/api/plans/${plan.plan}/resourcing`, { personId, teamId: plan.team, roleId, startDate: '2027-04-01', endDate: '2027-04-30', allocation, ...more });

beforeAll(async () => {
  s = await start();
  [planner, resource, capacity] = [await s.member('Plan managers'), await s.member('Resource managers'), await s.member('Capacity managers')];
  plan = await referencePlan(planner);
  work = Object.fromEntries((await ok(capacity('GET', '/api/capacity/settings'))).capabilities.map((c: any) => [c.name, c.id]));
  area = (await ok(capacity('POST', '/api/organisation/units', { kind: 'area', name: 'Payments', parentId: null }))).id;
  team = (await ok(capacity('POST', '/api/organisation/units', { kind: 'team', name: 'Card rails', parentId: area }))).id;
  [nadia, rami] = [await person('Nadia', work.Development!), await person('Rami', null)];
  await ok(capacity('POST', '/api/organisation/placements', { people: [nadia, rami].map((id) => ({ id, teams: [] })), startDate: '2027-01-01', teams: [{ teamId: team, share: 100 }] }));
  await ok(s.admin('PATCH', `/api/plans/${plan.plan}/teams/${plan.team}`, { changes: { organisationTeamId: { from: null, to: team } } }));
  await ok(planner('PATCH', `/api/plans/${plan.plan}/roles/${plan.dev}`, { changes: { capabilityId: { from: null, to: work.Development } } }));
  await ok(assign(nadia, plan.dev, 50));
});
afterAll(() => s.close());

it('starts with three capabilities, which can be added, renamed, retired and deleted', async () => {
  expect(Object.keys(work)).toEqual(['Development', 'Implementation', 'Quality Assurance']);
  const { id } = await ok(capacity('POST', '/api/capacity/capabilities', { name: 'Design' }));
  expect(await no(capacity('POST', '/api/capacity/capabilities', { name: 'design' }))).toBe('That name is already in use');
  await ok(capacity('PATCH', `/api/capacity/capabilities/${id}`, { changes: { name: { from: 'Design', to: 'Product design' }, retired: { from: false, to: true } } }));
  await no(capacity('PATCH', `/api/capacity/capabilities/${id}`, { changes: { name: { from: 'Design', to: 'Art' } } }), 409);
  expect(await no(s.admin('POST', '/api/people', { name: 'Zed', typeId: plan.typeId, capabilityId: id }))).toContain('is retired');
  await ok(capacity('DELETE', `/api/capacity/capabilities/${id}`));
  expect(await no(capacity('DELETE', `/api/capacity/capabilities/${work.Development}`))).toContain('1 person has');
  await no(resource('POST', '/api/capacity/capabilities', { name: 'Mine' }), 403);
});

it('counts nothing as allocated or needed until the plan is Committed, unless it is tried', async () => {
  expect(figures((await see()).total)).toEqual([44, 0, 44, 0, 0]);
  const tried = await see(`plan=${plan.plan}`);
  expect(figures(tried.total)).toEqual([44, 11, 33, 0, 22]);
  expect(tried.counted).toBe(1);
  await ok(planner('POST', `/api/plans/${plan.plan}/committed`, { committed: true }));
  expect(figures((await see()).total)).toEqual([44, 11, 33, 0, 22]);
});

it('splits by capability, team and area, and shows what has no capability', async () => {
  const byWork = await see();
  expect(byWork.rows.map((r: any) => [r.name, r.people, ...figures(r.total)])).toEqual([['Development', 1, 22, 11, 11, 0, 11], ['Not set', 1, 22, 0, 22, 0, 11]]);
  expect(byWork.rows[0].children.map((r: any) => [r.name, r.detail])).toEqual([['Card rails', 'Payments']]);
  expect(byWork.unset).toEqual({ people: 1, roles: 1, plans: [{ id: plan.plan, name: 'Payments' }] });
  expect((await see('split=area')).rows.map((r: any) => [r.name, r.children.map((c: any) => c.name)])).toEqual([['Payments', ['Development', 'Not set']]]);
  expect((await see(`split=team&capability=${work.Development}`)).rows.map((r: any) => [r.name, ...figures(r.total)])).toEqual([['Card rails', 22, 11, 11, 0, 11]]);
  expect(figures((await see('capability=none')).total)).toEqual([22, 0, 22, 0, 11]);
  // A place has no person, so it cannot match a filter about people.
  const one = await see('q=nadia');
  expect([one.countsPlaces, one.places, ...figures(one.total)]).toEqual([false, [], 22, 11, 11, 0, 0]);
});

it('shows days, weeks, months and quarters that add up to the same, and never sprints', async () => {
  const month = await see();
  for (const [by, count] of [['day', 22], ['week', 5], ['quarter', 1]] as const) {
    const v = await see(`by=${by}`);
    expect([v.by, v.periods.length, ...figures(v.total)]).toEqual([by, count, ...figures(month.total)]);
    expect(v.figures.reduce((n: number, f: any) => n + f.free, 0)).toBeCloseTo(v.total.free, 4);
  }
  expect((await see('by=week')).periods.map((p: any) => [p.from, p.to, p.partial]).slice(0, 2)).toEqual([['2027-04-01', '2027-04-04', true], ['2027-04-05', '2027-04-11', false]]);
  await no(resource('GET', '/api/capacity/availability?by=sprint'));
  // An active PI does not bring sprints back.
  const now = Date.now(), iso = (days: number) => new Date(now + days * 86_400_000).toISOString().slice(0, 10);
  const { id } = await ok(capacity('POST', '/api/capacity/pis', { name: 'PI 1', startDate: iso(-7), endDate: iso(60) }));
  await ok(capacity('POST', `/api/capacity/pis/${id}/status`, { status: 'Active' }));
  const plain = async (by: string) => { const v = await ok(resource('GET', `/api/capacity/availability${by && `?by=${by}`}`)); return [v.by, v.periods.length]; };
  expect(await Promise.all(['', 'day', 'week', 'quarter'].map(plain))).toEqual([['month', 6], ['day', 20], ['week', 13], ['quarter', 4]]);
});

it('explains a figure with the people and places behind it', async () => {
  const a = await ok(resource('GET', `/api/capacity/availability/explain?from=2027-04-01&to=2027-04-30&row=capability:${work.Development}/team:${team}`));
  expect(a.people.map((p: any) => [p.name, p.free, p.bookings.map((b: any) => [b.plan, b.team, b.role, b.allocation])])).toEqual([['Nadia', 11, [['Payments', 'Squad', 'Developer', 50]]]]);
  expect(a.places.map((p: any) => [p.role, p.places, p.days, p.organisationTeam])).toEqual([['Developer', 0.5, 11, 'Card rails']]);
  expect((await ok(resource('GET', `/api/capacity/availability/explain?from=2027-04-01&to=2027-04-30&row=area:${area}`))).people).toHaveLength(2);
  await no(resource('GET', '/api/capacity/availability/explain?from=2027-04-01&to=2027-04-30&row=nonsense'));
});

it('says who comes free and what they do next', async () => {
  expect((await see()).coming).toEqual([]); // Nadia is free only after the last day shown.
  const { coming } = await ok(resource('GET', '/api/capacity/availability?from=2027-04-01&to=2027-05-31'));
  expect(coming.map((x: any) => [x.name, x.capability, x.teams, x.date, x.share, x.ending.map((b: any) => b.plan), x.next])).toEqual([['Nadia', 'Development', 'Card rails', '2027-05-03', 100, ['Payments'], null]]);
  // Without dates it looks past the months shown.
  const plain = await ok(resource('GET', '/api/capacity/availability')), now = new Date();
  expect(plain.comingUntil).toBe(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 7, 0)).toISOString().slice(0, 10));
  expect(plain.comingUntil > plain.to).toBe(true);
});

it('shows overbooked people apart, without hiding who is free', async () => {
  const other = await referencePlan(planner);
  await ok(planner('PATCH', `/api/plans/${other.plan}`, { changes: { name: { from: 'Payments', to: 'Second' } } }));
  await ok(planner('POST', `/api/plans/${other.plan}/committed`, { committed: true }));
  await ok(resource('POST', `/api/plans/${other.plan}/resourcing`, { personId: nadia, teamId: other.team, roleId: other.dev, startDate: '2027-04-01', endDate: '2027-04-30', allocation: 80, confirmed: true }));
  const v = await see(`capability=${work.Development}`);
  expect([v.overbooked, ...figures(v.total)]).toEqual([1, 22, 22, 0, 6.6, 11]);
  expect(figures((await see()).total)).toEqual([44, 22, 22, 6.6, 37.4]); // 22 as before, and in the second plan 0.2 of a developer and a tester at half time.
  // Narrowing to one plan keeps the whole picture of its people.
  const only = await see(`only=${other.plan}`);
  expect([only.people, only.counted, ...figures(only.total).slice(0, 4)]).toEqual([1, 1, 22, 22, 0, 6.6]);
  expect(only.places.every((p: any) => p.plan === 'Second')).toBe(true);
  // Someone booked only in April is shown for March too, and the working names them.
  const spring = `from=2027-03-01&to=2027-04-30&only=${other.plan}`, page = await ok(resource('GET', `/api/capacity/availability?${spring}`));
  const march = await ok(resource('GET', `/api/capacity/availability/explain?from=2027-03-01&to=2027-03-31&shownFrom=2027-03-01&shownTo=2027-04-30&only=${other.plan}`));
  expect([march.people.map((x: any) => x.name), figures(march.total)]).toEqual([['Nadia'], figures(page.figures[0])]);
  await ok(planner('POST', `/api/plans/${other.plan}/committed`, { committed: false }));
});

it('sets the capability of many people or roles at once, unless someone was faster', async () => {
  const set = (capabilityId: string | null, was: string | null, c = resource) => c('POST', '/api/people/capability', { people: [{ id: rami, capabilityId: was }], capabilityId });
  await ok(set(work['Quality Assurance']!, null));
  expect(await no(set(work.Implementation!, null), 409)).toContain('the capability of Rami');
  await no(set(null, null, planner), 403);
  expect((await ok(resource('GET', `/api/people?capability=${work['Quality Assurance']}`))).people.map((p: any) => [p.name, p.capability])).toEqual([['Rami', 'Quality Assurance']]);
  const roles = (from: string | null, to: string) => planner('POST', `/api/plans/${plan.plan}/roles/capabilities`, { roles: [{ id: plan.tester, from, to }] });
  await ok(roles(null, work['Quality Assurance']!));
  expect(await no(roles(null, work.Implementation!), 409)).toContain('the capability of Tester');
  expect((await see()).unset).toEqual({ people: 0, roles: 0, plans: [] });
  const history = (await ok(s.admin('GET', '/api/history?record=person&record=role'))).entries.filter((e: any) => e.changes?.capability).map((e: any) => [e.label, e.changes.capability]);
  expect(history).toEqual(expect.arrayContaining([['Rami', { from: null, to: 'Quality Assurance' }], ['Tester', { from: null, to: 'Quality Assurance' }]]));
  expect(JSON.stringify(history)).not.toContain(work.Development);
});

it('keeps the capability of roles in copies, and through a version from before there were any', async () => {
  const roles = async (id: string) => Object.fromEntries((await ok(planner('GET', `/api/plans/${id}/catalogue`))).roles.map((r: any) => [r.name, r.capability]));
  const now = { Developer: 'Development', Tester: 'Quality Assurance' };
  const { id: copy } = await ok(planner('POST', `/api/plans/${plan.plan}/duplicate`, { name: 'Copy' }));
  expect(await roles(copy)).toEqual(now);
  const { id: version } = await ok(planner('POST', `/api/plans/${plan.plan}/versions`, { name: 'Old' }));
  const saved = await s.db.selectFrom('plan_version').select('snapshot').where('id', '=', version).executeTakeFirstOrThrow() as any;
  for (const r of saved.snapshot.roles) delete r.capability_id;
  await s.db.updateTable('plan_version').set({ snapshot: JSON.stringify(saved.snapshot) } as any).where('id', '=', version).execute();
  await ok(planner('POST', `/api/plans/${plan.plan}/versions/${version}/restore`, { confirmed: true }));
  expect(await roles(plan.plan)).toEqual(now);
  expect(await no(capacity('DELETE', `/api/capacity/capabilities/${work['Quality Assurance']}`))).toContain('Retire it instead');
});

it('needs access to capacity and to resourcing, and exports the same figures', async () => {
  // Capacity managers see who works on what, but no costs, and cannot assign anyone.
  await see('', capacity);
  expect(JSON.stringify(await ok(capacity('GET', `/api/plans/${plan.plan}/resourcing`)))).not.toMatch(/"costs?":|"rates?":/);
  await no(capacity('POST', `/api/plans/${plan.plan}/resourcing`, { personId: rami, teamId: plan.team, roleId: plan.dev, startDate: '2027-04-01', endDate: '2027-04-30', allocation: 10 }), 403);
  await no((await s.member('Plan viewers'))('GET', `/api/capacity/availability?${APRIL}`), 403);
  await no((await s.member('Team members'))('GET', `/api/capacity/availability/explain?${APRIL}`), 403);
  const cookie = String((await s.app.inject({ method: 'POST', url: '/api/sign-in', payload: { username: 'Admin', password: PASSWORD } })).headers['set-cookie']).split(';')[0]!;
  const book = readExcel((await s.app.inject({ url: `/api/excel/capacity/availability?${APRIL}`, headers: { cookie } })).rawPayload);
  expect([...book.keys()]).toEqual(['Summary', 'By period', 'Coming free', 'Open places', 'People']);
  expect(book.get('Summary')!.find((r) => r[0] === 'Development')).toEqual(['Development', '1', '22', '11', '11', '11', '0']);
  expect(book.get('People')!.find((r) => r[0] === 'Nadia')!.slice(0, 7)).toEqual(['Nadia', 'Development', 'Card rails', '22', '11', '11', '0']);
});
