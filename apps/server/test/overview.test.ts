import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OverviewView } from '@falcon/shared';
import { readExcel } from '../src/excel.ts';
import { PASSWORD, start, referencePlan, type Client } from './helpers.ts';

let t: Awaited<ReturnType<typeof start>>;
let manager: Client, viewer: Client, finance: Client, resource: Client;
beforeAll(async () => { t = await start(); [manager, viewer, finance, resource] = [await t.member('Plan managers'), await t.member('Plan viewers'), await t.member('Finance'), await t.member('Resource managers')]; });
afterAll(() => t.close());

const ok = async (r: ReturnType<Client>) => { const x = await r; expect(x.status, JSON.stringify(x.body)).toBe(200); return x.body; };
const overview = async (c: Client, plan: string, query = ''): Promise<OverviewView> => ok(c('GET', `/api/plans/${plan}/overview?${query}`));
/** Days from today, in the workspace's own time zone, so the tests mean the same whenever they run. */
const day = (offset: number) => { const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date()); return new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10); };
const kinds = (v: OverviewView) => v.attention.map((a) => a.kind);

/** A plan that began about two months ago, with a line in each state that matters. */
async function runningPlan() {
  const { id: plan } = await ok(manager('POST', '/api/plans', { name: 'Running', currency: 'AED', startDate: day(-60), endDate: day(300) }));
  const base = `/api/plans/${plan}`;
  const { roleTypes: [type] } = await ok(manager('GET', `${base}/catalogue`));
  const { id: role } = await ok(manager('POST', `${base}/roles`, { name: 'Developer', grade: 8, typeId: type.id, rate: { startDate: day(-60), amount: '1000', currency: 'AED', unit: 'day' } }));
  const { id: team } = await ok(manager('POST', `${base}/teams`, { name: 'Squad', roles: [{ roleId: role, quantity: 2 }] }));
  const line = async (name: string, status: string, from: number, to: number, workstream = 'Build') => {
    const { id } = await ok(manager('POST', `${base}/lines`, { name, workstream, startDate: day(from), endDate: day(to), status }));
    const saved = (await ok(manager('GET', `${base}/project`))).lines.find((l: any) => l.id === id);
    if (saved.status !== status) await ok(manager('PATCH', `${base}/lines/${id}`, { changes: { status: { from: saved.status, to: status } } }));
    return id as string;
  };
  return { plan, base, team, role, typeId: type.id as string, line };
}

describe('overview', () => {
  it('agrees with the budget, resourcing and project pages', async () => {
    const p = await referencePlan(t.admin);
    const base = `/api/plans/${p.plan}`;
    await ok(manager('PUT', `${base}/budget`, { from: null, to: { amount: '30000', currency: 'AED' } }));
    await ok(manager('PUT', `${base}/actuals`, { changes: [{ place: 'plan', month: '2027-04', from: null, to: { amount: '28000', currency: 'AED' } }] }));
    for (const query of ['', 'by=quarter', 'by=year', 'from=2027-03&to=2027-05', 'by=quarter&from=2027-05']) {
      const [v, budget] = [await overview(manager, p.plan, query), await ok(manager('GET', `${base}/budget?${query}`))];
      const dates = new URLSearchParams(query);
      const last = dates.get('to') ? '2027-05-31' : '2027-12-31';
      const staffing = await ok(manager('GET', `${base}/resourcing?from=${dates.get('from') ?? '2027-01'}-01&to=${last}${dates.get('by') ? `&by=${dates.get('by')}` : ''}`));
      expect(v.periods).toEqual(budget.periods);
      expect(v.costs).toEqual({ forecast: budget.rows[0].cells.map((c: any) => c.forecast), actual: budget.rows[0].cells.map((c: any) => c.actual) });
      expect(v.outlook.costs).toEqual(budget.whole);
      expect(v.staffing).toEqual(staffing.totals);
    }
    expect((await overview(manager, p.plan, 'from=2027-05')).streams).toEqual([]);
    expect(await overview(manager, p.plan, 'from=2027-08&to=2027-02')).toMatchObject({ periods: [], costs: { forecast: [], actual: [] }, staffing: [], streams: [], outlook: { costs: { forecast: '27500.00' } } });
  });

  it('lists what needs attention, and nothing that does not', async () => {
    const p = await runningPlan();
    expect(kinds(await overview(manager, p.plan))).toEqual([]);
    await p.line('Fine', 'In Progress', -30, 30);
    await p.line('Later', 'Planned', 40, 60);
    await p.line('Finished', 'Complete', -50, -20);
    await p.line('Dropped', 'Cancelled', -50, -20, 'Gone');
    expect(kinds(await overview(manager, p.plan))).toEqual([]);
    await p.line('Late', 'Delayed', -50, -10);
    await p.line('Forgotten', 'In Progress', -50, -1);
    await p.line('Ends today', 'In Progress', -50, 0);
    await p.line('Asleep', 'Not Started', -1, 20);
    await p.line('Starts today', 'Planned', 0, 20);
    await p.line('Shaky', 'At Risk', -5, 20);
    const v = await overview(manager, p.plan);
    expect(v.attention.map((a) => [a.kind, a.detail, a.search])).toEqual([['delayed', 'Late', { status: 'Delayed' }], ['ended', 'Forgotten', {}], ['unstarted', 'Asleep', {}], ['at-risk', 'Shaky', { status: 'At Risk' }]]);
    expect(v.streams).toMatchObject([{ name: 'Build', from: day(-50), to: day(60), lines: 9, delayed: 1, atRisk: 1, complete: 1 }]);
    for (const [name, offset, status] of [['Missed it', -1, 'Planned'], ['Done', -2, 'Achieved'], ['Due today', 0, 'Planned'], ['Worry', 9, 'At Risk']] as const) await ok(manager('POST', `${p.base}/milestones`, { name, targetDate: day(offset), status }));
    const m = await overview(manager, p.plan);
    expect(m.attention.filter((a) => a.page === 'milestones').map((a) => [a.title, a.detail])).toEqual([['1 milestone is overdue', 'Missed it'], ['1 milestone is at risk', 'Worry']]);
    expect(m.nextMilestones!.map((x) => x.name)).toEqual(['Due today', 'Worry']);
    expect(m.planMilestones.find((x) => x.name === 'Missed it')!.overdue).toBe(true);
  });

  it('looks for open places and overloaded people from today on', async () => {
    const p = await runningPlan();
    const past = await p.line('Past', 'Complete', -50, -10);
    await ok(manager('POST', `${p.base}/lines/${past}/teams`, { teamId: p.team, allocation: 100 }));
    expect(kinds(await overview(manager, p.plan))).not.toContain('open-places');
    const next = await p.line('Next', 'Planned', 10, 100);
    await ok(manager('POST', `${p.base}/lines/${next}/teams`, { teamId: p.team, allocation: 100 }));
    const open = (await overview(manager, p.plan)).attention.find((a) => a.kind === 'open-places');
    expect(open).toMatchObject({ title: '1 role still has places to fill', detail: 'Developer in Squad', search: { show: 'open' } });
    const { id: personId } = await ok(resource('POST', '/api/people', { name: 'Nadia Noor', typeId: p.typeId }));
    for (const allocation of [100, 50]) await ok(resource('POST', `${p.base}/resourcing`, { personId, teamId: p.team, roleId: p.role, startDate: day(10 + (100 - allocation)), endDate: day(100), allocation, confirmed: true }));
    expect((await overview(manager, p.plan)).attention.find((a) => a.kind === 'overloaded')).toMatchObject({ title: '1 person is over 100%', detail: 'Nadia Noor' });
  });

  it('shows the setup steps someone can do, until they are done', async () => {
    const { id: plan } = await ok(manager('POST', '/api/plans', { name: 'New', currency: 'AED', startDate: '2027-01-01', endDate: '2027-12-31' }));
    const steps = async (c: Client, id = plan) => (await overview(c, id)).steps.map((s) => `${s.key} ${s.done ? 'done' : s.left}`);
    expect(await steps(manager)).toEqual(['roles 0', 'teams 0', 'lines 0', 'work 0', 'people 0', 'budget 0']);
    expect(await steps(finance)).toEqual(['roles 0', 'budget 0']);
    expect(await steps(resource)).toEqual(['people 0']);
    expect(await steps(viewer)).toEqual([]);
    const p = await referencePlan(t.admin);
    await ok(manager('POST', `/api/plans/${p.plan}/lines`, { name: 'Idle', workstream: 'Build', startDate: '2027-04-01', endDate: '2027-04-30' }));
    expect(await steps(manager, p.plan)).toEqual(['roles done', 'teams done', 'lines done', 'work 1', 'people 0', 'budget 0']);
  });

  it('shows each person only what their own pages would', async () => {
    const p = await referencePlan(t.admin);
    await ok(manager('PUT', `/api/plans/${p.plan}/budget`, { from: null, to: { amount: '31234', currency: 'AED' } }));
    const v = await overview(viewer, p.plan);
    expect([v.costs, v.outlook, v.steps]).toEqual([undefined, {}, []]);
    expect(JSON.stringify(v)).not.toMatch(/27500|31234|ctuals/);
    const cookie = async (username: string) => String((await t.anonymous('POST', '/api/sign-in', { username, password: PASSWORD })).headers['set-cookie']).split(';')[0]!;
    const file = async (username: string) => readExcel((await t.app.inject({ url: `/api/excel/plans/${p.plan}/overview?by=quarter`, headers: { cookie: await cookie(username) } })).rawPayload);
    expect([...(await file('user2')).keys()]).toEqual(['Summary', 'Workstreams', 'People']);
    await ok(manager('POST', `/api/plans/${p.plan}/milestones`, { name: 'Board review', targetDate: '2027-04-09', status: 'Planned' }));
    const full = await file('user1');
    expect(full.get('Workstreams')!.flat()).toContain('Board review');
    expect([...full.keys()]).toEqual(['Summary', 'Workstreams', 'Cost', 'People']);
    const cost = full.get('Cost')!.map((r) => r.join('|').replace(/\|+$/, ''));
    expect(cost).toEqual(expect.arrayContaining(['Apr 2027|27500', 'Q1 FY 2027/28|27500']));
    expect(cost.filter((r) => /^By /.test(r))).toEqual(['By month', 'By quarter', 'By financial year']);

    // Costs without the budget page: a forecast, and no hint of a budget or of actuals.
    const late = await runningPlan();
    const past = await late.line('Past', 'Complete', -50, -35);
    await ok(manager('POST', `${late.base}/lines/${past}/teams`, { teamId: late.team, allocation: 100 }));
    expect(kinds(await overview(finance, late.plan))).toContain('missing-actuals');
    const close = async (role: string, page: string) => {
      const { id } = await t.db.selectFrom('access_role').select('id').where('name', '=', role).executeTakeFirstOrThrow();
      await t.db.insertInto('role_page_level').values({ role_id: id, page, level: 'none' }).onConflict((c) => c.columns(['role_id', 'page']).doUpdateSet({ level: 'none' })).execute();
    };
    await close('Finance', 'plan.budget');
    expect(kinds(await overview(finance, late.plan))).not.toContain('missing-actuals');
    const limited = await overview(finance, p.plan);
    expect(limited.costs!.actual).toBeNull();
    expect(limited.outlook.costs).toMatchObject({ budget: null, actual: null, left: null, forecast: '27500.00' });
    expect((await ok(finance('GET', '/api/plans?budgetFrom=999999999'))).plans.length).toBeGreaterThan(0);
    await close('Finance', 'plan.overview');
    expect((await finance('GET', `/api/plans/${p.plan}/overview`)).status).toBe(403);
  });
});

it('finds plans by budget in their own currency, without revealing budgets to others', async () => {
  const make = async (name: string, amount?: string, currency = 'AED') => {
    const { id } = await ok(manager('POST', '/api/plans', { name, currency: 'AED', startDate: '2030-01-01', endDate: '2030-12-31' }));
    if (currency !== 'AED') await ok(manager('PUT', `/api/plans/${id}/exchange`, { currency, from: null, value: '3.5' }));
    if (amount) await ok(manager('PUT', `/api/plans/${id}/budget`, { from: null, to: { amount, currency } }));
  };
  await make('Small', '1000'); await make('Dollars', '1000', 'USD'); await make('Large', '9000'); await make('None');
  const found = async (c: Client, query: string) => (await ok(c('GET', `/api/plans?from=2030-01-01&${query}`))).plans.map((p: any) => p.name).sort();
  expect(await found(manager, 'budgetFrom=1,001')).toEqual(['Dollars', 'Large']);
  expect(await found(manager, 'budgetFrom=1000&budgetTo=3500')).toEqual(['Dollars', 'Small']);
  expect(await found(manager, 'budgetTo=lots')).toHaveLength(4);
  expect(await found(viewer, 'budgetFrom=1001')).toHaveLength(4);
  expect(JSON.stringify((await ok(viewer('GET', '/api/plans'))).plans)).not.toMatch(/budget|costs/);
});
