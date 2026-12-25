import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPasswordByName } from '../src/modules/access/index.ts';
import { PASSWORD, referencePlan, start, type Reply } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>;
beforeEach(async () => { s = await start(); });
afterEach(async () => { vi.useRealTimers(); await s.close(); });
const ok = async (r: Promise<Reply>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const signIn = (username: string, password: string) => s.anonymous('POST', '/api/sign-in', { username, password });

describe('forgotten passwords', () => {
  it('lets a SuperAdmin set a new one, which signs the user out and lifts any wait', async () => {
    const user = await s.member('Plan viewers'), { users } = await ok(s.admin('GET', '/api/users')), { id } = users.find((u: any) => u.username === 'user1');
    for (let i = 0; i < 5; i++) await signIn('user1', 'wrong');
    expect((await signIn('user1', PASSWORD)).status).toBe(429);
    expect((await user('POST', `/api/users/${id}/password`, { password: 'another long password' })).status).toBe(403);
    expect((await s.admin('POST', `/api/users/${id}/password`, { password: 'short' })).status).toBe(422);
    await ok(s.admin('POST', `/api/users/${id}/password`, { password: 'another long password' }));
    expect((await user('GET', '/api/plans')).status).toBe(401);
    expect((await signIn('user1', PASSWORD)).status).toBe(401);
    expect((await signIn('user1', 'another long password')).status).toBe(200);
    const { entries } = await ok(s.admin('GET', '/api/history?action=reset%20password'));
    expect(entries).toMatchObject([{ username: 'Admin', label: 'user1' }]);
    expect(JSON.stringify(entries)).not.toContain('another long password');
  });
  it('does not let someone skip their own current password', async () => {
    const { users } = await ok(s.admin('GET', '/api/users'));
    const me = users.find((u: any) => u.username === 'Admin').id;
    expect((await s.admin('POST', `/api/users/${me}/password`, { password: 'another long password' })).status).toBe(422);
    expect((await s.admin('GET', '/api/users')).status).toBe(200);
  });
  it('gives the only SuperAdmin a way back in from the server', async () => {
    expect(await resetPasswordByName(s.db, 'nobody')).toBeUndefined();
    const { password } = (await resetPasswordByName(s.db, ' admin '))!;
    expect((await s.admin('GET', '/api/users')).status).toBe(401);
    expect((await signIn('Admin', PASSWORD)).status).toBe(401);
    expect((await signIn('Admin', password)).status).toBe(200);
  });
  it('refuses a change it does not know instead of ignoring it', async () => {
    await s.member('Finance');
    const { users } = await ok(s.admin('GET', '/api/users?q=user1'));
    expect((await s.admin('PATCH', `/api/users/${users[0].id}`, { password: 'another long password' })).status).toBe(422);
  });
});

describe('groups and roles', () => {
  const role = { name: 'Milestone keeper', capabilities: { plan: 'read' }, pages: { 'plan.milestones': 'write', 'plan.teams': 'none', 'plan.overview': 'read' }, permissions: ['commit-plan'] };
  it('gives a new group exactly what its role allows, from the next request', async () => {
    const { plan } = await referencePlan(s.admin);
    const { id: roleId } = await ok(s.admin('POST', '/api/roles', role)), { id: groupId } = await ok(s.admin('POST', '/api/groups', { name: 'Keepers', roleIds: [roleId] }));
    await ok(s.admin('POST', '/api/users', { username: 'kim', password: PASSWORD, groupIds: [groupId] }));
    const kim = await s.as('kim');
    expect((await kim('GET', `/api/plans/${plan}/milestones`)).status).toBe(200);
    expect((await kim('GET', `/api/plans/${plan}/cost`)).status).toBe(403);
    expect((await kim('GET', '/api/session')).body.access.pages).toMatchObject({ 'plan.milestones': 'write', 'plan.teams': 'none', 'plan.project': 'read', 'capacity.days': 'none' });
    const own = await ok(kim('GET', '/api/access'));
    expect(own.groups).toEqual([{ name: 'Keepers', roles: ['Milestone keeper'] }]);
    expect(own.pages.find((x: any) => x.page === 'plan.milestones')).toEqual({ page: 'plan.milestones', level: 'write', from: ['Keepers'] });
    expect(own.permissions).toEqual([{ permission: 'commit-plan', from: ['Keepers'] }]);
    const saved = (await ok(s.admin('GET', '/api/users'))).roles.find((r: any) => r.id === roleId);
    // A page equal to its area adds nothing, so it is not kept.
    expect(saved.pages).toEqual({ 'plan.teams': 'none', 'plan.milestones': 'write' });
    await ok(s.admin('PATCH', `/api/roles/${roleId}`, { changes: { permissions: { from: saved.permissions, to: ['view-costs', 'commit-plan'] }, pages: { from: { 'plan.milestones': 'write', 'plan.teams': 'none' }, to: {} } } }));
    expect((await kim('GET', `/api/plans/${plan}/cost`)).status).toBe(200);
    expect((await kim('POST', `/api/plans/${plan}/milestones`, { name: 'X', targetDate: '2027-05-01', status: 'Planned' })).status).toBe(403);
    const { entries } = await ok(s.admin('GET', '/api/history?record=role%20in%20access&action=change'));
    expect(entries[0].changes).toEqual({ 'Delivery teams page': { from: 'no access', to: 'same as the rest' }, 'Milestones page': { from: 'view and change', to: 'same as the rest' }, 'See rates and costs': { from: false, to: true } });
    // Someone else's change since it was opened is not overwritten.
    expect((await s.admin('PATCH', `/api/roles/${roleId}`, { changes: { permissions: { from: ['commit-plan'], to: [] } } })).status).toBe(409);
    await ok(s.admin('PATCH', `/api/groups/${groupId}`, { changes: { roleIds: { from: [roleId], to: [] } } }));
    expect((await kim('GET', '/api/plans')).status).toBe(403);
  });
  it('will not delete what is in use, or take a name twice', async () => {
    const { id: roleId } = await ok(s.admin('POST', '/api/roles', role)), { id: groupId } = await ok(s.admin('POST', '/api/groups', { name: 'Keepers', roleIds: [roleId] }));
    const { id: userId } = await ok(s.admin('POST', '/api/users', { username: 'kim', password: PASSWORD, groupIds: [groupId] }));
    expect((await s.admin('DELETE', `/api/roles/${roleId}`)).body.message).toMatch(/part of Keepers/);
    expect((await s.admin('DELETE', `/api/groups/${groupId}`)).body.message).toMatch(/1 user is in Keepers/);
    expect((await s.admin('POST', '/api/groups', { name: 'keepers', roleIds: [] })).status).toBe(422);
    expect((await s.admin('POST', '/api/roles', { ...role, name: 'MILESTONE KEEPER' })).status).toBe(422);
    expect((await s.admin('POST', '/api/roles', { ...role, name: 'Bad', capabilities: { plan: 'owner' } })).status).toBe(422);
    expect((await s.admin('POST', '/api/groups', { name: 'Ghosts', roleIds: [crypto.randomUUID()] })).status).toBe(404);
    await ok(s.admin('PATCH', `/api/users/${userId}`, { changes: { groupIds: { from: [groupId], to: [] } } }));
    await ok(s.admin('DELETE', `/api/groups/${groupId}`)); await ok(s.admin('DELETE', `/api/roles/${roleId}`));
  });
  it('is only for SuperAdmins', async () => {
    const other = await s.member('Plan managers');
    for (const [method, url] of [['POST', '/api/roles'], ['POST', '/api/groups'], ['GET', '/api/users'], ['GET', '/api/history'], ['GET', '/api/settings'], ['PATCH', '/api/settings'], ['POST', '/api/worker-types'], ['GET', '/api/excel/history']] as const) expect((await other(method, url, method === 'GET' ? undefined : {})).status, url).toBe(403);
    expect((await ok(other('GET', '/api/access'))).groups[0].name).toBe('Plan managers');
  });
});

it('filters users by group, role and last sign-in', async () => {
  await s.member('Finance'); await s.member('Plan viewers');
  const all = await ok(s.admin('GET', '/api/users')), id = (name: string) => all.groups.find((g: any) => g.name === name).id;
  await ok(s.admin('POST', '/api/users', { username: 'never', password: PASSWORD, groupIds: [id('Finance')] }));
  const names = async (query: string) => (await ok(s.admin('GET', `/api/users?${query}`))).users.map((u: any) => u.username);
  expect(await names(`group=${id('Finance')}`)).toEqual(['never', 'user1']);
  expect(await names(`group=${id('Finance')}&group=${id('Plan viewers')}`)).toEqual(['never', 'user1', 'user2']);
  expect(await names('show=never')).toEqual(['never']);
  expect(await names('show=super')).toEqual(['Admin']);
  expect(await names('dates=today')).toEqual(['Admin', 'user1', 'user2']);
  expect(await names('dates=last-month')).toEqual([]);
  expect(await names(`role=${all.groups.find((g: any) => g.name === 'Finance').roleIds[0]}`)).toContain('user1');
});

it('shows every change, in plans and outside them', async () => {
  const { plan } = await referencePlan(s.admin);
  const { types } = await ok(s.admin('GET', '/api/people'));
  await ok(s.admin('POST', '/api/people', { name: 'Ada', typeId: types[0].id }));
  await ok(s.admin('POST', '/api/capacity/pis', { name: 'PI 1', startDate: '2027-01-04', endDate: '2027-03-12' }));
  const all = await ok(s.admin('GET', '/api/history'));
  expect(all.records).toEqual(expect.arrayContaining(['person', 'pi', 'plan', 'user'].map((r) => expect.stringMatching(new RegExp(r, 'i')))));
  const outside = await ok(s.admin('GET', '/api/history?plan=none'));
  expect(outside.entries.length).toBeGreaterThan(0);
  expect(outside.entries.every((e: any) => !e.plan)).toBe(true);
  const one = await ok(s.admin('GET', `/api/history?plan=${plan}&record=rate&record=line`));
  expect(one.entries.map((e: any) => [e.record, e.plan])).toEqual([['rate', 'Payments'], ['rate', 'Payments']]);
  await ok(s.admin('DELETE', `/api/plans/${plan}`));
  expect((await ok(s.admin('GET', `/api/history?plan=${plan}`))).entries[0]).toMatchObject({ plan: 'Payments', action: 'delete' });
  expect((await s.app.inject({ url: '/api/excel/history', headers: {} })).statusCode).toBe(401);
});

describe('workspace settings', () => {
  it('moves the financial year, and with it the cost of yearly rates', async () => {
    const { plan, dev } = await referencePlan(s.admin);
    await ok(s.admin('POST', `/api/plans/${plan}/roles/${dev}/rates`, { startDate: '2027-04-01', amount: '260000', currency: 'AED', unit: 'year' }));
    await ok(s.admin('POST', '/api/capacity/holidays', { lines: Array.from({ length: 9 }, (_, i) => `2028-05-0${i + 1}, Day ${i + 1}`).join('\n') }));
    const total = async () => (await ok(s.admin('GET', `/api/plans/${plan}/project`))).costs.total, before = await total(), { revision } = (await ok(s.admin('GET', `/api/plans/${plan}`)));
    await ok(s.admin('PATCH', '/api/settings', { changes: { startMonth: { from: 4, to: 7 } } }));
    expect(await total()).not.toBe(before);
    expect((await ok(s.admin('GET', `/api/plans/${plan}`))).revision).toBe(revision + 1);
    const { periods } = await ok(s.admin('GET', `/api/plans/${plan}/cost?by=year`));
    expect(periods.map((p: any) => p.from)).toEqual(['2027-01-01', '2027-07-01']);
    for (const [field, from, to] of [['startMonth', 7, 13], ['timeZone', 'Asia/Dubai', 'Mars/Base']]) expect((await s.admin('PATCH', '/api/settings', { changes: { [field as string]: { from, to } } })).status).toBe(422);
  });
  it('decides what today is by the time zone', async () => {
    // 22:00 in London is already tomorrow in Dubai.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-15T22:00:00Z') });
    const today = async () => (await ok(s.admin('GET', '/api/dates'))).ranges.find((r: any) => r.key === 'today').from;
    await ok(signIn('Admin', PASSWORD));
    s.admin = await s.as('Admin');
    expect(await today()).toBe('2027-01-16');
    await ok(s.admin('PATCH', '/api/settings', { changes: { timeZone: { from: 'Asia/Dubai', to: 'Europe/London' } } }));
    expect(await today()).toBe('2027-01-15');
  });
  it('adds, renames and deletes worker types nobody needs', async () => {
    const { plan, tester } = await referencePlan(s.admin);
    const { id } = await ok(s.admin('POST', '/api/worker-types', { name: 'Intern' }));
    expect((await s.admin('POST', '/api/worker-types', { name: 'intern' })).status).toBe(422);
    await ok(s.admin('PATCH', `/api/worker-types/${id}`, { changes: { name: { from: 'Intern', to: 'Trainee' } } }));
    await ok(s.admin('PATCH', `/api/plans/${plan}/roles/${tester}`, { changes: { typeId: { from: (await ok(s.admin('GET', `/api/plans/${plan}/catalogue`))).roles.find((r: any) => r.id === tester).typeId, to: id } } }));
    expect((await s.admin('DELETE', `/api/worker-types/${id}`)).body.message).toMatch(/used by the plan Payments/);
    await ok(s.admin('POST', `/api/plans/${plan}/versions`, { name: 'Trainees' }));
    const { types } = await ok(s.admin('GET', '/api/settings'));
    await ok(s.admin('PATCH', `/api/plans/${plan}/roles/${tester}`, { changes: { typeId: { from: id, to: types.find((t: any) => t.name === 'FTE').id } } }));
    expect((await s.admin('DELETE', `/api/worker-types/${id}`)).body.message).toMatch(/saved version Trainees/);
    const { id: spare } = await ok(s.admin('POST', '/api/worker-types', { name: 'Spare' }));
    const { id: person } = await ok(s.admin('POST', '/api/people', { name: 'Ada', typeId: spare }));
    expect((await s.admin('DELETE', `/api/worker-types/${spare}`)).body.message).toMatch(/1 person has the type Spare/);
    await ok(s.admin('PATCH', `/api/people/${person}`, { changes: { typeId: { from: spare, to: id } } }));
    await ok(s.admin('DELETE', `/api/worker-types/${spare}`));
  });
});

it('works out named dates once, for pages and Excel alike', async () => {
  await s.member('Finance');
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-02-10T08:00:00Z') });
  s.admin = await s.as('Admin');
  const { plan } = await referencePlan(s.admin);
  const ranges = Object.fromEntries((await ok(s.admin('GET', '/api/dates'))).ranges.map((r: any) => [r.key, [r.from, r.to]]));
  // The financial year starts in April, so this is its last quarter.
  expect(ranges).toEqual({
    today: ['2027-02-10', '2027-02-10'], 'this-month': ['2027-02-01', '2027-02-28'], 'last-month': ['2027-01-01', '2027-01-31'], 'next-month': ['2027-03-01', '2027-03-31'],
    'this-quarter': ['2027-01-01', '2027-03-31'], 'last-quarter': ['2026-10-01', '2026-12-31'], 'next-quarter': ['2027-04-01', '2027-06-30'], 'this-year': ['2026-04-01', '2027-03-31'],
  });
  await ok(s.admin('POST', '/api/capacity/pis', { name: 'PI 1', startDate: '2027-02-01', endDate: '2027-03-12' }));
  expect((await ok(s.admin('GET', '/api/dates'))).ranges.map((r: any) => r.key)).toEqual(expect.arrayContaining(['sprint', 'pi']));
  expect((await ok((await s.as('user1'))('GET', '/api/dates'))).ranges.map((r: any) => r.key)).not.toContain('pi');
  const lines = async (query: string) => (await ok(s.admin('GET', `/api/plans/${plan}/project?${query}`))).lines.length;
  expect((await ok(s.admin('GET', `/api/plans/${plan}/project`))).startMonth).toBe(4);
  expect([await lines('dates=this-quarter'), await lines('dates=next-quarter')]).toEqual([0, 1]);
  // Dates that were chosen win, and one that means nothing today does not hide everything.
  expect(await lines('dates=this-quarter&from=2027-04-01')).toBe(1);
  // Pages that work in months accept the same link.
  expect((await ok(s.admin('GET', `/api/plans/${plan}/budget?dates=next-quarter`))).periods.map((p: any) => p.key)).toEqual(['2027-04', '2027-05', '2027-06']);
  expect((await s.admin('GET', `/api/plans/${plan}/project?dates=whenever`)).status).toBe(422);
});
