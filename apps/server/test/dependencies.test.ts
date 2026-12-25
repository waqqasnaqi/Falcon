import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { referencePlan, start, type Client } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>, manager: Client, p: Awaited<ReturnType<typeof referencePlan>>, base: string, ids: Record<string, string>;
beforeAll(async () => { s = await start(); manager = await s.member('Plan managers'); });
afterAll(() => s.close());
/** Card rails in April, then Checks in May, Launch in June. A new plan each time. */
beforeEach(async () => {
  p = await referencePlan(manager); base = `/api/plans/${p.plan}`; ids = { rails: p.line };
  for (const [key, name, startDate, endDate] of [['checks', 'Checks', '2027-05-01', '2027-05-31'], ['launch', 'Launch', '2027-06-01', '2027-06-30']] as const)
    ids[key] = (await manager('POST', `${base}/lines`, { name, workstream: 'Build', startDate, endDate })).body.id;
});
const link = (line: string, after: string, gapDays: number | string = 0, c = manager) => c('POST', `${base}/dependencies`, { lineId: ids[line], afterId: ids[after], gapDays });
const chain = async () => { expect((await link('checks', 'rails')).status).toBe(200); expect((await link('launch', 'checks')).status).toBe(200); };
const lines = async (query = '') => Object.fromEntries((await manager('GET', `${base}/project${query}`)).body.lines.map((l: any) => [l.name, l]));
const dates = async () => Object.fromEntries(Object.entries(await lines()).map(([k, l]: any) => [k, `${l.startDate} ${l.endDate}`]));
const preview = async (line: string, to?: object) => (await manager('POST', `${base}/lines/${ids[line]}/move/preview`, { ...(to && { to }) })).body;
const april = { startDate: '2027-04-01', endDate: '2027-04-30' }, late = { startDate: '2027-04-11', endDate: '2027-05-10' };

it('shows each line what it follows and what follows it', async () => {
  await chain();
  const v = await lines();
  expect(v.Checks.after).toMatchObject([{ name: 'Card rails', gapDays: 0, early: false }]);
  expect(v.Checks.before).toMatchObject([{ name: 'Launch', lineId: ids.launch }]);
  // Still named when a filter hides the other line.
  expect((await lines('?q=Checks')).Checks.after[0].name).toBe('Card rails');
});
it('refuses circles, repeats, itself and other plans', async () => {
  await chain();
  expect((await link('rails', 'launch')).body.message).toBe('This would go round in a circle: Card rails, then Checks, then Launch');
  expect((await link('rails', 'checks')).body.message).toMatch(/Checks already starts after Card rails/);
  expect((await link('checks', 'rails')).body.message).toMatch(/already starts after/);
  expect((await link('rails', 'rails')).status).toBe(422);
  expect((await manager('POST', `${base}/dependencies`, { lineId: ids.rails, afterId: (await referencePlan(manager)).line })).status).toBe(404);
  expect((await link('rails', 'launch', 0, await s.member('Plan viewers'))).status).toBe(403);
});
it('says what a move would do before anything is saved', async () => {
  await chain();
  const v = await preview('rails', late);
  expect(v.line).toMatchObject({ name: 'Card rails', from: april, to: late });
  expect(v.following).toMatchObject([{ name: 'Checks', to: { startDate: '2027-05-11', endDate: '2027-06-10' } }, { name: 'Launch', to: { startDate: '2027-06-11', endDate: '2027-07-10' } }]);
  expect(v.costs.now).toBe('27500.00');
  expect(v.costs.alone).not.toBe(v.costs.now);
  expect(await dates()).toMatchObject({ 'Card rails': '2027-04-01 2027-04-30', Checks: '2027-05-01 2027-05-31' });
  // The real cost afterwards is the one that was shown.
  await manager('POST', `${base}/lines/${ids.rails}/move`, { from: april, to: late, following: v.following });
  expect((await manager('GET', `${base}/project`)).body.costs.total).toBe(v.costs.together);
  expect(await dates()).toEqual({ 'Card rails': '2027-04-11 2027-05-10', Checks: '2027-05-11 2027-06-10', Launch: '2027-06-11 2027-07-10' });
});
it('can move only the line, and then says what starts too early', async () => {
  await chain();
  expect((await manager('POST', `${base}/lines/${ids.rails}/move`, { from: april, to: late })).body.moved).toHaveLength(1);
  const v = await lines();
  expect([v.Checks.after[0].early, v['Card rails'].before[0].early, v.Launch.after[0].early]).toEqual([true, true, false]);
  expect(Object.keys(await lines('?early=yes'))).toEqual(['Checks']);
  expect((await manager('GET', `${base}/overview`)).body.attention).toContainEqual(expect.objectContaining({ kind: 'early', title: '1 line starts before the work it follows has ended', search: { early: 'yes' } }));
  // Without dates it moves just late enough.
  expect((await preview('checks')).line.to).toEqual({ startDate: '2027-05-11', endDate: '2027-06-10' });
});
it('undoes a move, unless someone has changed the dates since', async () => {
  await chain();
  const v = await preview('rails', late), { moved } = (await manager('POST', `${base}/lines/${ids.rails}/move`, { from: april, to: late, following: v.following })).body;
  const back = () => manager('POST', `${base}/lines/dates`, { lines: moved.map((m: any) => ({ id: m.id, from: m.to, to: m.from })) });
  expect((await back()).status).toBe(200);
  expect(await dates()).toEqual({ 'Card rails': '2027-04-01 2027-04-30', Checks: '2027-05-01 2027-05-31', Launch: '2027-06-01 2027-06-30' });
  expect((await back()).status).toBe(409);
});
it('moves nothing if the plan is no longer as it was shown', async () => {
  await chain();
  const v = await preview('rails', late), go = () => manager('POST', `${base}/lines/${ids.rails}/move`, { from: april, to: late, following: v.following });
  await manager('PATCH', `${base}/lines/${ids.launch}`, { changes: { status: { from: 'Not Started', to: 'In Progress' } } });
  expect((await go()).status).toBe(409);
  await manager('PATCH', `${base}/lines/${ids.rails}`, { changes: { endDate: { from: '2027-04-30', to: '2027-04-29' } } });
  expect((await go()).body.message).toMatch(/Card rails/);
  expect((await dates()).Checks).toBe('2027-05-01 2027-05-31');
});
it('explains when later lines would leave the plan, and still lets the line move alone', async () => {
  await chain();
  const to = { startDate: '2027-04-01', endDate: '2027-12-15' }, v = await preview('rails', to);
  expect(v.blocked).toBe('Checks would end on 2028-01-15, after the plan ends on 2027-12-31');
  expect((await manager('POST', `${base}/lines/${ids.rails}/move`, { from: april, to, following: v.following })).status).toBe(422);
  expect((await manager('POST', `${base}/lines/${ids.rails}/move`, { from: april, to })).status).toBe(200);
  expect((await preview('rails', { startDate: '2027-04-01', endDate: '2028-02-01' })).message).toMatch(/after the plan ends/);
});
it('leaves work alone that has begun, and ignores work that was cancelled or archived', async () => {
  await chain();
  await manager('PATCH', `${base}/lines/${ids.checks}`, { changes: { status: { from: 'Not Started', to: 'In Progress' } } });
  expect((await preview('rails', late)).following).toEqual([]);
  await manager('PATCH', `${base}/lines/${ids.checks}`, { changes: { status: { from: 'In Progress', to: 'Planned' } } });
  await manager('POST', `${base}/lines/${ids.rails}/archived`, { archived: true });
  expect((await lines()).Checks.after[0]).toMatchObject({ archived: true, early: false });
  expect((await preview('checks')).line).toMatchObject({ to: { startDate: '2027-05-01' } });
});
it('allows a gap or an overlap, and refuses a stale change to it', async () => {
  const { id, early } = (await link('checks', 'rails', '5')).body;
  expect(early).toBe(true);
  expect((await preview('checks')).line.to.startDate).toBe('2027-05-06');
  const set = (from: number, to: string) => manager('PATCH', `${base}/dependencies/${id}`, { changes: { gapDays: { from, to } } });
  expect((await set(5, '-3')).body).toEqual({ early: false });
  expect((await set(5, '2')).status).toBe(409);
  expect((await set(-3, '1.5')).status).toBe(422);
  expect((await manager('DELETE', `${base}/dependencies/${id}`)).status).toBe(200);
  expect((await lines()).Checks.after).toEqual([]);
  expect((await manager('GET', `${base}/history`)).body.entries.filter((e: any) => e.record === 'dependency').map((e: any) => `${e.label} ${e.action}`)).toEqual(['Checks after Card rails delete', 'Checks after Card rails change', 'Checks after Card rails create']);
});
it('goes with a line that is deleted, and stays in copies and saved versions', async () => {
  await chain();
  const version = (await manager('POST', `${base}/versions`, { name: 'Baseline' })).body.id;
  const copy = (await manager('POST', `${base}/lines/${ids.checks}/duplicate`)).body.id;
  expect((await lines())['Checks (copy)']).toMatchObject({ id: copy, after: [{ name: 'Card rails' }], before: [] });
  await manager('DELETE', `${base}/lines/${ids.checks}`);
  expect((await lines()).Launch.after).toEqual([]);
  expect((await manager('POST', `${base}/versions/${version}/restore`, {})).status).toBe(200);
  expect((await lines()).Launch.after).toMatchObject([{ name: 'Checks', lineId: ids.checks }]);
  const other = (await manager('POST', `${base}/duplicate`, { name: 'Copy' })).body.id;
  const copied = (await manager('GET', `/api/plans/${other}/project`)).body.lines.find((l: any) => l.name === 'Launch');
  expect(copied.after).toMatchObject([{ name: 'Checks' }]);
  expect(copied.after[0].lineId).not.toBe(ids.checks);
});
it('hides the cost of a move from people who may not see costs', async () => {
  const roles = (await s.admin('GET', '/api/users')).body;
  expect(roles.roles.some((r: any) => r.name === 'Plan manager')).toBe(true);
  expect((await (await s.member('Plan viewers'))('POST', `${base}/lines/${ids.rails}/move/preview`, {})).status).toBe(403);
});
it('changes workstream and status for several lines, and archives them, but not over someone else\'s change', async () => {
  const shown = Object.values(await lines()).map(({ id, startDate, endDate, costGroupId, workstream, status }: any) => ({ id, startDate, endDate, costGroupId, workstream, status }));
  const change = (body: object) => manager('POST', `${base}/lines/change`, { lines: shown, ...body });
  expect((await change({ workstream: 'Delivery', status: 'Planned' })).body).toEqual({ changed: 3 });
  expect((await change({ workstream: 'Other' })).status).toBe(409);
  expect((await change({ archived: true })).status).toBe(200);
  expect(await lines()).toEqual({});
  expect(Object.values(await lines('?archived=yes')).map((l: any) => `${l.workstream} ${l.status}`)).toEqual(Array(3).fill('Delivery Planned'));
});
