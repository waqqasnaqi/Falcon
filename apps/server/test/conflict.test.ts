import { afterAll, beforeAll, expect, it } from 'vitest';
import { referencePlan, start, type Client } from './helpers.ts';

// Two people open the same thing. The first save stands, and the second is refused instead of quietly undoing it.
let s: Awaited<ReturnType<typeof start>>, first: Client, second: Client, p: Awaited<ReturnType<typeof referencePlan>>;
const ok = async (r: ReturnType<Client>) => { const x = await r; expect(x.body?.message).toBeUndefined(); return x.body; };
const refused = async (r: ReturnType<Client>, says?: RegExp) => { const x = await r; expect([x.status, x.body.code], JSON.stringify(x.body)).toEqual([409, 'conflict']); if (says) expect(x.body.message).toMatch(says); return x.body; };
beforeAll(async () => { s = await start(); [first, second] = [await s.member('Plan managers'), await s.member('Plan managers')]; p = await referencePlan(first); });
afterAll(() => s.close());

it('does not give back access that was just taken away', async () => {
  const view = async () => (await ok(s.admin('GET', '/api/users'))).users.find((u: any) => u.username === 'user1');
  const before = await view(), all = (await ok(s.admin('GET', '/api/users'))).groups.map((g: any) => g.id) as string[];
  const save = (changes: object) => s.admin('PATCH', `/api/users/${before.id}`, { changes });
  await ok(save({ groupIds: { from: before.groupIds, to: [] } }));
  const extra = all.find((g) => !before.groupIds.includes(g))!;
  expect((await refused(save({ groupIds: { from: before.groupIds, to: [...before.groupIds, extra] }, superAdmin: { from: false, to: true } }))).conflicts).toMatchObject([{ field: 'groupIds' }]);
  expect(await view()).toMatchObject({ groupIds: [], superAdmin: false });
  // Another field, or the same result, is not a conflict. Nor is the same list in another order.
  await ok(save({ active: { from: true, to: true }, groupIds: { from: before.groupIds, to: [] } }));
  const two = all.slice(0, 2).sort();
  await ok(save({ groupIds: { from: [], to: two } }));
  await ok(save({ groupIds: { from: two.toReversed(), to: before.groupIds } }));
  expect((await view()).groupIds).toEqual(before.groupIds);
});
it('keeps a newer allocation and exchange rate', async () => {
  const base = `/api/plans/${p.plan}`, team = async () => (await ok(first('GET', `${base}/project`))).lines[0].teams[0];
  const { id, allocation } = await team();
  const save = (c: Client, to: string, from = allocation) => c('PATCH', `${base}/assignments/${id}`, { changes: { allocation: { from, to } } });
  await ok(save(first, '80'));
  await refused(save(second, '20'));
  expect(Number((await team()).allocation)).toBe(80);
  await ok(save(second, '20', '80.0')); // The same number, written differently.

  const rate = (c: Client, from: string | null, value: string) => c('PUT', `${base}/exchange`, { currency: 'USD', from, value });
  await ok(rate(first, null, '3.6725'));
  expect((await rate(second, null, '9')).body.message).toMatch(/already has a rate/);
  await ok(rate(first, '3.6725', '3.7'));
  await refused(rate(second, '3.6725', '9'), /USD rate/);
  expect((await ok(first('GET', `${base}/catalogue`))).exchange).toContainEqual({ currency: 'USD', value: '3.7' });
});
it('changes no line when one of the chosen lines is newer', async () => {
  const base = `/api/plans/${p.plan}`;
  await ok(first('POST', `${base}/lines`, { name: 'Second', workstream: 'Build', startDate: '2027-04-01', endDate: '2027-04-30' }));
  const lines = (await ok(second('GET', `${base}/project`))).lines, one = lines.find((l: any) => l.name === 'Second');
  await ok(first('PATCH', `${base}/lines/${one.id}`, { changes: { endDate: { from: '2027-04-30', to: '2027-05-31' } } }));
  await refused(second('POST', `${base}/lines/change`, { lines, endDate: '2027-06-30' }), /Second/);
  expect((await ok(first('GET', `${base}/project`))).lines.map((l: any) => l.endDate).sort()).toEqual(['2027-04-30', '2027-05-31']);
  await ok(second('POST', `${base}/lines/change`, { lines, startDate: '2027-04-02' })); // Only the end was newer.
});
it('keeps newer teams and countries of people', async () => {
  const { types } = await ok(s.admin('GET', '/api/people'));
  const { id } = await ok(s.admin('POST', '/api/people', { name: 'Omar', typeId: types[0].id }));
  const unit = async (name: string) => (await ok(s.admin('POST', '/api/organisation/units', { kind: 'team', name, parentId: null }))).id;
  const [x, y] = [await unit('X'), await unit('Y')];
  const place = (seen: object[], teamId: string) => s.admin('POST', '/api/organisation/placements', { people: [{ id, teams: seen }], startDate: '2027-01-01', teams: [{ teamId, share: 100 }] });
  await ok(place([], x));
  await refused(place([], y), /Omar/);
  await ok(place([], x));
  await ok(place([{ teamId: x, share: 100 }], y));
  const country = async (name: string) => (await ok(s.admin('POST', '/api/capacity/countries', { name, weekend: [6, 7] }))).id;
  const [a, b] = [await country('Aland'), await country('Bland')];
  const move = (seen: string | null, countryId: string) => s.admin('POST', '/api/organisation/country', { people: [{ id, countryId: seen }], countryId });
  await ok(move(null, a));
  await refused(move(null, b), /Omar/);
  await ok(move(a, b));
});
