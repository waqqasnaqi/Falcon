import { afterEach, beforeEach, expect, it } from 'vitest';
import { referencePlan, start, type Reply } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>, p: Awaited<ReturnType<typeof referencePlan>>, group: string, inner: string, second: string;
const ok = async (r: Promise<Reply>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
beforeEach(async () => {
  s = await start(); p = await referencePlan(s.admin);
  const at = `/api/plans/${p.plan}`;
  group = (await ok(s.admin('POST', `${at}/groups`, { name: 'Platform', parentId: null }))).id; inner = (await ok(s.admin('POST', `${at}/groups`, { name: 'Cloud', parentId: group }))).id;
  second = (await ok(s.admin('POST', `${at}/lines`, { name: 'Hosting', workstream: 'Run', startDate: '2027-04-01', endDate: '2027-06-30', costGroupId: inner }))).id;
  await ok(s.admin('POST', `${at}/lines/${second}/items`, { name: 'Servers', amount: '1000', currency: 'AED', quantity: '1', unit: 'month', yearlyIncrease: '0', costGroupId: null }));
});
afterEach(() => s.close());
const cost = (query = '') => ok(s.admin('GET', `/api/plans/${p.plan}/cost?${query}`));
const rows = async (query: string) => (await cost(query)).costs.rows.map((r: any) => [r.name, r.total]);

it('splits the same total in every way', async () => {
  expect(await rows('split=group')).toEqual([['Not in a cost group', '27500.00'], ['Cloud', '3000.00']]);
  expect(await rows('split=team')).toEqual([['Squad', '27500.00'], ['Other costs', '3000.00']]);
  expect(await rows('split=role')).toEqual([['Developer', '22000.00'], ['Tester', '5500.00'], ['Other costs', '3000.00']]);
  expect(await rows('split=grade')).toEqual([['Grade 8', '22000.00'], ['Grade 7', '5500.00'], ['Other costs', '3000.00']]);
  expect(await rows('split=type')).toEqual([['FTE', '27500.00'], ['Other costs', '3000.00']]);
  expect(await rows('split=kind')).toEqual([['People', '27500.00'], ['Other costs', '3000.00']]);
  expect(await rows('split=workstream')).toEqual([['Build', '27500.00'], ['Run', '3000.00']]);
  const project = (await ok(s.admin('GET', `/api/plans/${p.plan}/project`))).costs.total;
  for (const split of ['group', 'workstream', 'line', 'team', 'role', 'grade', 'type', 'kind']) {
    const { costs, periods } = await cost(`split=${split}&by=quarter`);
    expect(costs.total).toBe(project);
    expect(periods.map((x: any) => x.from)).toEqual(['2027-01-01', '2027-04-01', '2027-07-01', '2027-10-01']);
    expect(costs.cells).toEqual(['0.00', '30500.00', '0.00', '0.00']);
  }
});

it('narrows costs by every filter, and takes several values', async () => {
  expect(await rows(`split=role&role=${p.dev}`)).toEqual([['Developer', '22000.00']]);
  expect(await rows(`split=role&role=${p.dev}&role=${p.tester}`)).toEqual([['Developer', '22000.00'], ['Tester', '5500.00']]);
  expect(await rows('split=role&grade=7')).toEqual([['Tester', '5500.00']]);
  expect(await rows('split=line&kind=other')).toEqual([['Hosting', '3000.00']]);
  expect(await rows(`split=line&group=${group}`)).toEqual([['Hosting', '3000.00']]);
  expect(await rows(`split=line&group=none&group=${group}`)).toHaveLength(2);
  expect(await rows('split=line&costFrom=5000')).toEqual([['Card rails', '27500.00']]);
  expect(await rows('split=line&workstream=Run&from=2027-05-01&to=2027-05-31')).toEqual([['Hosting', '1000.00']]);
  expect(await rows('split=line&from=2028-05-01')).toEqual([]);
  expect((await s.admin('GET', `/api/plans/${p.plan}/cost?split=mood`)).status).toBe(422);
});

it('says what makes up an amount, down to the calculation', async () => {
  const ask = (query: string) => ok(s.admin('GET', `/api/plans/${p.plan}/cost/breakdown?${query}`));
  expect((await ask('split=role&row=' + p.tester)).costs).toEqual({ total: '5500.00', lines: [{ id: p.line, name: 'Card rails', workstream: 'Build', total: '5500.00' }] });
  expect((await ask('split=line')).costs.lines.map((l: any) => l.total)).toEqual(['27500.00', '3000.00']);
  // The total follows the filter on row totals, as the page does.
  expect((await ask('split=line&costFrom=5000')).costs.total).toBe('27500.00');
  expect((await ask('split=line&costFrom=5000&periodFrom=2027-04-01&periodTo=2027-04-30')).costs.total).toBe('27500.00');
  expect((await ask('split=line&costFrom=2000&periodFrom=2027-05-01&periodTo=2027-05-31')).costs).toMatchObject({ total: '1000.00', lines: [{ name: 'Hosting' }] });
  const { working } = (await ask(`split=role&row=${p.tester}&detail=${p.line}`)).costs;
  expect(working).toMatchObject({ peopleTotal: '5500.00', otherTotal: '0.00', people: [{ role: 'Tester', workingDays: 22, dailyRate: '500.00', amount: '5500.00' }], other: [] });
});

it('opens a budget amount into its forecast and its actuals', async () => {
  await ok(s.admin('PUT', `/api/plans/${p.plan}/actuals`, { changes: [{ place: inner, month: '2027-04', from: null, to: { amount: '900', currency: 'AED' } }] }));
  const ask = async (query: string) => (await ok(s.admin('GET', `/api/plans/${p.plan}/budget/breakdown?${query}`))).costs;
  expect(await ask(`place=${group}`)).toMatchObject({ total: '3000.00', lines: [{ name: 'Hosting' }], actuals: [{ place: inner, month: '2027-04', inPlan: '900.00' }] });
  expect(await ask(`place=${group}:rest`)).toEqual({ total: '0.00', lines: [], actuals: [] });
  expect(await ask('place=rest')).toMatchObject({ total: '27500.00', actuals: [] });
  expect(await ask('place=plan&from=2027-05-01&to=2027-05-31')).toMatchObject({ total: '1000.00', actuals: [] });
});

it('keeps costs, and filters that would reveal them, from people who may not see them', async () => {
  const viewer = await s.member('Resource managers'), at = `/api/plans/${p.plan}`;
  for (const url of ['cost', 'cost/breakdown', 'budget/breakdown?place=plan']) expect((await viewer('GET', `${at}/${url}`)).status, url).toBe(403);
  expect((await ok(viewer('GET', `${at}/project?costFrom=20000`))).lines).toHaveLength(2);
  expect((await ok(s.admin('GET', `${at}/project?costFrom=20000`)))).toMatchObject({ lines: [{ name: 'Card rails' }], costs: { total: '27500.00' } });
  expect((await ok(viewer('GET', `${at}/catalogue?rateFrom=800`))).shown.roles).toHaveLength(2);
  expect((await ok(s.admin('GET', `${at}/catalogue?rateFrom=800`))).shown).toEqual({ roles: [p.dev], teams: [p.team] });
});
