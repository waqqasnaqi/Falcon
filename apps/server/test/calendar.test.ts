import { afterEach, beforeEach, expect, it } from 'vitest';
import { referencePlan, start, type Reply } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>, p: Awaited<ReturnType<typeof referencePlan>>;
beforeEach(async () => { s = await start(); p = await referencePlan(s.admin); });
afterEach(() => s.close());
const ok = async (r: Promise<Reply>) => { const x = await r; expect(x.body, JSON.stringify(x.body)).toBeTruthy(); expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const cost = async (plan = p.plan) => (await ok(s.admin('GET', `/api/plans/${plan}/project`))).costs.total;
const settings = (plan = p.plan) => ok(s.admin('GET', `/api/plans/${plan}/settings`));
const change = (changes: Record<string, { from: unknown; to: unknown }>, plan = p.plan) => s.admin('PATCH', `/api/plans/${plan}/settings`, { changes });

it('takes a public holiday in Capacity off the cost of a plan that follows it', async () => {
  expect(await cost()).toBe('27500.00');
  const { revision } = (await settings()).plan;
  await ok(s.admin('POST', '/api/capacity/holidays', { lines: '2027-04-05, Spring holiday' }));
  expect(await cost()).toBe('26250.00');
  // Open pages notice through the revision, and the history says why the cost moved.
  expect((await settings()).plan.revision).toBe(revision + 1);
  const { entries } = await ok(s.admin('GET', `/api/plans/${p.plan}/history`));
  expect(entries[0]).toMatchObject({ record: 'plan calendar', label: 'Standard calendar', changes: { inCapacity: 'Spring holiday added' } });
  const { holidays } = await ok(s.admin('GET', '/api/capacity/settings'));
  await ok(s.admin('DELETE', `/api/capacity/holidays/${holidays[0].id}`));
  expect(await cost()).toBe('27500.00');
});

it('follows a country, or keeps a calendar of its own that Capacity does not touch', async () => {
  const { id: country } = await ok(s.admin('POST', '/api/capacity/countries', { name: 'Egypt', weekend: [5, 6] }));
  await ok(s.admin('POST', '/api/capacity/holidays', { countryId: country, lines: '2027-04-05, Sham El-Nessim\n2027-04-25, Sinai Day' }));
  expect(await cost()).toBe('27500.00');
  await ok(change({ calendar: { from: 'standard', to: country } }));
  // April 2027 without Fridays and Saturdays is 21 days, less two holidays.
  expect(await cost()).toBe('23750.00');
  expect((await ok(s.admin('GET', '/api/capacity/settings'))).followers).toEqual({ [country]: 1, standard: 1 });
  // Its own calendar starts as a copy, so the cost stays until something changes.
  await ok(change({ calendar: { from: country, to: 'own' } }));
  expect(await cost()).toBe('23750.00');
  await ok(s.admin('POST', '/api/capacity/holidays', { countryId: country, lines: '2027-04-06, Extra' }));
  expect(await cost()).toBe('23750.00');
  expect(await ok(s.admin('POST', `/api/plans/${p.plan}/holidays`, { lines: '2027-04-07, Offsite\nnonsense\n2027-04-05, Again' }))).toMatchObject({ added: 1, skipped: [{ line: 'nonsense' }, { reason: 'Already a holiday' }] });
  expect(await cost()).toBe('22500.00');
  await ok(change({ weekend: { from: [5, 6], to: [6, 7] } }));
  // 22 weekdays, less Monday 5th and Wednesday 7th. The 25th is now a Sunday.
  expect(await cost()).toBe('25000.00');
  await ok(s.admin('DELETE', `/api/plans/${p.plan}/holidays/2027-04-07`));
  expect(await cost()).toBe('26250.00');
  await ok(change({ calendar: { from: 'own', to: 'standard' } }));
  expect(await cost()).toBe('27500.00');
  expect((await s.admin('POST', `/api/plans/${p.plan}/holidays`, { lines: '2027-04-07, Offsite' })).status).toBe(422);
  expect((await change({ weekend: { from: [6, 7], to: [5] } })).status).toBe(422);
  expect((await change({ calendar: { from: 'standard', to: crypto.randomUUID() } })).status).toBe(404);
});

it('uses the hours in a working day for hourly rates', async () => {
  await ok(s.admin('POST', `/api/plans/${p.plan}/roles/${p.dev}/rates`, { startDate: '2027-04-01', amount: '125', currency: 'AED', unit: 'hour' }));
  expect(await cost()).toBe('27500.00');
  await ok(change({ hoursPerDay: { from: '8', to: '7.5' } }));
  // Developers now cost 937.50 a day: 22 days, plus the testers' 5,500.
  expect(await cost()).toBe('26125.00');
  for (const to of ['0', '24.5', '7.123', 'x', '']) expect((await change({ hoursPerDay: { from: '7.5', to } })).status).toBe(422);
  expect((await change({ hoursPerDay: { from: '8', to: '6' } })).status).toBe(409);
  const { entries } = await ok(s.admin('GET', `/api/plans/${p.plan}/history`));
  expect(entries[0]).toMatchObject({ record: 'plan settings', changes: { hoursPerDay: { from: 8, to: 7.5 } } });
});

it('keeps the calendar of plans that existed before, and of versions saved then', async () => {
  // As the upgrade leaves a plan that existed already.
  await s.db.updateTable('plan').set({ own_calendar: true }).where('id', '=', p.plan).execute();
  const { id: version } = await ok(s.admin('POST', `/api/plans/${p.plan}/versions`, { name: 'Before' }));
  await ok(s.admin('POST', '/api/capacity/holidays', { lines: '2027-04-05, Spring holiday' }));
  expect(await cost()).toBe('27500.00');
  await ok(change({ calendar: { from: 'own', to: 'standard' } }));
  expect(await cost()).toBe('26250.00');
  await ok(s.admin('POST', `/api/plans/${p.plan}/versions/${version}/restore`, {}));
  expect(await cost()).toBe('27500.00');
  expect((await settings()).calendar).toBe('own');
});

it('copies the choice to duplicates and to plans that copy its setup', async () => {
  const { id: country } = await ok(s.admin('POST', '/api/capacity/countries', { name: 'Egypt', weekend: [5, 6] }));
  await ok(change({ calendar: { from: 'standard', to: country }, hoursPerDay: { from: '8', to: '7' } }));
  const { id: twin } = await ok(s.admin('POST', `/api/plans/${p.plan}/duplicate`, { name: 'Twin' }));
  const { id: next } = await ok(s.admin('POST', '/api/plans', { name: 'Next', currency: 'AED', startDate: '2028-01-01', endDate: '2028-12-31', copySetupFrom: p.plan }));
  for (const id of [twin, next]) expect(await settings(id)).toMatchObject({ calendar: country, hoursPerDay: '7' });
  // Nothing may be left pointing at a calendar that is gone.
  expect((await s.admin('DELETE', `/api/capacity/countries/${country}`)).body.message).toMatch(/^The plan \w+ follows the calendar of Egypt/);
  await ok(s.admin('POST', `/api/plans/${twin}/versions`, { name: 'With Egypt' }));
  for (const id of [p.plan, twin, next]) await ok(change({ calendar: { from: country, to: 'standard' } }, id));
  expect((await s.admin('DELETE', `/api/capacity/countries/${country}`)).body.message).toMatch(/saved version With Egypt of Twin/i);
});

it('lets only people with the plan settings page change them', async () => {
  const viewer = await s.member('Plan viewers');
  expect((await viewer('PATCH', `/api/plans/${p.plan}/settings`, { changes: { hoursPerDay: { from: '8', to: '7' } } })).status).toBe(403);
  expect((await viewer('POST', `/api/plans/${p.plan}/holidays`, { lines: '2027-04-07, X' })).status).toBe(403);
});
