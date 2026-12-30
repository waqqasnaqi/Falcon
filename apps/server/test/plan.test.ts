import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { referencePlan, start, type Client } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>;
let p: Awaited<ReturnType<typeof referencePlan>>;
let manager: Client;
beforeAll(async () => { s = await start(); manager = await s.member('Plan managers'); p = await referencePlan(manager); });
afterAll(() => s.close());
const project = async (c = manager, query = '') => (await c('GET', `/api/plans/${p.plan}/project${query}`)).body;

describe('cost', () => {
  it('shows the reference cost to a plan manager, with its calculation', async () => {
    const view = await project();
    expect(view.costs).toEqual({ total: '27500.00', months: { '2027-04': '27500.00' } });
    expect(view.lines[0].costs.total).toBe('27500.00');
    const { body } = await manager('GET', `/api/plans/${p.plan}/lines/${p.line}/costs`);
    expect(body.costs.people.map((r: any) => [r.role, r.workingDays, r.amount])).toEqual([['Developer', 22, '22000.00'], ['Tester', 22, '5500.00']]);
  });
  it('counts only the part of a line inside a date filter', async () => {
    const view = await project(manager, '?from=2027-04-01&to=2027-04-02');
    expect(view.costs.total).toBe('2500.00');
    expect(view.months).toEqual(['2027-04']);
    expect((await project(manager, '?q=nothing')).lines).toEqual([]);
  });
});

describe('hidden costs', () => {
  it.each(['Plan viewers', 'Resource managers'])('%s see the plan without any money', async (group) => {
    const c = await s.member(group);
    const view = await project(c);
    expect(view.lines[0].teams[0]).toMatchObject({ teamName: 'Squad', allocation: '50' });
    const catalogue = (await c('GET', `/api/plans/${p.plan}/catalogue`)).body;
    expect(catalogue.roles.map((r: any) => r.name)).toEqual(['Developer', 'Tester']);
    const everything = JSON.stringify([view, catalogue]);
    for (const leak of ['"cost"', '"costs"', '"rates"', '1000', '27500', '22000']) expect(everything).not.toContain(leak);
    expect((await c('GET', `/api/plans/${p.plan}/lines/${p.line}/costs`)).status).toBe(403);
  });
  it('finance can change rates but not project work', async () => {
    const c = await s.member('Finance');
    expect((await project(c)).costs.total).toBe('27500.00');
    expect((await c('POST', `/api/plans/${p.plan}/roles/${p.dev}/rates`, { startDate: '2028-01-01', amount: '1100', currency: 'AED', unit: 'day' })).status).toBe(200);
    expect((await c('DELETE', `/api/plans/${p.plan}/lines/${p.line}`)).status).toBe(403);
  });
  it('team members cannot open plans', async () => {
    expect((await (await s.member('Team members'))('GET', '/api/plans')).status).toBe(403);
  });
});

describe('saving', () => {
  const patch = (changes: object, c = manager) => c('PATCH', `/api/plans/${p.plan}/lines/${p.line}`, { changes });
  it('keeps two people\'s edits to different fields', async () => {
    const other = await s.member('Plan managers');
    const results = await Promise.all([patch({ name: { from: 'Card rails', to: 'Card payments' } }), patch({ status: { from: 'Not Started', to: 'In Progress' } }, other)]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect((await project()).lines[0]).toMatchObject({ name: 'Card payments', status: 'In Progress' });
  });
  it('refuses a same-field conflict and shows both values', async () => {
    const r = await patch({ name: { from: 'Card rails', to: 'Cards' } });
    expect(r.status).toBe(409);
    expect(r.body.conflicts).toEqual([{ field: 'name', yours: 'Cards', saved: 'Card payments' }]);
    expect((await project()).lines[0].name).toBe('Card payments');
  });
  it('rejects invalid values without saving anything', async () => {
    const before = (await project()).plan.revision;
    expect((await patch({ name: { from: 'Card payments', to: 'X' }, endDate: { from: '2027-04-30', to: '2027-03-01' } })).body.fields).toHaveProperty('endDate');
    expect((await patch({ endDate: { from: '2027-04-30', to: '2028-04-30' } })).body.message).toBe('The plan ends on 2027-12-31');
    expect((await patch({ startDate: { from: '2027-04-01', to: '2027-02-30' } })).status).toBe(422);
    const after = await project();
    expect(after.plan.revision).toBe(before);
    expect(after.lines[0].name).toBe('Card payments');
  });
  it('refuses a team whose role has no rate, and saves nothing', async () => {
    const { id: role } = (await manager('POST', `/api/plans/${p.plan}/roles`, { name: 'Architect', grade: 11, typeId: p.typeId })).body;
    const { id: team } = (await manager('POST', `/api/plans/${p.plan}/teams`, { name: 'Design', roles: [{ roleId: role, quantity: 1 }] })).body;
    const r = await manager('POST', `/api/plans/${p.plan}/lines/${p.line}/teams`, { teamId: team, allocation: 100 });
    expect(r.body.message).toMatch(/Architect in this team has no rate/);
    expect((await project()).lines[0].teams).toHaveLength(1);
  });
  it('saves a role and its first rate together or not at all', async () => {
    const add = (amount: string) => manager('POST', `/api/plans/${p.plan}/roles`, { name: 'Analyst', grade: 6, typeId: p.typeId, rate: { startDate: '2027-01-01', amount, currency: 'USD', unit: 'day' } });
    expect((await add('lots')).body.fields).toHaveProperty(['rate.amount']);
    expect((await add('900')).body.message).toBe('Add an exchange rate for USD first');
    expect((await manager('GET', `/api/plans/${p.plan}/catalogue`)).body.roles.map((r: any) => r.name)).not.toContain('Analyst');
  });
  it('does not let one plan use another plan\'s team', async () => {
    const other = await referencePlan(manager);
    expect((await manager('POST', `/api/plans/${p.plan}/lines/${p.line}/teams`, { teamId: other.team, allocation: 10 })).status).toBe(422);
    expect((await manager('DELETE', `/api/plans/${other.plan}/lines/${p.line}`)).status).toBe(404);
  });
  it('records who changed what', async () => {
    const rows = await s.db.selectFrom('audit_entry').select(['username', 'changes']).where('record_id', '=', p.line).where('action', '=', 'change').orderBy('id').execute();
    expect(rows.map((r) => r.changes)).toContainEqual({ name: { from: 'Card rails', to: 'Card payments' } });
  });
});
it('keeps lines in the order people put them, for everyone', async () => {
  const p = await referencePlan(manager), base = `/api/plans/${p.plan}`, ids: Record<string, string> = {};
  for (const [name, month] of [['A', '04'], ['B', '05'], ['C', '06']] as const) ids[name] = (await manager('POST', `${base}/lines`, { name, workstream: 'Order', startDate: `2027-${month}-01`, endDate: `2027-${month}-20` })).body.id;
  const order = async (of = base) => (await manager('GET', `${of}/project`)).body.lines.filter((l: any) => l.workstream === 'Order').map((l: any) => l.name).join('');
  const place = (name: string, before: string | null, more = {}) => manager('POST', `${base}/lines/${ids[name]}/place`, { from: 'Order', workstream: 'Order', before: before && ids[before], ...more });
  expect(await order()).toBe('ABC');
  expect((await place('C', 'A')).status).toBe(200); expect(await order()).toBe('CAB');
  expect((await place('C', null)).status).toBe(200); expect(await order()).toBe('ABC');
  await place('B', 'A');
  // Dates no longer decide the order, so a new line goes last even if it starts first.
  ids.D = (await manager('POST', `${base}/lines`, { name: 'D', workstream: 'Order', startDate: '2027-04-01', endDate: '2027-04-02' })).body.id;
  expect(await order()).toBe('BACD');
  // Nothing is written when nothing moves.
  const revision = async () => (await manager('GET', `${base}/project`)).body.plan.revision, was = await revision();
  await place('D', null); expect(await revision()).toBe(was);
  // To another workstream and back, refused when either line has moved in the meantime.
  expect((await manager('POST', `${base}/lines/${ids.A}/place`, { from: 'Order', workstream: 'Other', before: null })).status).toBe(200);
  expect(await order()).toBe('BCD');
  expect((await place('A', 'C')).status).toBe(409);
  expect((await place('B', 'A')).status).toBe(409);
  expect((await place('A', 'C', { from: 'Other' })).status).toBe(200); expect(await order()).toBe('BACD');
  const copy = (await manager('POST', `${base}/duplicate`, { name: 'Same order' })).body.id;
  expect(await order(`/api/plans/${copy}`)).toBe('BACD');
});
