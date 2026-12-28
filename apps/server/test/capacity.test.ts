import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import { capacityFilter } from '@falcon/shared';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { MIGRATIONS, referencePlan, start, type Client } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>;
let manager: Client, member: Client, planner: Client, me: string, colleague: string, typeId: string, types: Record<string, string>;
let n = 0;
const ok = async (r: ReturnType<Client>) => { const x = await r; expect(x.body?.message).toBeUndefined(); return x.body; };
const no = async (r: ReturnType<Client>, status = 422) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(status); return x.body.message as string; };
const person = async (name = `Person ${++n}`, extra: object = {}) => (await ok(s.admin('POST', '/api/people', { name, typeId, ...extra }))).id as string;
const unit = async (kind: string, name: string, parentId: string | null = null) => (await ok(manager('POST', '/api/organisation/units', { kind, name, parentId }))).id as string;
/** Sends what the page would: the teams each person is shown in on that date. */
const place = async (personIds: string[], startDate: string, teams: object[], c = manager) => {
  const shown = new Map<string, any>((await ok(manager('GET', '/api/organisation'))).people.map((p: any) => [p.id, p]));
  const teamsOn = (id: string) => { const sets = shown.get(id)?.sets ?? []; return ((sets.findLast((x: any) => x.startDate <= startDate) ?? sets[0])?.teams ?? []).map(({ teamId, share }: any) => ({ teamId, share })); };
  return c('POST', '/api/organisation/placements', { people: personIds.map((id) => ({ id, teams: teamsOn(id) })), startDate, teams });
};
const days = async (query: string, c = manager) => ok(c('GET', `/api/capacity/days?${query}`));
const leave = (body: object, c = manager) => c('POST', '/api/leave', { typeId: types['Annual leave'], ...body });
const people = (rows: any[]): any[] => rows.flatMap((r) => (r.kind === 'person' ? [r] : people(r.children)));
beforeAll(async () => {
  s = await start();
  [manager, member, planner] = [await s.member('Capacity managers'), await s.member('Team members'), await s.member('Plan managers')];
  typeId = (await ok(s.admin('GET', '/api/people'))).types.find((t: any) => t.name === 'FTE').id;
  types = Object.fromEntries((await ok(manager('GET', '/api/capacity/settings'))).types.map((t: any) => [t.name, t.id]));
  [me, colleague] = [await person('Maryam'), await person('Omar')];
  const account = (await ok(s.admin('GET', '/api/users'))).users.find((u: any) => u.username === 'user2');
  await ok(s.admin('PATCH', `/api/users/${account.id}`, { changes: { personId: { from: null, to: me } } }));
});
afterAll(() => s.close());

it('lets people book their own leave, and only that', async () => {
  const { id } = await ok(leave({ startDate: '2099-03-02', endDate: '2099-03-03', endHalf: true, note: 'Dentist' }, member));
  await no(leave({ personId: colleague, startDate: '2099-03-02', endDate: '2099-03-02' }, member), 403);
  const { id: theirs } = await ok(leave({ personId: colleague, startDate: '2099-03-04', endDate: '2099-03-04', typeId: types['Sick leave'], note: 'Surgery' }));
  await no(member('DELETE', `/api/leave/${theirs}`), 404);
  await no(member('PATCH', `/api/leave/${theirs}`, { changes: { note: { from: 'x', to: 'y' } } }), 404);
  const view = await ok(member('GET', '/api/leave?on=2099-03-15'));
  expect(view.people.map((p: any) => [p.name, p.leave[0]?.detail])).toEqual([['Maryam', { typeId: types['Annual leave'], type: 'Annual leave', note: 'Dentist' }], ['Omar', undefined]]);
  expect(view.people[0].leave[0].days).toBe(1.5);
  expect(view.everyone).toEqual([]);
  // Filtering by type must not answer what the page hides.
  const guess = await ok(member('GET', `/api/leave?on=2099-03-15&leaveType=${types['Annual leave']}`));
  expect(guess).toEqual(view);
  expect((await ok(manager('GET', `/api/leave?on=2099-03-15&leaveType=${types['Annual leave']}`))).people.map((p: any) => p.name)).toEqual(['Maryam']);
  const file = await s.app.inject({ method: 'GET', url: '/api/excel/leave?on=2099-03-15' });
  expect(file.statusCode).toBe(401);
  await ok(member('PATCH', `/api/leave/${id}`, { changes: { note: { from: 'Dentist', to: 'Clinic' }, typeId: { from: types['Annual leave'], to: types['Sick leave'] } } }));
  const kept = JSON.stringify(await s.db.selectFrom('audit_entry').selectAll().where('record', '=', 'leave').execute());
  expect(kept).toContain('2099-03-02');
  expect(kept).not.toMatch(/Dentist|Clinic|Surgery|Sick|Annual/);
  expect(await no(leave({ startDate: '2099-05-04', endDate: '2099-05-04' }, await s.member('Team members')))).toMatch(/not linked to you/);
});
it('checks leave dates, and closes leave that has started', async () => {
  const book = (startDate: string, endDate: string, extra: object = {}, c = manager) => leave({ personId: colleague, startDate, endDate, ...extra }, c);
  expect(await no(book('2099-06-05', '2099-06-01'))).toBeTruthy();
  expect(await no(book('2099-06-06', '2099-06-07'))).toMatch(/no working days/);
  expect(await no(book('2099-01-01', '2099-06-01'))).toMatch(/at most 60 calendar days/);
  expect(await no(book('2099-06-01', '2099-06-01', { startHalf: true, endHalf: true }))).toMatch(/morning/);
  await ok(book('2099-06-01', '2099-06-01', { endHalf: true }));
  expect(await no(book('2099-06-01', '2099-06-02'))).toMatch(/overlaps leave/);
  await ok(book('2099-06-01', '2099-06-02', { startHalf: true }));
  const leaver = await person('Leaver', { startDate: '2027-01-01', endDate: '2027-06-30' });
  expect(await no(leave({ personId: leaver, startDate: '2027-06-28', endDate: '2027-07-02' }))).toMatch(/leaves on 30 Jun 2027/);
  expect(await no(leave({ startDate: '2020-03-02', endDate: '2020-03-02' }, member), 403)).toMatch(/started before today/);
  const { id } = await ok(leave({ personId: me, startDate: '2020-03-02', endDate: '2020-03-02' }));
  await no(member('DELETE', `/api/leave/${id}`), 403);
  await ok(manager('PATCH', '/api/capacity/settings', { changes: { pastLeaveOpen: { from: false, to: true } } }));
  await ok(member('DELETE', `/api/leave/${id}`));
  await ok(manager('PATCH', '/api/capacity/settings', { changes: { pastLeaveOpen: { from: true, to: false } } }));
});
it('adds the holidays it can read and explains the rest', async () => {
  const report = await ok(manager('POST', '/api/capacity/holidays', { lines: '2098-12-02, National Day\n3 Dec 2098, National Day holiday\n2098-12-02, Again\n02/12/2098, Unclear\n2098-02-30, Never' }));
  expect(report.added).toBe(2);
  expect(report.skipped.map((x: any) => x.reason)).toEqual(['Already a holiday', expect.stringMatching(/Write it as/), 'That date does not exist']);
  await no(member('POST', '/api/capacity/holidays', { lines: '2098-12-04, x' }), 403);
});
it('keeps the organisation in order, and moves people together or not at all', async () => {
  const [portfolio, area] = [await unit('portfolio', 'Digital'), await unit('area', 'Retail')];
  const team = await unit('team', 'Cards', area);
  await ok(manager('PATCH', `/api/organisation/units/${area}`, { changes: { parentId: { from: null, to: portfolio } } }));
  await no(manager('POST', '/api/organisation/units', { kind: 'team', name: 'Wrong', parentId: portfolio }));
  expect(await no(manager('POST', '/api/organisation/units', { kind: 'team', name: 'cards' }))).toMatch(/already in use/);
  const [a, b] = [await person(), await person()];
  await no(place([a, '00000000-0000-4000-8000-000000000000'], '2027-01-01', [{ teamId: team, share: 100 }]), 404);
  await no(place([a], '2027-01-01', [{ teamId: team, share: 60 }, { teamId: await unit('team', 'Loans'), share: 41 }]));
  await no(place([a], '2027-01-01', [{ teamId: area, share: 60 }]));
  expect((await ok(manager('GET', '/api/organisation'))).people.find((p: any) => p.id === a).sets).toEqual([]);
  await ok(place([a, b], '2027-01-01', [{ teamId: team, share: 60 }]));
  await ok(place([a], '2027-03-01', []));
  const row = (await ok(manager('GET', `/api/organisation`))).people.find((p: any) => p.id === a);
  expect(row.sets).toEqual([{ startDate: '2027-01-01', teams: [{ teamId: team, name: 'Cards', share: 60 }] }, { startDate: '2027-03-01', teams: [] }]);
  expect(await no(manager('DELETE', `/api/organisation/units/${team}`))).toMatch(/people in it/);
  expect(await no(manager('DELETE', `/api/organisation/units/${portfolio}`))).toMatch(/still contains Retail/);
  await no(place([a], '2027-01-01', [], planner), 403);
});
it('makes PIs whose sprints follow their dates until someone arranges them', async () => {
  const { id } = await ok(manager('POST', '/api/capacity/pis', { name: 'PI 1', startDate: '2027-01-04', endDate: '2027-03-31' }));
  const get = async () => (await ok(manager('GET', '/api/capacity/pis'))).pis.find((p: any) => p.id === id);
  const edit = (changes: object, extra: object = {}) => manager('PATCH', `/api/capacity/pis/${id}`, { changes, ...extra });
  const first = await get();
  expect(first.sprints.map((x: any) => [x.name, x.workingDays])).toEqual([...[1, 2, 3, 4, 5, 6].map((i) => [`Sprint ${i}`, 10]), ['Firebreak', 3]]);
  expect(await no(manager('POST', '/api/capacity/pis', { name: 'Other', startDate: '2027-03-31', endDate: '2027-04-30' }))).toMatch(/overlaps PI 1/);
  await no(manager('POST', '/api/capacity/pis', { name: 'pi 1', startDate: '2028-01-03', endDate: '2028-01-31' }));
  const last = first.sprints[6].id, someone = await person();
  const override = (changes: object, c = manager) => c('PATCH', `/api/capacity/pis/${id}/sprints/${last}/people/${someone}`, { changes, reason: 'Support duty' });
  await no(override({ allocation: { from: null, to: 50 } }, member), 403);
  await no(override({ adjustment: { from: null, to: 0.25 } }));
  await ok(override({ allocation: { from: null, to: 50 } }));
  expect(await no(manager('DELETE', `/api/capacity/pis/${id}`))).toMatch(/1 change to/);
  const shorter = { endDate: { from: '2027-03-31', to: '2027-03-26' } };
  expect((await edit(shorter)).body.code).toBe('overrides-lost');
  expect((await get()).sprints).toHaveLength(7);
  await ok(edit(shorter, { confirmed: true }));
  expect((await get()).sprints.map((x: any) => x.id)).toEqual(first.sprints.slice(0, 6).map((x: any) => x.id));
  const sprints = (await get()).sprints.map(({ id: i, name, startDate, endDate, activeCapacity }: any) => ({ id: i, name, startDate, endDate, activeCapacity }));
  await ok(edit({ sprints: { from: sprints, to: sprints.with(0, { ...sprints[0], endDate: '2027-01-13', activeCapacity: 80 }) } }));
  expect((await get()).customised).toBe(true);
  expect(await no(edit({ endDate: { from: '2027-03-26', to: '2027-03-19' } }))).toMatch(/Sprint 6 is outside/);
  expect((await edit({ sprints: { from: sprints, to: sprints.slice(1) } })).status).toBe(409);
  await ok(manager('POST', `/api/capacity/pis/${id}/reset`, {}));
  expect((await get()).customised).toBe(false);
  const { id: next } = await ok(manager('POST', '/api/capacity/pis', { name: 'PI 2', startDate: '2027-04-01', endDate: '2027-04-30' }));
  const status = (x: string, to: string) => manager('POST', `/api/capacity/pis/${x}/status`, { status: to });
  await no(status(id, 'Closed'));
  await ok(status(id, 'Active'));
  expect(await no(status(next, 'Active'))).toMatch(/PI 1 is active/);
  await ok(status(id, 'Closed')); await ok(status(next, 'Active')); await ok(status(next, 'Closed')); await ok(status(next, 'Active')); await ok(status(next, 'Closed'));
  await no(edit({ name: { from: 'PI 1', to: 'Changed' } }));
  await ok(status(next, 'Active'));
  await ok(manager('DELETE', `/api/capacity/pis/${next}`));
  await ok(status(id, 'Active'));
  await ok(manager('DELETE', `/api/capacity/pis/${id}`));
});
it('adds up the same by day, sprint, month and quarter, and keeps a closed PI as it was', async () => {
  const [area] = [await unit('area', 'Payments')], [x, y] = [await unit('team', 'Rails', area), await unit('team', 'Wallet', area)];
  const a = await person('Aisha');
  await ok(place([a], '2027-01-01', [{ teamId: x, share: 50 }, { teamId: y, share: 50 }]));
  await ok(manager('POST', '/api/capacity/holidays', { lines: '2027-07-07, Holiday' }));
  const { id } = await ok(manager('POST', '/api/capacity/pis', { name: 'Summer', startDate: '2027-07-05', endDate: '2027-07-30', activeCapacity: 80 }));
  const range = 'q=Aisha&from=2027-06-28&to=2027-08-06';
  const totals = await Promise.all(['day', 'sprint', 'month', 'quarter'].map(async (by) => { const v = await days(`${range}&by=${by}`); return [v.total.available, Number(v.available.reduce((p: number, c: number) => p + c, 0).toFixed(3))]; }));
  expect(new Set(totals.flat())).toEqual(new Set([25.2])); // 10 days outside the PI, and 19 of its 20 at 80%.
  const view = await days(`${range}&by=sprint`);
  expect(view.periods.map((p: any) => p.label)).toEqual(['No sprint', 'Sprint 1', 'Sprint 2', 'No sprint']);
  expect(people(view.rows).map((r) => r.available[1])).toEqual([3.6, 3.6]);
  expect(view.people).toBe(1);
  expect(view.rows[0]).toMatchObject({ name: 'Payments', people: 1, total: 25.2 });
  expect((await days(`${range}&team=${x}`)).total.available).toBe(12.6);
  const sprint = view.periods[1].key;
  await ok(manager('PATCH', `/api/capacity/pis/${id}/sprints/${sprint}/people/${a}`, { changes: { adjustment: { from: null, to: 1 } }, reason: 'Covering' }));
  const explain = async () => (await ok(manager('GET', `/api/capacity/explain?from=2027-07-05&to=2027-07-16&person=${a}`)));
  expect((await explain()).people[0]).toMatchObject({ working: 10, holidays: 1, leave: 0, available: 8.2, segments: [{ active: 80, adjustment: 1, allocation: 100, available: 8.2 }] });
  expect((await explain()).override).toEqual({ allocation: null, adjustment: 1, reason: 'Covering' });
  expect(people((await days(`${range}&show=adjusted&by=sprint`)).rows).map((r) => r.adjusted)).toEqual(Array(2).fill([false, true, false, false]));
  expect((await days(`${range}&min=30`)).people).toBe(0);
  expect(capacityFilter.parse({ min: 5 }).min).toBe('5');
  // Closing keeps every figure, whatever changes afterwards.
  for (const status of ['Active', 'Closed']) await ok(manager('POST', `/api/capacity/pis/${id}/status`, { status }));
  await ok(leave({ personId: a, startDate: '2027-07-01', endDate: '2027-07-09' }));
  await ok(place([a], '2027-07-01', []));
  expect((await explain()).people[0].available).toBe(8.2);
  expect((await days('q=Aisha&from=2027-06-28&to=2027-07-04')).total.available).toBe(3);
  await no(manager('PATCH', `/api/capacity/pis/${id}/sprints/${sprint}/people/${a}`, { changes: { adjustment: { from: 1, to: null } }, reason: 'x' }));
  await ok(manager('DELETE', `/api/organisation/placements/${a}/2027-07-01`));
  await ok(manager('POST', `/api/capacity/pis/${id}/status`, { status: 'Active' }));
  expect((await explain()).people[0].available).toBeCloseTo(5 * 0.8 + 1, 6);
  await ok(manager('POST', '/api/organisation/included', { personIds: [a], included: false }));
  expect((await days(range)).people).toBe(0);
});
it('sets what Committed plans need against what teams have', async () => {
  const p = await referencePlan(planner);
  const team = await unit('team', 'Payments squad');
  await ok(place([await person()], '2027-01-01', [{ teamId: team, share: 100 }]));
  const link = { changes: { organisationTeamId: { from: null, to: team } } };
  await ok(planner('PATCH', `/api/plans/${p.plan}/teams/${p.team}`, link));
  expect(await no(manager('DELETE', `/api/organisation/units/${team}`))).toMatch(/people in it|linked to/);
  const all = await s.admin('GET', '/api/capacity/demand?from=2027-04-01&to=2027-04-30');
  const demand = async (query = '') => (await ok(planner('GET', `/api/capacity/demand?from=2027-04-01&to=2027-04-30&by=month&${query}`)));
  expect(all.status).toBe(200);
  const row = (v: any) => v.teams.find((t: any) => t.id === team);
  expect(row(await demand()).demand).toEqual([0]);
  // Three places at 50% for 22 working days.
  expect(row(await demand(`plan=${p.plan}`))).toMatchObject({ available: [22], demand: [33], sources: [{ plan: 'Payments', team: 'Squad', total: 33 }] });
  await ok(planner('POST', `/api/plans/${p.plan}/committed`, { committed: true }));
  expect(row(await demand('show=short')).demand).toEqual([33]);
  await ok(planner('PATCH', `/api/plans/${p.plan}/teams/${p.team}`, { changes: { organisationTeamId: { from: team, to: null } } }));
  expect((await demand()).unlinked).toMatchObject([{ team: 'Squad', days: 33 }]);
  // Demand needs both Capacity and the project plan. Each of these people has only one of them.
  const viewer = await s.member('Plan viewers');
  for (const url of ['/api/capacity/demand', '/api/excel/capacity/demand']) for (const call of [member, viewer]) await no(call('GET', url), 403);
  // Narrowed to chosen plans and delivery teams, on the page and in Excel.
  const narrow = async (query: string) => { const v = await demand(query); return [v.counted, v.unlinked.map((u: any) => u.team)]; };
  const other = '00000000-0000-4000-8000-000000000000';
  expect(await narrow(`only=${p.plan}&deliveryTeam=${p.team}`)).toEqual([1, ['Squad']]);
  expect([await narrow(`only=${other}`), await narrow(`deliveryTeam=${other}`)]).toEqual([[0, []], [1, []]]);
  expect((await demand(`only=${other}`)).teams).toEqual([]);
  expect((await demand()).deliveryTeams).toEqual([{ id: p.team, name: 'Squad in Payments' }]);
  expect((await ok(viewer('GET', `/api/plans/${p.plan}/catalogue`))).organisationTeams).toEqual([]);
});
it('gives each country its own holidays and weekend, and leaves everyone else as they were', async () => {
  const country = (body: object, c = manager) => c('POST', '/api/capacity/countries', body);
  const set = async (ids: string[], countryId: string | null, c = manager) => { const shown = new Map<string, any>((await ok(manager('GET', '/api/organisation'))).people.map((p: any) => [p.id, p.countryId])); return c('POST', '/api/organisation/country', { people: ids.map((id) => ({ id, countryId: shown.get(id) ?? null })), countryId }); };
  await ok(manager('POST', '/api/capacity/holidays', { lines: '2031-09-23, Shared holiday' }));
  const { id: india } = await ok(country({ name: 'India', weekend: [6, 7] }));
  const { id: egypt } = await ok(country({ name: 'Egypt', weekend: [5, 6], copyFrom: 'standard' }));
  expect(await no(country({ name: 'india', weekend: [6, 7] }))).toMatch(/already in use/);
  await no(country({ name: 'Nowhere', weekend: [1, 2, 3, 4, 5, 6, 7] }));
  await no(country({ name: 'Elsewhere', weekend: [6, 7] }, member), 403);
  // The same date can be a holiday in more than one place, but only once in each.
  expect((await ok(manager('POST', '/api/capacity/holidays', { countryId: india, lines: '2031-09-23, Diwali\n2031-09-23, Again\n2031-09-24, Second day' }))).skipped).toHaveLength(1);
  await no(manager('POST', '/api/capacity/holidays', { countryId: typeId, lines: '2031-01-01, x' }), 404);
  const [a, b, c] = [await person('Calendar Asha', { countryId: india }), await person('Calendar Basma'), await person('Calendar Carl')];
  const team = await unit('team', 'Calendar team');
  await ok(place([a, b, c], '2027-01-01', [{ teamId: team, share: 100 }]));
  await no(set([b], egypt, member), 403);
  await no(set([b], typeId), 404);
  await ok(set([b], egypt));
  const { id: pi } = await ok(manager('POST', '/api/capacity/pis', { name: 'Countries', startDate: '2031-09-01', endDate: '2031-09-30' }));
  // Monday to Friday for Asha and Carl; Sunday to Thursday for Basma, whose Sundays belong to the sprint before.
  const figures = async (query: string) => Object.fromEntries(people((await days(`q=Calendar&from=2031-09-01&to=2031-09-30&${query}`)).rows).map((r) => [r.name.slice(9), r.total]));
  const expected = { Asha: 20, Basma: 21, Carl: 21 };
  for (const by of ['day', 'sprint', 'month', 'quarter']) expect(await figures(`by=${by}`), by).toEqual(expected);
  const bySprint = await days('q=Calendar&from=2031-09-01&to=2031-09-30&by=sprint');
  expect(bySprint.periods.map((p: any) => [p.label, p.to])).toEqual([['Sprint 1', '2031-09-14'], ['Sprint 2', '2031-09-28'], ['Firebreak', '2031-09-30']]);
  expect(people(bySprint.rows).find((r) => r.name.endsWith('Basma')).available).toEqual([10, 9, 2]);
  // Extra days for a sprint cover its last Sunday too, and are not lost or counted twice.
  await ok(manager('PATCH', `/api/capacity/pis/${pi}/sprints/${bySprint.periods[0].key}/people/${b}`, { changes: { adjustment: { from: null, to: 2 } }, reason: 'Release' }));
  expect((await figures('by=sprint')).Basma).toBe(23);
  expect((await ok(manager('GET', `/api/capacity/explain?from=2031-09-01&to=2031-09-14&person=${b}`)))).toMatchObject({ people: [{ available: 12 }], override: { adjustment: 2 } });
  await ok(manager('PATCH', `/api/capacity/pis/${pi}/sprints/${bySprint.periods[0].key}/people/${b}`, { changes: { adjustment: { from: 2, to: null } }, reason: 'x' }));
  const dates = async (query: string) => (await days(`q=Calendar&by=day&from=2031-09-05&to=2031-09-08&${query}`)).periods.map((p: any) => p.from.slice(8));
  expect(await dates('')).toEqual(['05', '07', '08']);
  expect(await dates(`country=${egypt}`)).toEqual(['07', '08']);
  expect(await figures(`by=month&country=${india}`)).toEqual({ Asha: 20 });
  expect(await figures('by=month&country=none')).toEqual({ Carl: 21 });
  expect((await ok(manager('GET', `/api/organisation?country=${egypt}`))).people.map((p: any) => p.name)).toEqual(['Calendar Basma']);
  expect((await ok(s.admin('GET', `/api/people?country=${india}`))).people.map((p: any) => p.country)).toEqual(['India']);
  // Demand has the same columns, so the two pages agree.
  expect((await ok(planner('GET', `/api/capacity/demand?from=2031-09-01&to=2031-09-30&by=sprint&team=${team}`))).teams[0]).toMatchObject({ total: { available: 62 } });
  // Leave: a Sunday counts in Egypt only, and a holiday in India only.
  expect(await no(leave({ personId: c, startDate: '2031-09-07', endDate: '2031-09-07' }))).toMatch(/no working days/);
  await ok(leave({ personId: b, startDate: '2031-09-07', endDate: '2031-09-07' }));
  for (const x of [a, c]) await ok(leave({ personId: x, startDate: '2031-09-24', endDate: '2031-09-25' }));
  const page = await ok(manager('GET', '/api/leave?on=2031-09-01&q=Calendar'));
  expect(page.people.map((p: any) => [p.name.slice(9), p.leave[0].days])).toEqual([['Asha', 1], ['Basma', 1], ['Carl', 2]]);
  expect((await ok(manager('GET', `/api/leave?on=2031-09-01&country=${egypt}`))).people).toHaveLength(1);
  const active = (await ok(manager('GET', '/api/capacity/pis'))).pis.find((p: any) => p.status === 'Active');
  if (active) await ok(manager('POST', `/api/capacity/pis/${active.id}/status`, { status: 'Closed' }));
  // A closed PI keeps its figures, even for days that are now a weekend for everyone.
  for (const status of ['Active', 'Closed']) await ok(manager('POST', `/api/capacity/pis/${pi}/status`, { status }));
  const before = await figures('by=month');
  expect(await no(manager('DELETE', `/api/capacity/countries/${egypt}`))).toMatch(/1 person is in Egypt/);
  await ok(set([a, b], null));
  for (const id of [india, egypt]) await ok(manager('DELETE', `/api/capacity/countries/${id}`));
  for (const by of ['day', 'sprint', 'month']) expect(await figures(`by=${by}`), by).toEqual(before);
  expect((await ok(manager('GET', '/api/capacity/settings'))).holidays.filter((h: any) => h.date.startsWith('2031'))).toMatchObject([{ name: 'Shared holiday', countryId: null }]);
  const log = JSON.stringify(await s.db.selectFrom('audit_entry').select(['label', 'changes']).where('record', '=', 'person').where('label', 'like', 'Calendar%').execute());
  expect(log).toContain('"country":"India"');
  expect(log).toContain('"country":"Egypt"');
  expect(log).not.toContain(india);
});
it('exports every page', async () => {
  for (const path of ['leave', 'leave?view=list&when=all', 'capacity/days', 'capacity/demand', 'capacity/pis', 'organisation', 'capacity/settings']) {
    const sign = await s.app.inject({ method: 'POST', url: '/api/sign-in', payload: { username: 'Admin', password: 'correct horse battery' } });
    const r = await s.app.inject({ method: 'GET', url: `/api/excel/${path}`, headers: { cookie: String(sign.headers['set-cookie']).split(';')[0]! } });
    expect([path, r.statusCode]).toEqual([path, 200]);
  }
});
it('shows capacity managers the work behind demand, without costs or anything else in plans', async () => {
  const { plan } = await referencePlan(planner);
  await ok(manager('GET', '/api/capacity/demand'));
  const project = await ok(manager('GET', `/api/plans/${plan}/project`));
  expect(project.lines).toHaveLength(1);
  expect(JSON.stringify(project)).not.toMatch(/"costs":\{|"rate/);
  await no(manager('POST', `/api/plans/${plan}/lines`, { name: 'X', workstream: 'Y', startDate: '2027-04-01', endDate: '2027-04-30' }), 403);
  for (const page of ['overview', 'cost', 'budget', 'history']) await no(manager('GET', `/api/plans/${plan}/${page}`), 403);
  await no(manager('GET', '/api/plans'), 403);
});
it('opens availability in a Falcon that is already in use, unless someone changed what the role sees in plans', async () => {
  const migration = readFileSync(`${MIGRATIONS}/013_availability_for_capacity_managers.sql`, 'utf8');
  const { id } = await s.db.selectFrom('access_role').select('id').where('name', '=', 'Capacity manager').executeTakeFirstOrThrow();
  const after = async (pages: Record<string, string>, capability?: string) => {
    await sql`delete from role_page_level where role_id = ${id}`.execute(s.db); await sql`delete from role_capability_level where role_id = ${id} and capability = 'plan'`.execute(s.db);
    if (capability) await sql`insert into role_capability_level values (${id}, 'plan', ${capability})`.execute(s.db);
    for (const [page, level] of Object.entries(pages)) await sql`insert into role_page_level values (${id}, ${page}, ${level})`.execute(s.db);
    await sql.raw(migration).execute(s.db);
    return Object.fromEntries((await sql<{ page: string; level: string }>`select page, level from role_page_level where role_id = ${id}`.execute(s.db)).rows.map((r) => [r.page, r.level]));
  };
  const untouched: Record<string, string>[] = [{}, { 'plan.project': 'none' }, { 'plan.project': 'read', 'plan.resourcing': 'none' }, { 'plan.project': 'read', 'plan.cost': 'read' }];
  for (const kept of untouched) expect(await after(kept)).toEqual(kept);
  expect(await after({ 'plan.project': 'read' }, 'read')).toEqual({ 'plan.project': 'read' });
  expect(await after({ 'plan.project': 'read' }, 'none')).toEqual({ 'plan.project': 'read', 'plan.resourcing': 'read' });
});
it('opens demand in a Falcon that is already in use, unless someone gave the role plan access', async () => {
  const migration = readFileSync(`${MIGRATIONS}/008_demand_for_capacity_managers.sql`, 'utf8');
  const { id } = await s.db.selectFrom('access_role').select('id').where('name', '=', 'Capacity manager').executeTakeFirstOrThrow();
  const after = async (capability: string | null, page: string | null) => {
    await sql`delete from role_page_level where role_id = ${id}`.execute(s.db); await sql`delete from role_capability_level where role_id = ${id} and capability = 'plan'`.execute(s.db);
    if (capability) await sql`insert into role_capability_level values (${id}, 'plan', ${capability})`.execute(s.db);
    if (page) await sql`insert into role_page_level values (${id}, 'plan.project', ${page})`.execute(s.db);
    await sql.raw(migration).execute(s.db);
    return (await sql<{ level: string }>`select level from role_page_level where role_id = ${id}`.execute(s.db)).rows.map((r) => r.level);
  };
  expect(await after(null, null)).toEqual(['read']);
  expect(await after('none', null)).toEqual(['read']);
  expect(await after('write', null)).toEqual([]);
  expect(await after(null, 'none')).toEqual(['none']);
});
