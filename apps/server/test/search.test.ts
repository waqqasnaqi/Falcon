import { afterAll, beforeAll, expect, it } from 'vitest';
import type { SearchView } from '@falcon/shared';
import { start, referencePlan, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof start>>;
let plan: Awaited<ReturnType<typeof referencePlan>>;
beforeAll(async () => {
  t = await start();
  plan = await referencePlan(t.admin);
  await ok(t.admin('POST', `/api/plans/${plan.plan}/milestones`, { name: 'Card launch', targetDate: '2027-05-01', status: 'Planned' }));
  await ok(t.admin('POST', '/api/people', { name: 'Nadia Card', typeId: plan.typeId, employeeId: 'E-77', email: 'secret@example.com' }));
});
afterAll(() => t.close());

const ok = async (r: ReturnType<Client>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const search = async (c: Client, q: string): Promise<SearchView['groups']> => (await ok(c('GET', `/api/search?${new URLSearchParams({ q })}`))).groups;
const names = async (c: Client, q: string) => (await search(c, q)).map((g) => [g.kind, ...g.results.map((r) => r.name)]);

it('finds every kind of record, with what is needed to open it', async () => {
  expect(await names(t.admin, 'CARD')).toEqual([['line', 'Card rails'], ['milestone', 'Card launch'], ['person', 'Nadia Card']]);
  expect((await search(t.admin, 'card'))[0]!.results[0]).toEqual({ id: plan.line, name: 'Card rails', detail: 'Build', status: 'Not Started', date: null, planId: plan.plan, planName: 'Payments' });
  expect(await names(t.admin, 'squad')).toEqual([['team', 'Squad']]);
  expect(await names(t.admin, 'e-77')).toEqual([['person', 'Nadia Card']]);
});

it('takes words in any order, but does not list everything in a plan for its name', async () => {
  expect(await names(t.admin, 'payments  rails card')).toEqual([['line', 'Card rails']]);
  expect(await names(t.admin, 'payments')).toEqual([['plan', 'Payments']]);
  expect(await names(t.admin, 'card nothing')).toEqual([]);
  // Characters that mean something to a database are only text here.
  for (const q of ['%', '_', "' or 1=1 --", '*']) expect(await names(t.admin, q)).toEqual([]);
});

it('puts the closest names first and says when there are more', async () => {
  for (const name of ['Old Zebra', 'Prezebra', 'Zebra crossing', 'A', 'B', 'C', 'D', 'E'].map((n) => (n.length > 1 ? n : `${n} zebra`))) await ok(t.admin('POST', `/api/plans/${plan.plan}/lines`, { name, workstream: 'Animals', startDate: '2027-04-01', endDate: '2027-04-30' }));
  const [lines] = await search(t.admin, 'zebra');
  expect(lines!.results.map((r) => r.name)).toEqual(['Zebra crossing', 'A zebra', 'B zebra', 'C zebra', 'D zebra', 'E zebra']);
  expect(lines!.more).toBe(true);
  const old = (await search(t.admin, 'old zebra'))[0]!;
  expect([old.results.length, old.more]).toEqual([1, false]);
  await ok(t.admin('POST', `/api/plans/${plan.plan}/lines/${old.results[0]!.id}/archived`, { archived: true }));
  expect(await search(t.admin, 'old zebra')).toEqual([]);
});

it('finds only what each person can open, and never by contact details', async () => {
  expect((await t.anonymous('GET', '/api/search?q=card')).status).toBe(401);
  expect(await names(t.admin, 'secret@example.com')).toEqual([]);
  const kinds = async (group: string) => { const c = await t.member(group); return [...(await names(c, 'card')), ...(await names(c, 'payments')), ...(await names(c, 'squad'))].map(([kind]) => kind); };
  expect(await kinds('Team members')).toEqual([]);
  expect(await kinds('Plan viewers')).toEqual(expect.arrayContaining(['line', 'milestone', 'plan', 'team']));
  const viewer = await t.member('Plan viewers');
  const mayOpen = (await viewer('GET', '/api/people')).status === 200;
  expect((await names(viewer, 'nadia')).length > 0).toBe(mayOpen);
});

it('refuses an empty or very long search', async () => {
  for (const q of ['', '   ', 'x'.repeat(101)]) expect((await t.admin('GET', `/api/search?${new URLSearchParams({ q })}`)).status).toBe(422);
});

it('says who can book leave, so it is only offered to them', async () => {
  const can = async (c: Client) => (await ok(c('GET', '/api/session'))).canBookLeave;
  expect(await can(t.admin)).toBe(true);
  const member = await t.member('Team members');
  expect(await can(member)).toBe(false);
  expect((await ok(member('GET', '/api/leave'))).canBook).toBe(false);
});
