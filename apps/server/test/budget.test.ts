import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseMoney, type BudgetRow, type BudgetView } from '@falcon/shared';
import { backupFile, fromExcel, restore } from '../src/backup.ts';
import { readExcel, writeExcel } from '../src/excel.ts';
import { referencePlan, start, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof start>>;
let finance: Client, manager: Client, viewer: Client;
beforeAll(async () => { t = await start(); [finance, manager, viewer] = [await t.member('Finance'), await t.member('Plan managers'), await t.member('Plan viewers')]; });
afterAll(() => t.close());

const ok = async (r: ReturnType<Client>) => { const x = await r; expect(x.body, JSON.stringify(x.body)).not.toHaveProperty('message'); expect(x.status).toBe(200); return x.body; };
const refused = async (r: ReturnType<Client>, status = 422) => { const x = await r; expect(x.status).toBe(status); return x.body.message as string; };
const aed = (amount: string, currency = 'AED') => ({ amount, currency });
const set = (place: string, month: string, to: string | null, from: string | null = null) => ({ place, month, from: from === null ? null : aed(from), to: to === null ? null : aed(to) });

/** The reference plan (AED 27,500 in April 2027) with Payments holding Cards and Fraud. The line counts towards Cards. */
async function budgetPlan() {
  const ref = await referencePlan(t.admin);
  const base = `/api/plans/${ref.plan}`;
  const group = async (name: string, parentId: string | null = null) => (await ok(finance('POST', `${base}/groups`, { name, parentId }))).id as string;
  const payments = await group('Payments'), cards = await group('Cards', payments), fraud = await group('Fraud', payments);
  await ok(manager('PATCH', `${base}/lines/${ref.line}`, { changes: { costGroupId: { from: null, to: cards } } }));
  const record = (...changes: object[]) => finance('PUT', `${base}/actuals`, { changes });
  const view = async (query = ''): Promise<BudgetView> => ok(finance('GET', `${base}/budget?${query}`));
  const row = async (place: string, query = ''): Promise<BudgetRow> => (await view(query)).rows.find((r) => r.place === place)!;
  return { ...ref, base, group, payments, cards, fraud, record, view, row };
}

describe('budget and actuals', () => {
  it('compares budget, actuals and the live forecast', async () => {
    const p = await budgetPlan();
    await ok(finance('PUT', `${p.base}/budget`, { from: null, to: aed('30000') }));
    expect((await p.view()).whole).toMatchObject({ budget: { inPlan: '30000.00' }, forecast: '27500.00', actual: null, open: '27500.00', estimate: '27500.00', left: '2500.00' });
    await ok(p.record(set(p.cards, '2027-04', '31000')));
    const v = await p.view();
    expect(v.whole).toMatchObject({ actual: '31000.00', open: '0.00', estimate: '31000.00', left: '-1000.00' });
    expect(v.rows.map((r) => [r.name, r.depth])).toEqual([['Whole plan', 0], ['Payments', 1], ['Cards', 2], ['Fraud', 2]]);
    expect(v.rows[2]!.cells[3]).toMatchObject({ forecast: '27500.00', actual: '31000.00', variance: '3500.00', state: 'complete', entry: aed('31000') });
    // The forecast is live, so a new rate changes a past variance.
    const { body } = await t.admin('GET', `${p.base}/catalogue`);
    const rate = body.roles.find((r: any) => r.name === 'Developer').rates[0];
    await ok(t.admin('PATCH', `${p.base}/rates/${rate.id}`, { changes: { amount: { from: '1000', to: '2000' } } }));
    expect((await p.row(p.cards)).total).toMatchObject({ forecast: '49500.00', variance: '-18500.00' });
  });

  it('adds up by quarter and year, and filters rows without changing the whole-plan figures', async () => {
    const p = await budgetPlan();
    await ok(p.record(set(p.cards, '2027-04', '20000'), set(p.fraud, '2027-05', '500')));
    const q = await p.view('by=quarter');
    expect(q.periods.map((x) => `${x.group} ${x.label}`)).toEqual(['FY 2026/27 Q4', 'FY 2027/28 Q1', 'FY 2027/28 Q2', 'FY 2027/28 Q3']);
    expect(q.rows[0]!.cells[1]).toMatchObject({ forecast: '27500.00', actual: '20500.00', variance: '-7000.00' });
    expect(q.rows[0]!.cells[1]!.entry).toBeUndefined();
    const may = await p.view('from=2027-05&to=2027-06');
    expect(may.periods).toHaveLength(2);
    expect([may.rows[0]!.total.forecast, may.rows[0]!.total.actual, may.whole.estimate]).toEqual(['0.00', '500.00', '20500.00']);
    expect((await p.view(`group=${p.payments}`)).rows.map((r) => [r.name, r.depth])).toEqual([['Payments', 0], ['Cards', 1], ['Fraud', 1]]);
    expect((await p.view('show=over')).rows.map((r) => r.name)).toEqual(['Fraud']);
    expect((await p.view('show=under')).rows.map((r) => r.name)).toEqual(['Whole plan', 'Payments', 'Cards']);
    expect((await finance('GET', `${p.base}/budget?from=2027-13`)).status).toBe(422);
  });

  it('never counts the same money twice', async () => {
    const p = await budgetPlan();
    await ok(p.record(set(p.payments, '2027-04', '140')));
    expect(await refused(p.record(set(p.cards, '2027-04', '120')))).toBe('Cards and Payments would both have an actual for Apr 2027, and one includes the other. Clear one of them first.');
    expect(await refused(p.record(set('plan', '2027-04', '1')))).toMatch(/Payments and Whole plan/);
    expect(await refused(p.record(set(`${p.payments}:rest`, '2027-04', '1')))).toMatch(/not in a subgroup/);
    expect((await p.row(p.cards)).cells[3]).toMatchObject({ state: 'above', actual: null, variance: null });
    // Another month, or outside the group, is fine. Moving it inside is not.
    const other = await p.group('Other');
    await ok(p.record(set(p.cards, '2027-05', '5'), set(other, '2027-04', '7'), set('rest', '2027-04', '3')));
    expect(await refused(finance('PATCH', `${p.base}/groups/${other}`, { changes: { parentId: { from: null, to: p.payments } } }))).toMatch(/Other and Payments would both have/);
    // Swapping a group actual for a more detailed one works in one go.
    await ok(p.record(set(p.payments, '2027-04', null, '140'), set(p.cards, '2027-04', '120'), set(p.fraud, '2027-04', '20')));
    expect((await p.row(p.payments)).cells[3]!.actual).toBe('140.00');
  });

  it('keeps cost groups a tree, and keeps groups that have actuals', async () => {
    const p = await budgetPlan();
    expect(await refused(finance('PATCH', `${p.base}/groups/${p.payments}`, { changes: { parentId: { from: null, to: p.cards } } }))).toBe('A cost group cannot be inside itself');
    expect(await refused(finance('DELETE', `${p.base}/groups/${p.payments}`))).toMatch(/other groups inside it/);
    expect(await refused(finance('POST', `${p.base}/groups`, { name: 'CARDS', parentId: null }))).toMatch(/already in use/);
    await ok(p.record(set(p.cards, '2027-04', '1')));
    expect(await refused(finance('DELETE', `${p.base}/groups/${p.cards}`))).toMatch(/has actuals recorded/);
    await ok(p.record(set(p.cards, '2027-04', null, '1')));
    await ok(finance('DELETE', `${p.base}/groups/${p.cards}`));
    expect((await p.row('rest')).total.forecast).toBe('27500.00');
    const other = await budgetPlan();
    expect(await refused(manager('PATCH', `${p.base}/lines/${p.line}`, { changes: { costGroupId: { from: null, to: other.cards } } }))).toMatch(/no longer exists/);
    expect(await refused(p.record(set(other.cards, '2027-04', '1')))).toMatch(/no longer exists/);
  });

  it('saves a pasted block or none of it, and never overwrites someone else', async () => {
    const p = await budgetPlan();
    expect(await refused(p.record(set(p.cards, '2027-04', '10'), set(p.cards, '2028-04', '10')))).toMatch(/outside these plan dates/);
    expect((await p.view()).whole.actual).toBeNull();
    expect((await ok(p.record(...['01', '02', '03'].flatMap((m) => [p.cards, p.fraud].map((g) => set(g, `2027-${m}`, '-12.5')))))).changed).toBe(6);
    expect((await p.view()).whole.actual).toBe('-75.00');
    const late = await p.record(set(p.cards, '2027-01', '99'));
    expect([late.status, late.body.conflicts[0]]).toEqual([409, { field: 'Cards, Jan 2027', yours: 'AED 99', saved: 'AED -12.5' }]);
    // The same value typed differently is not a change.
    expect((await ok(p.record(set(p.cards, '2027-01', '-12.50', '-12.5')))).changed).toBe(0);
    await ok(finance('PUT', `${p.base}/budget`, { from: null, to: aed('5') }));
    expect((await finance('PUT', `${p.base}/budget`, { from: null, to: aed('6') })).status).toBe(409);
  });

  it('keeps the currency an amount was recorded in', async () => {
    const p = await budgetPlan();
    const usd = { place: p.cards, month: '2027-04', from: null, to: aed('100', 'USD') };
    expect(await refused(p.record(usd))).toBe('Add an exchange rate for USD first');
    await ok(t.admin('PUT', `${p.base}/exchange`, { currency: 'USD', from: null, value: '3.67' }));
    await ok(p.record(usd));
    expect((await p.row(p.cards)).cells[3]).toMatchObject({ actual: '367.00', entry: aed('100', 'USD') });
    expect(await refused(t.admin('DELETE', `${p.base}/exchange/USD`))).toBe('Some actuals are in USD. Change them first.');
    const { body: plan } = await t.admin('GET', p.base);
    await ok(t.admin('PATCH', p.base, { changes: { currency: { from: plan.currency, to: 'USD' } } }));
    expect((await p.row(p.cards)).cells[3]).toMatchObject({ actual: '100.00', entry: aed('100', 'USD') });
  });

  it('will not shorten a plan past its actuals', async () => {
    const p = await budgetPlan();
    await ok(p.record(set('plan', '2027-12', '1')));
    expect(await refused(t.admin('PATCH', p.base, { changes: { endDate: { from: '2027-12-31', to: '2027-11-30' } } }))).toMatch(/An actual is recorded outside these plan dates, for example in Dec 2027/);
  });
});

describe('other costs and cost groups on lines', () => {
  const licence = { name: 'Licences', amount: '300', currency: 'AED', quantity: 2, unit: 'month' };
  it('adds other costs to the line, the plan and the calculation', async () => {
    const p = await budgetPlan();
    const { id } = await ok(manager('POST', `${p.base}/lines/${p.line}/items`, { ...licence, costGroupId: p.fraud }));
    const project = await ok(manager('GET', `${p.base}/project`));
    expect([project.costs.total, project.lines[0].costItems[0].total]).toEqual(['28100.00', '600.00']);
    expect((await p.view()).rows.map((r) => r.total.forecast)).toEqual(['28100.00', '28100.00', '27500.00', '600.00']);
    const { costs } = await ok(manager('GET', `${p.base}/lines/${p.line}/costs`));
    expect([costs.peopleTotal, costs.otherTotal, costs.other]).toEqual(['27500.00', '600.00', [{ month: '2027-04', name: 'Licences', days: 30, daysInMonth: 30, amount: '600.00' }]]);
    // Filtering the plan by group gives exactly that group's forecast.
    for (const [group, total] of [[p.fraud, '600.00'], [p.cards, '27500.00'], [p.payments, '28100.00'], ['none', '0.00']]) expect((await ok(manager('GET', `${p.base}/project?group=${group}`))).costs.total).toBe(total);
    await ok(manager('PATCH', `${p.base}/items/${id}`, { changes: { quantity: { from: '2', to: '3' }, costGroupId: { from: p.fraud, to: '' } } }));
    expect((await p.row(p.cards)).total.forecast).toBe('28400.00');
    const { id: copy } = await ok(manager('POST', `${p.base}/lines/${p.line}/duplicate`));
    expect((await p.view()).whole.forecast).toBe('56800.00');
    await ok(manager('DELETE', `${p.base}/lines/${copy}`));
    await ok(manager('DELETE', `${p.base}/items/${id}`));
    expect((await p.view()).whole.forecast).toBe('27500.00');
    const { entries } = await ok(t.admin('GET', `${p.base}/history?record=other cost`));
    expect(entries.map((e: any) => [e.action, e.label, e.costs.item])).toEqual([['delete', 'Card rails', 'Licences'], ['change', 'Card rails', 'Licences'], ['create', 'Card rails', 'Licences']]);
    expect(entries[1].costs).toEqual({ item: 'Licences', quantity: { from: '2', to: '3' }, costGroup: { from: 'Fraud', to: null } });
  });
  it('lets a team count towards another group, and moves many lines at once', async () => {
    const p = await budgetPlan();
    const { lines } = await ok(manager('GET', `${p.base}/project`));
    await ok(manager('PATCH', `${p.base}/assignments/${lines[0].teams[0].id}`, { changes: { costGroupId: { from: null, to: p.fraud } } }));
    expect([(await p.row(p.cards)).total.forecast, (await p.row(p.fraud)).total.forecast]).toEqual(['0.00', '27500.00']);
    await ok(manager('POST', `${p.base}/lines/change`, { lines: [{ ...lines[0], costGroupId: p.cards }], costGroupId: '' }));
    expect((await p.row(p.fraud)).total.forecast).toBe('27500.00');
    await ok(manager('PATCH', `${p.base}/assignments/${lines[0].teams[0].id}`, { changes: { costGroupId: { from: p.fraud, to: '' } } }));
    expect((await p.row('rest')).total.forecast).toBe('27500.00');
    const { entries } = await ok(t.admin('GET', `${p.base}/history?record=project line`));
    expect(entries[0].changes).toEqual({ costGroup: { from: 'Cards', to: null } });
  });
  it('shows a group’s own costs when it also has subgroups', async () => {
    const p = await budgetPlan();
    const { lines } = await ok(manager('GET', `${p.base}/project`));
    await ok(manager('POST', `${p.base}/lines/change`, { lines, costGroupId: p.payments }));
    await ok(p.record(set(p.cards, '2027-04', '9'), set(`${p.payments}:rest`, '2027-04', '27000')));
    expect((await p.view()).rows.map((r) => [r.name, r.total.actual, r.total.variance])).toEqual([['Whole plan', '27009.00', '-491.00'], ['Payments', '27009.00', '-491.00'], ['Cards', '9.00', '9.00'], ['Fraud', null, null], ['Not in a subgroup', '27000.00', '-500.00']]);
  });
});

describe('versions, copies, permissions and backup', () => {
  it('keeps actuals and the groups they need when an old version is restored', async () => {
    const p = await budgetPlan();
    await ok(finance('PUT', `${p.base}/budget`, { from: null, to: aed('100') }));
    await ok(manager('POST', `${p.base}/lines/${p.line}/items`, { name: 'Tools', amount: '50', currency: 'AED', quantity: 1, unit: 'once' }));
    const { id: version } = await ok(t.admin('POST', `${p.base}/versions`, { name: 'Before' }));
    const later = await p.group('Later', p.fraud);
    await ok(p.record(set(later, '2027-04', '70')));
    await ok(finance('PUT', `${p.base}/budget`, { from: aed('100'), to: aed('200') }));
    await ok(finance('PATCH', `${p.base}/groups/${p.cards}`, { changes: { name: { from: 'Cards', to: 'Card issuing' } } }));
    await ok(t.admin('POST', `${p.base}/versions/${version}/restore`, {}));
    const v = await p.view();
    expect([v.whole.budget!.amount, v.whole.actual, v.whole.forecast]).toEqual(['100', '70.00', '27550.00']);
    expect(v.rows.map((r) => [r.name, r.depth])).toEqual([['Whole plan', 0], ['Payments', 1], ['Cards', 2], ['Fraud', 2], ['Later', 3]]);
    // A version from before cost groups existed says nothing about them or the budget.
    await t.db.updateTable('plan_version').set({ snapshot: JSON.stringify({ ...(await t.db.selectFrom('plan_version').select('snapshot').where('id', '=', version).executeTakeFirstOrThrow()).snapshot as object, costGroups: undefined, lines: [], lineTeams: [], parts: { cost: { exchange: [{ currency: 'AED', value: '1' }], rates: [] } } }) } as never).where('id', '=', version).execute();
    await ok(t.admin('POST', `${p.base}/versions/${version}/restore`, {}));
    expect([(await p.view()).whole.budget!.amount, (await p.view()).whole.actual]).toEqual(['100', '70.00']);
  });
  it('keeps an exchange rate that a recorded actual still needs', async () => {
    const p = await budgetPlan();
    const { id: version } = await ok(t.admin('POST', `${p.base}/versions`, { name: 'Before USD' }));
    await ok(t.admin('PUT', `${p.base}/exchange`, { currency: 'USD', from: null, value: '3.67' }));
    await ok(p.record({ place: p.cards, month: '2027-04', from: null, to: aed('100', 'USD') }));
    await ok(t.admin('POST', `${p.base}/versions/${version}/restore`, {}));
    expect((await p.view()).whole.actual).toBe('367.00');
  });
  it('copies groups, other costs and budget but never actuals', async () => {
    const p = await budgetPlan();
    await ok(finance('PUT', `${p.base}/budget`, { from: null, to: aed('100') }));
    await ok(manager('POST', `${p.base}/lines/${p.line}/items`, { name: 'Tools', amount: '50', currency: 'AED', quantity: 1, unit: 'once', costGroupId: p.fraud }));
    await ok(p.record(set(p.cards, '2027-04', '1')));
    const { id: copy } = await ok(t.admin('POST', `${p.base}/duplicate`, { name: 'Copy' }));
    const c = await ok(finance('GET', `/api/plans/${copy}/budget`)) as BudgetView;
    expect([c.whole.budget!.amount, c.whole.actual, c.whole.forecast]).toEqual(['100', null, '27550.00']);
    expect(c.rows.map((r) => [r.name, r.total.forecast])).toEqual([['Whole plan', '27550.00'], ['Payments', '27550.00'], ['Cards', '27500.00'], ['Fraud', '50.00']]);
    expect(c.rows.some((r) => [p.payments, p.cards, p.fraud].includes(r.place))).toBe(false);
    const { id: setup } = await ok(t.admin('POST', '/api/plans', { name: 'New', currency: 'AED', startDate: '2028-01-01', endDate: '2028-12-31', copySetupFrom: p.plan }));
    const n = await ok(finance('GET', `/api/plans/${setup}/budget`)) as BudgetView;
    expect([n.whole.budget, n.whole.forecast, n.costGroups.length]).toEqual([null, '0.00', 3]);
    await ok(t.admin('DELETE', `/api/plans/${copy}`));
    await ok(t.admin('DELETE', p.base));
  });
  it('needs the budget page and permission to see costs', async () => {
    const p = await budgetPlan();
    await ok(manager('POST', `${p.base}/lines/${p.line}/items`, { name: 'Secret tool', amount: '51', currency: 'AED', quantity: 1, unit: 'once' }));
    await ok(p.record(set(p.cards, '2027-04', '424242')));
    expect((await viewer('GET', `${p.base}/budget`)).status).toBe(403);
    expect((await viewer('GET', `/api/excel${p.base.slice(4)}/budget`)).status).toBe(403);
    expect((await viewer('PUT', `${p.base}/actuals`, { changes: [set('plan', '2027-05', '1')] })).status).toBe(403);
    expect((await viewer('POST', `${p.base}/lines/${p.line}/items`, { name: 'x' })).status).toBe(403);
    const seen = JSON.stringify([(await viewer('GET', `${p.base}/project`)).body, (await viewer('GET', `${p.base}/history`)).body]);
    expect(seen).not.toMatch(/Secret tool|424242|"51"/);
    expect((await finance('PATCH', `${p.base}/lines/${p.line}`, { changes: { costGroupId: { from: p.cards, to: '' } } })).status).toBe(403);
  });
  it('exports what the page shows, and is part of the backup', async () => {
    const p = await budgetPlan();
    await ok(p.record(set(p.cards, '2027-04', '31000')));
    const file = await t.app.inject({ method: 'GET', url: `/api/excel/plans/${p.plan}/budget`, headers: { cookie: String((await t.anonymous('POST', '/api/sign-in', { username: 'admin', password: 'correct horse battery' })).headers['set-cookie']).split(';')[0]! } });
    const book = readExcel(file.rawPayload);
    expect([...book.keys()]).toEqual(['Summary', 'Forecast', 'Actuals', 'Variance', 'As recorded']);
    expect(JSON.stringify([...book.get('Summary')!])).toMatch(/live forecast as it was on/);
    expect(book.get('As recorded')![1]).toEqual(['Cards', 'Apr 2027', '31000', 'AED', '31000']);

    const actor = { id: null, username: 'test' }, copies = { save: async () => {} } as never;
    const before = (await p.view()).rows;
    const backup = await backupFile(t.db, actor);
    await ok(p.record(set(p.cards, '2027-04', null, '31000')));
    await restore(t.db, actor, copies, await fromExcel(t.db, backup));
    expect((await p.view()).rows).toEqual(before);
    // An edited backup goes through the same checks.
    const sheets = readExcel(backup), actuals = sheets.get('Actuals')!, head = actuals[0]!;
    const mine = actuals.find((r) => r[head.indexOf('Plan id')] === p.plan)!.slice();
    mine[head.indexOf('Cost group id')] = p.payments; mine[head.indexOf('Id')] = '11111111-1111-4111-8111-111111111119';
    actuals.push(mine);
    const edited = writeExcel([...sheets].map(([name, [first, ...rows]]) => (name === 'About' ? { name, title: first![0]!, tables: [{ columns: [{ header: 'Sheet', kind: 'exact' as const }, { header: 'Rows', kind: 'exact' as const }], rows: rows.filter((r) => /^\d+$/.test(r[1] ?? '')) }] } : { name, tables: [{ data: true as const, columns: (first ?? []).map((header) => ({ header, kind: 'exact' as const })), rows }] })));
    await expect(fromExcel(t.db, edited).then((s) => restore(t.db, actor, copies, s))).rejects.toThrow(/Cards and Payments would both have an actual for Apr 2027/);
  });
});

it('reads amounts as people and spreadsheets write them', () => {
  const read = (v: string) => { const m = parseMoney(v, 'AED'); return m ? `${m.currency} ${m.amount}` : m; };
  expect(['1200', '1,200.50', ' 1 200 ', '(300)', '-300', '−5', 'USD 1,200', '99 eur', '-0', '007', '', '-'].map(read)).toEqual(['AED 1200', 'AED 1200.50', 'AED 1200', 'AED -300', 'AED -300', 'AED -5', 'USD 1200', 'EUR 99', 'AED 0', 'AED 7', null, null]);
  expect(['1.200,50', '12,34', 'abc', '1e5', '(-3)', '1.23456', '=A1'].map(read)).toEqual(Array(7).fill(undefined));
});
