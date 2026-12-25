import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { referencePlan, start, type Client } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>;
let manager: Client;
let viewer: Client;
beforeAll(async () => { s = await start(); [manager, viewer] = [await s.member('Plan managers'), await s.member('Plan viewers')]; });
afterAll(() => s.close());
const project = async (plan: string, query = '', c = manager) => (await c('GET', `/api/plans/${plan}/project${query}`)).body;
const ok = async (r: ReturnType<Client>) => { const x = await r; expect(x.body?.message).toBeUndefined(); expect(x.status).toBe(200); return x.body; };

describe('plans', () => {
  it('starts with one plan, which cannot be deleted while it is the only one', async () => {
    const { plans } = await ok(manager('GET', '/api/plans'));
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ name: 'My first plan', currency: 'AED', status: 'Draft', committed: false });
    expect((await manager('DELETE', `/api/plans/${plans[0].id}`)).body.message).toMatch(/only plan/);
  });
  it('copies setup without the work', async () => {
    const p = await referencePlan(manager);
    const { id } = await ok(manager('POST', '/api/plans', { name: 'Next', currency: 'AED', startDate: '2028-01-01', endDate: '2028-12-31', copySetupFrom: p.plan }));
    const c = await ok(manager('GET', `/api/plans/${id}/catalogue`));
    expect(c.teams[0].roles).toHaveLength(2);
    expect(c.roles[0].id).not.toBe(p.dev);
    expect(c.roles[0].rates[0].amount).toBe('1000');
    expect((await project(id)).lines).toEqual([]);
    expect((await manager('POST', '/api/plans', { name: 'Dollars', currency: 'USD', startDate: '2028-01-01', endDate: '2028-12-31', copySetupFrom: p.plan })).body.message).toMatch(/no exchange rate for USD/);
  });
  it('duplicates work, costs and milestones as an independent, uncommitted draft', async () => {
    const p = await referencePlan(manager);
    await ok(manager('POST', `/api/plans/${p.plan}/milestones`, { name: 'Go live', targetDate: '2027-04-15', lineId: p.line }));
    await ok(manager('POST', `/api/plans/${p.plan}/committed`, { committed: true }));
    await ok(manager('PATCH', `/api/plans/${p.plan}`, { changes: { status: { from: 'Draft', to: 'Active' } } }));
    const { id } = await ok(manager('POST', `/api/plans/${p.plan}/duplicate`, { name: 'What if' }));
    const copy = await project(id);
    expect(copy.plan).toMatchObject({ name: 'What if', status: 'Draft', committed: false });
    expect(copy.costs.total).toBe('27500.00');
    expect(copy.lines[0].milestones[0].name).toBe('Go live');
    await ok(manager('DELETE', `/api/plans/${id}/lines/${copy.lines[0].id}`));
    expect((await project(p.plan)).lines).toHaveLength(1);
    await ok(manager('DELETE', `/api/plans/${id}`));
    expect((await manager('GET', `/api/plans/${id}`)).status).toBe(404);
    expect((await project(p.plan)).costs.total).toBe('27500.00');
  });
  it('will not strand work outside new dates, and merges edits to different fields', async () => {
    const p = await referencePlan(manager);
    const edit = (changes: object) => manager('PATCH', `/api/plans/${p.plan}`, { changes });
    expect((await edit({ endDate: { from: '2027-12-31', to: '2027-04-10' } })).body.message).toMatch(/leave 1 line outside/);
    expect((await edit({ endDate: { from: '2027-12-31', to: '2040-01-01' } })).body.message).toMatch(/120 months/);
    await ok(edit({ sponsor: { from: '', to: 'Aisha' } }));
    await ok(edit({ department: { from: '', to: 'Retail' } }));
    expect((await edit({ sponsor: { from: '', to: 'Omar' } })).body.conflicts).toEqual([{ field: 'sponsor', yours: 'Omar', saved: 'Aisha' }]);
    expect((await ok(manager('GET', '/api/plans?department=Retail'))).plans.map((x: any) => x.id)).toEqual([p.plan]);
  });
  it('converts costs when the plan currency changes, without rewriting rates', async () => {
    const p = await referencePlan(manager);
    const toUsd = () => manager('PATCH', `/api/plans/${p.plan}`, { changes: { currency: { from: 'AED', to: 'USD' } } });
    expect((await toUsd()).body.message).toBe('Add an exchange rate for USD first');
    await ok(manager('PUT', `/api/plans/${p.plan}/exchange`, { currency: 'USD', from: null, value: '4' }));
    await ok(toUsd());
    expect((await project(p.plan)).costs.total).toBe('6875.00');
    expect((await manager('DELETE', `/api/plans/${p.plan}/exchange/AED`)).body.message).toMatch(/Some rates are in AED/);
    expect((await manager('PUT', `/api/plans/${p.plan}/exchange`, { currency: 'USD', from: null, value: '0' })).status).toBe(422);
  });
  it('viewers cannot commit, duplicate or delete', async () => {
    const p = await referencePlan(manager);
    for (const r of [viewer('POST', `/api/plans/${p.plan}/committed`, { committed: true }), viewer('POST', `/api/plans/${p.plan}/duplicate`, { name: 'x' }), viewer('DELETE', `/api/plans/${p.plan}`)]) expect((await r).status).toBe(403);
  });
});

describe('lines', () => {
  it('archives without cost, and restores', async () => {
    const p = await referencePlan(manager);
    await ok(manager('POST', `/api/plans/${p.plan}/lines/${p.line}/archived`, { archived: true }));
    expect(await project(p.plan)).toMatchObject({ lines: [], archivedCount: 1, costs: { total: '0.00' } });
    expect((await project(p.plan, '?archived=yes')).lines[0].costs.total).toBe('0.00');
    await ok(manager('POST', `/api/plans/${p.plan}/lines/${p.line}/archived`, { archived: false }));
    expect((await project(p.plan)).costs.total).toBe('27500.00');
  });
  it('duplicates with teams, and changes or excludes an assignment', async () => {
    const p = await referencePlan(manager);
    await ok(manager('POST', `/api/plans/${p.plan}/lines/${p.line}/duplicate`));
    let view = await project(p.plan);
    expect(view.lines.map((l: any) => l.name).sort()).toEqual(['Card rails', 'Card rails (copy)']);
    expect(view.costs.total).toBe('55000.00');
    const assignment = view.lines[0].teams[0].id;
    await ok(manager('PATCH', `/api/plans/${p.plan}/assignments/${assignment}`, { changes: { allocation: { from: '50', to: '100' } } }));
    expect((await project(p.plan)).costs.total).toBe('82500.00');
    await ok(manager('PATCH', `/api/plans/${p.plan}/assignments/${assignment}`, { changes: { costExcluded: { from: false, to: true } } }));
    view = await project(p.plan);
    expect(view.costs.total).toBe('27500.00');
  });
  it('moves all chosen lines or none', async () => {
    const p = await referencePlan(manager);
    const { id: late } = await ok(manager('POST', `/api/plans/${p.plan}/lines`, { name: 'Late', workstream: 'Build', startDate: '2027-10-01', endDate: '2027-11-30' }));
    const move = (body: object) => manager('POST', `/api/plans/${p.plan}/lines/change`, { lines: [{ id: p.line, startDate: '2027-04-01', endDate: '2027-04-30', costGroupId: null }, { id: late, startDate: '2027-10-01', endDate: '2027-11-30', costGroupId: null }], ...body });
    expect((await move({ endDate: '2027-06-30' })).body.message).toMatch(/^Late: .*No lines were changed/);
    expect((await project(p.plan)).lines.map((l: any) => l.endDate)).toEqual(['2027-04-30', '2027-11-30']);
    expect(await ok(move({ startDate: '2027-03-01', endDate: '2027-06-30' }))).toEqual({ changed: 2 });
  });
});

describe('roles, rates and teams', () => {
  it('protects what is in use and explains why', async () => {
    const p = await referencePlan(manager);
    const u = `/api/plans/${p.plan}`;
    expect((await manager('DELETE', `${u}/roles/${p.dev}`)).body.message).toMatch(/used by Squad/);
    expect((await manager('DELETE', `${u}/teams/${p.team}`)).body.message).toMatch(/assigned to Card rails/);
    const rate = (await ok(manager('GET', `${u}/catalogue`))).roles[0].rates[0];
    expect((await manager('DELETE', `${u}/rates/${rate.id}`)).body.message).toMatch(/no rate/);
    await ok(manager('PATCH', `${u}/rates/${rate.id}`, { changes: { amount: { from: rate.amount, to: '2000' } } }));
    expect((await project(p.plan)).costs.total).toBe('49500.00');
  });
  it('changes a team, treating equal quantities as unchanged', async () => {
    const p = await referencePlan(manager);
    const from = [{ roleId: p.tester, quantity: '1' }, { roleId: p.dev, quantity: '2.0' }];
    await ok(manager('PATCH', `/api/plans/${p.plan}/teams/${p.team}`, { changes: { roles: { from, to: [{ roleId: p.dev, quantity: '1' }] } } }));
    expect((await project(p.plan)).costs.total).toBe('11000.00');
    expect((await manager('PATCH', `/api/plans/${p.plan}/teams/${p.team}`, { changes: { roles: { from, to: [{ roleId: p.dev, quantity: '3' }] } } })).status).toBe(409);
  });
});

describe('versions and history', () => {
  it('restores a version exactly, keeps status and Committed, and can be undone', async () => {
    const p = await referencePlan(manager);
    const u = `/api/plans/${p.plan}`;
    await ok(manager('POST', `${u}/milestones`, { name: 'Go live', targetDate: '2027-04-15', lineId: p.line }));
    const { id: version } = await ok(manager('POST', `${u}/versions`, { name: 'Approved' }));
    const before = await project(p.plan);
    await ok(manager('POST', `${u}/committed`, { committed: true }));
    await ok(manager('DELETE', `${u}/lines/${p.line}`));
    await ok(manager('PATCH', u, { changes: { name: { from: 'Payments', to: 'Renamed' } } }));
    await ok(manager('POST', `${u}/versions/${version}/restore`));
    const after = await project(p.plan);
    expect(after.lines).toEqual(before.lines);
    expect(after.costs).toEqual(before.costs);
    expect(after.plan).toMatchObject({ name: 'Payments', committed: true });
    const { versions } = await ok(manager('GET', `${u}/history`));
    expect(versions.map((v: any) => [v.name, v.lineCount])).toEqual([['Before restoring Approved', 0], ['Approved', 1]]);
    await ok(manager('POST', `${u}/versions/${versions[0].id}/restore`));
    expect((await project(p.plan)).plan.name).toBe('Renamed');
  });
  it('shows history without money to people who may not see it', async () => {
    const p = await referencePlan(manager);
    const full = await ok(manager('GET', `/api/plans/${p.plan}/history`));
    expect(full.entries.find((e: any) => e.record === 'rate').costs).toMatchObject({ amount: '500' });
    const limited = await ok(viewer('GET', `/api/plans/${p.plan}/history`));
    expect(limited.entries.find((e: any) => e.record === 'rate')).toMatchObject({ label: 'Tester', action: 'create' });
    expect(JSON.stringify(limited)).not.toMatch(/amount|"500"|"1000"|snapshot/);
    expect((await ok(manager('GET', `/api/plans/${p.plan}/history?record=rate`))).entries).toHaveLength(2);
    expect((await viewer('POST', `/api/plans/${p.plan}/versions`, { name: 'x' })).status).toBe(403);
  });
});

describe('milestones', () => {
  it('keeps to the plan dates, finds overdue ones and survives its line being deleted', async () => {
    const p = await referencePlan(manager);
    const { id: old } = await ok(manager('POST', '/api/plans', { name: 'Past', currency: 'AED', startDate: '2020-01-01', endDate: '2029-12-31' }));
    const add = (plan: string, body: object) => manager('POST', `/api/plans/${plan}/milestones`, body);
    expect((await add(p.plan, { name: 'Early', targetDate: '2026-12-31' })).body.fields).toHaveProperty('targetDate');
    await ok(add(old, { name: 'Forgotten', targetDate: '2020-05-01' }));
    await ok(add(old, { name: 'Done', targetDate: '2020-05-01', status: 'Achieved' }));
    expect((await ok(manager('GET', `/api/plans/${old}/milestones?overdue=yes`))).milestones.map((m: any) => m.name)).toEqual(['Forgotten']);
    const { id } = await ok(add(p.plan, { name: 'Go live', targetDate: '2027-04-15', lineId: p.line }));
    expect((await ok(manager('GET', `/api/plans/${p.plan}/milestones?workstream=Build`))).milestones[0]).toMatchObject({ lineName: 'Card rails', overdue: false });
    await ok(manager('DELETE', `/api/plans/${p.plan}/lines/${p.line}`));
    expect((await ok(manager('GET', `/api/plans/${p.plan}/milestones`))).milestones[0]).toMatchObject({ id, lineId: null });
    expect((await add(old, { name: 'Wrong plan', targetDate: '2027-04-15', lineId: p.line })).status).toBe(422);
  });
});
