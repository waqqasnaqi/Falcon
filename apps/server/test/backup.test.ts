import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { BACKED_UP, NOT_BACKED_UP } from '../src/backup.ts';
import { readExcel, writeExcel, type Sheet } from '../src/excel.ts';
import { PASSWORD, referencePlan, start, type Client } from './helpers.ts';

type Server = Awaited<ReturnType<typeof start>>;
let s: Server, manager: Client, p: Awaited<ReturnType<typeof referencePlan>>, person: string;
const TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const TABLES = Object.keys(BACKED_UP);
const cookie = async (x: Server, username = 'Admin') => String((await x.app.inject({ method: 'POST', url: '/api/sign-in', payload: { username, password: PASSWORD } })).headers['set-cookie']).split(';')[0]!;
const download = async (x: Server, url: string, username?: string) => { const r = await x.app.inject({ url, headers: { cookie: await cookie(x, username) } }); expect(r.body.startsWith('PK') ? '' : r.body).toBe(''); return r.rawPayload; };
const upload = async (x: Server, action: 'check' | 'restore', file: Uint8Array, username?: string) => { const r = await x.app.inject({ method: 'POST', url: `/api/backup/${action}`, payload: Buffer.from(file), headers: { cookie: await cookie(x, username), 'content-type': TYPE } }); return { status: r.statusCode, body: r.json() }; };
/** Everything stored, except the history entries that using a backup adds. */
const contents = async (x: Server) => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, (await sql<any>`select * from ${sql.table(t)}`.execute(x.db)).rows.filter((r) => r.record !== 'backup').map(({ id, ...r }) => JSON.stringify(t === 'audit_entry' ? r : { id, ...r })).sort()])));
const edit = (file: Uint8Array, change: (book: Map<string, string[][]>) => void) => {
  const book = readExcel(file); change(book);
  return writeExcel([...book].map(([name, rows]): Sheet => ({ name, tables: [{ data: true, columns: Array.from({ length: Math.max(1, ...rows.map((r) => r.length)) }, (_, i) => ({ header: rows[0]?.[i] ?? '', kind: 'exact' as const })), rows: rows.slice(1) }] })));
};
const at = (rows: string[][], column: string) => rows[0]!.indexOf(column);

beforeAll(async () => {
  s = await start();
  manager = await s.member('Plan managers');
  const resource = await s.member('Resource managers');
  p = await referencePlan(manager);
  const typeId = (await resource('GET', '/api/people')).body.types[0].id;
  person = (await resource('POST', '/api/people', { name: 'Lina Aziz', typeId, employeeId: '00042', email: 'lina@example.com', phone: '+971 50 000 0000' })).body.id;
  await resource('POST', `/api/plans/${p.plan}/resourcing`, { personId: person, teamId: p.team, roleId: p.dev, startDate: '2027-04-01', endDate: '2027-04-30', allocation: 33.33 });
  await manager('POST', `/api/plans/${p.plan}/milestones`, { name: '=HYPERLINK("x") <Go live>', targetDate: '2027-04-30', lineId: p.line, ownerId: person, notes: 'One\nTwo 😀' });
  await manager('PUT', `/api/plans/${p.plan}/exchange`, { currency: 'USD', from: null, value: '3.6725' });
  // Long enough that the saved version cannot fit in one Excel cell.
  for (let i = 0; i < 25; i++) await manager('POST', `/api/plans/${p.plan}/lines`, { name: `Line ${i}`, workstream: 'Long', startDate: '2027-05-01', endDate: '2027-05-31', description: '😀'.repeat(900) });
  // Groups, other costs, a budget and actuals.
  const saved = async (r: ReturnType<Client>) => { const x = await r; expect(x.body.message).toBeUndefined(); return x.body.id as string; };
  const outer = await saved(manager('POST', `/api/plans/${p.plan}/groups`, { name: 'Cards', parentId: null })), inner = await saved(manager('POST', `/api/plans/${p.plan}/groups`, { name: 'Issuing', parentId: outer }));
  await saved(manager('PATCH', `/api/plans/${p.plan}/lines/${p.line}`, { changes: { costGroupId: { from: null, to: inner } } }));
  await saved(manager('POST', `/api/plans/${p.plan}/lines/${p.line}/items`, { name: 'Licences', amount: '99.95', currency: 'USD', quantity: 1.5, unit: 'year', yearlyIncrease: 2.5, costGroupId: outer }));
  await saved(manager('PUT', `/api/plans/${p.plan}/budget`, { from: null, to: { amount: '250000', currency: 'USD' } }));
  await saved(manager('PUT', `/api/plans/${p.plan}/actuals`, { changes: [{ place: inner, month: '2027-04', from: null, to: { amount: '-0.1234', currency: 'USD' } }, { place: `${outer}:rest`, month: '2027-04', from: null, to: { amount: '12', currency: 'AED' } }, { place: 'rest', month: '2027-05', from: null, to: { amount: '0', currency: 'AED' } }] }));
  await manager('POST', `/api/plans/${p.plan}/versions`, { name: 'Baseline' });
  // Leave and capacity, with one PI closed so its kept figures are covered too.
  const made = async (path: string, body: object) => { const r = await s.admin('POST', path, body); expect(r.body.message).toBeUndefined(); return r.body.id as string; };
  const area = await made('/api/organisation/units', { kind: 'area', name: 'Retail' }), unit = await made('/api/organisation/units', { kind: 'team', name: 'Cards', parentId: area });
  await made('/api/organisation/placements', { people: [{ id: person, teams: [] }], startDate: '2027-01-01', teams: [{ teamId: unit, share: 62.5 }] });
  await made('/api/organisation/placements', { people: [{ id: person, teams: [{ teamId: unit, share: 62.5 }] }], startDate: '2027-06-01', teams: [] });
  await s.admin('PATCH', `/api/plans/${p.plan}/teams/${p.team}`, { changes: { organisationTeamId: { from: null, to: unit } } });
  await made('/api/capacity/holidays', { lines: '2027-04-05, Spring holiday' });
  const country = await made('/api/capacity/countries', { name: 'Egypt', weekend: [5, 6], copyFrom: 'standard' });
  await made('/api/organisation/country', { people: [{ id: person, countryId: null }], countryId: country });
  // One plan follows the country, and another keeps its own calendar and hours.
  for (const [name, calendar, hoursPerDay] of [['Follows Egypt', country, '8'], ['On its own', 'own', '7.5']] as const) {
    const id = await saved(manager('POST', '/api/plans', { name, currency: 'AED', startDate: '2027-01-01', endDate: '2027-12-31' }));
    expect((await manager('PATCH', `/api/plans/${id}/settings`, { changes: { calendar: { from: 'standard', to: calendar }, ...(hoursPerDay !== '8' && { hoursPerDay: { from: '8', to: hoursPerDay } }) } })).status).toBe(200);
  }
  expect((await s.admin('PATCH', '/api/settings', { changes: { timeZone: { from: 'Asia/Dubai', to: 'Asia/Karachi' } } })).status).toBe(200);
  const { types } = (await s.admin('GET', '/api/capacity/settings')).body;
  await made('/api/leave', { personId: person, typeId: types[0].id, startDate: '2027-04-06', endDate: '2027-04-07', endHalf: true, note: '=1+1' });
  const pi = await made('/api/capacity/pis', { name: 'PI 1', startDate: '2027-04-01', endDate: '2027-04-30', activeCapacity: 80 });
  const sprint = (await s.admin('GET', '/api/capacity/pis')).body.pis[0].sprints[0].id;
  await s.admin('PATCH', `/api/capacity/pis/${pi}/sprints/${sprint}/people/${person}`, { changes: { adjustment: { from: null, to: -0.5 } }, reason: 'Course' });
  for (const status of ['Active', 'Closed']) await made(`/api/capacity/pis/${pi}/status`, { status });
  const { users } = (await s.admin('GET', '/api/users')).body;
  await s.admin('PATCH', `/api/users/${users.find((u: any) => u.username === 'user1').id}`, { changes: { personId: { from: null, to: person } } });
});
afterAll(() => s.close());

it('decides for every table whether it belongs in a backup', async () => {
  const { rows } = await sql<{ name: string }>`select name from sqlite_schema where type = 'table' and name not like 'sqlite_%'`.execute(s.db);
  expect(rows.map((r) => r.name).sort()).toEqual([...TABLES, ...NOT_BACKED_UP].sort());
});
it('brings everything back exactly, into the same Falcon and into a new one', async () => {
  const file = await download(s, '/api/backup/file');
  const before = await contents(s);
  expect(JSON.stringify([...readExcel(file)])).not.toMatch(/\$argon2/);
  await manager('DELETE', `/api/plans/${p.plan}/lines/${p.line}`);
  await manager('PATCH', `/api/plans/${p.plan}`, { changes: { name: { from: 'Payments', to: 'Broken' } } });
  const check = await upload(s, 'check', file);
  expect(check.body.message).toBeUndefined();
  expect(check.body.tables.find((t: any) => t.name === 'Lines')).toEqual({ name: 'Lines', now: 25, then: 26 });
  expect((await manager('GET', `/api/plans/${p.plan}`)).body.name).toBe('Broken'); // Checking changes nothing.
  expect((await upload(s, 'restore', file)).status).toBe(200);
  const after = await contents(s);
  for (const t of TABLES) if (t !== 'audit_entry') expect(after[t], t).toEqual(before[t]);
  // History keeps what happened since, and loses nothing.
  expect(after.audit_entry).toEqual(expect.arrayContaining(before.audit_entry!));
  expect(after.audit_entry!.length).toBe(before.audit_entry!.length + 2);
  expect((await s.admin('GET', '/api/users')).body.users.find((u: any) => u.username === 'user1').personId).toBe(person);

  const fresh = await start();
  const report = (await upload(fresh, 'restore', file)).body;
  expect(report.missingLogins).toEqual(['user1', 'user2']);
  const there = await contents(fresh);
  for (const t of TABLES) if (t !== 'audit_entry') expect(there[t], t).toEqual(before[t]);
  expect(there.audit_entry).toEqual(expect.arrayContaining(before.audit_entry!));
  expect((await fresh.admin('GET', `/api/plans/${p.plan}/project`)).body.costs.total).toBe((await manager('GET', `/api/plans/${p.plan}/project`)).body.costs.total);
  // A second restore of the same file adds no history twice.
  expect((await upload(fresh, 'restore', file)).body.historyAdded).toBe(0);
  await fresh.close();
});
it('restores a backup made before leave and capacity existed', async () => {
  const file = await download(s, '/api/backup/file');
  const older = edit(file, (b) => {
    const added = ['Countries', 'Organisation', 'Team allocations', 'Capacity holidays', 'Leave types', 'Leave', 'PIs', 'Sprints', 'Capacity changes', 'Closed PI figures'];
    for (const name of added) expect(b.delete(name), name).toBe(true);
    b.set('About', b.get('About')!.filter((r) => !r.some((c) => added.includes(c))));
    const drop = (sheet: string, columns: string[]) => { const rows = b.get(sheet)!; for (const c of columns) { const i = at(rows, c); expect(i, c).toBeGreaterThan(-1); for (const r of rows) r.splice(i, 1); } };
    drop('Settings', ['Weekend', 'Sprint days', 'Past leave open']); drop('People', ['In capacity', 'Country id', 'Country name']); drop('Plans', ['Own calendar', 'Country id', 'Country name']); drop('Teams', ['Organisation team id', 'Organisation team']);
  });
  const fresh = await start();
  const check = await upload(fresh, 'check', older);
  expect(check.body.message).toBeUndefined();
  expect(check.body.notes.join()).toMatch(/before Falcon kept countries, organisation, .*PIs/);
  expect((await upload(fresh, 'restore', older)).body.message).toBeUndefined();
  expect((await fresh.admin('GET', '/api/capacity/settings')).body).toMatchObject({ weekend: [6, 7], sprintDays: 10, types: expect.arrayContaining([expect.objectContaining({ name: 'Annual leave' })]) });
  expect((await fresh.admin('GET', '/api/people')).body.total).toBe(1);
  await fresh.close();
});
it('restores a backup made before plans could follow a Capacity calendar', async () => {
  const older = edit(await download(s, '/api/backup/file'), (b) => {
    const rows = b.get('Plans')!;
    for (const c of ['Own calendar', 'Country id', 'Country name']) { const i = at(rows, c); expect(i, c).toBeGreaterThan(-1); for (const r of rows) r.splice(i, 1); }
  });
  const fresh = await start();
  expect((await upload(fresh, 'restore', older)).body.message).toBeUndefined();
  const settings = (await fresh.admin('GET', `/api/plans/${p.plan}/settings`)).body;
  // Its costs stay as they were until someone chooses a calendar.
  expect(settings.calendar).toBe('own');
  await fresh.close();
});
it('restores a backup made before countries existed, with its holidays shared by everyone', async () => {
  const older = edit(await download(s, '/api/backup/file'), (b) => {
    b.delete('Countries');
    b.set('About', b.get('About')!.filter((r) => !r.includes('Countries')));
    const holidays = b.get('Capacity holidays')!, id = at(holidays, 'Country id');
    b.set('Capacity holidays', holidays.filter((r, i) => i === 0 || !r[id]));
    for (const [sheet, columns] of [['People', ['Country id', 'Country name']], ['Plans', ['Own calendar', 'Country id', 'Country name']], ['Capacity holidays', ['Id', 'Country id', 'Country name']]] as const) for (const c of columns) { const rows = b.get(sheet)!, i = at(rows, c); expect(i, c).toBeGreaterThan(-1); for (const r of rows) r.splice(i, 1); }
  });
  const fresh = await start();
  const check = await upload(fresh, 'check', older);
  expect(check.body.message).toBeUndefined();
  expect(check.body.notes.join()).toMatch(/before Falcon kept countries/);
  expect((await upload(fresh, 'restore', older)).body.message).toBeUndefined();
  expect((await fresh.admin('GET', '/api/capacity/settings')).body).toMatchObject({ countries: [], withoutCountry: 1, holidays: [{ date: '2027-04-05', name: 'Spring holiday', countryId: null }] });
  await fresh.close();
});
it('refuses a backup whose leave or PIs were edited into something impossible', async () => {
  const file = await download(s, '/api/backup/file');
  const refused = async (change: (b: Map<string, string[][]>) => void) => { const r = await upload(s, 'restore', edit(file, change)); expect(r.status, JSON.stringify(r.body)).toBe(422); return r.body.message as string; };
  expect(await refused((b) => { const r = b.get('Leave')!; r.push(r[1]!.with(at(r, 'Id'), '11111111-1111-4111-8111-111111111111')); })).toMatch(/Lina Aziz has overlapping leave/);
  expect(await refused((b) => { const r = b.get('Capacity holidays')!; r.push(r[1]!.with(at(r, 'Id'), '11111111-1111-4111-8111-111111111113')); })).toMatch(/Capacity holidays, row \d+: repeats another row/);
  expect(await refused((b) => { const r = b.get('Sprints')!; r[1]![at(r, 'End date')] = '46900'; })).toMatch(/outside the dates of PI 1/);
  expect(await refused((b) => { const r = b.get('Team allocations')!; r.push(r[1]!.with(at(r, 'Id'), '11111111-1111-4111-8111-111111111112').with(at(r, 'Team id'), '')); })).toMatch(/more than 100%/);
});
it('restores a backup made before lines could wait for each other, and refuses lines that wait in a circle', async () => {
  const base = `/api/plans/${p.plan}`, line = async (name: string) => (await s.admin('POST', `${base}/lines`, { name, workstream: 'Order', startDate: '2027-02-01', endDate: '2027-02-10' })).body.id as string;
  const first = await line('First'), second = await line('Second');
  expect((await s.admin('POST', `${base}/dependencies`, { lineId: second, afterId: first })).status).toBe(200);
  const file = await download(s, '/api/backup/file');
  const circle = edit(file, (b) => { const r = b.get('Dependencies')!; r.push(r[1]!.with(at(r, 'Id'), '11111111-1111-4111-8111-111111111114').with(at(r, 'Line id'), first).with(at(r, 'After id'), second)); });
  expect((await upload(s, 'restore', circle)).body.message).toMatch(/First waits for work that waits for it in turn/);
  const fresh = await start();
  expect((await upload(fresh, 'restore', edit(file, (b) => { b.delete('Dependencies'); b.set('About', b.get('About')!.filter((r) => !r.includes('Dependencies'))); }))).body.message).toBeUndefined();
  expect((await fresh.admin('GET', `${base}/project`)).body.lines.find((l: any) => l.name === 'Second').after).toEqual([]);
  await fresh.close();
  for (const id of [first, second]) await s.admin('DELETE', `${base}/lines/${id}`);
});
it('restores a backup made before capabilities existed, and keeps the list', async () => {
  const older = edit(await download(s, '/api/backup/file'), (b) => {
    b.delete('Capabilities');
    b.set('About', b.get('About')!.filter((r) => !r.includes('Capabilities')));
    for (const sheet of ['People', 'Roles']) for (const c of ['Capability id', 'Capability name']) { const rows = b.get(sheet)!, i = at(rows, c); expect(i, c).toBeGreaterThan(-1); b.set(sheet, rows.map((r) => r.filter((_, k) => k !== i))); }
  });
  const fresh = await start();
  expect((await upload(fresh, 'check', older)).body.notes.join()).not.toMatch(/capabilities/);
  expect((await upload(fresh, 'restore', older)).body.message).toBeUndefined();
  expect((await fresh.admin('GET', '/api/capacity/settings')).body.capabilities.map((c: any) => [c.name, c.people])).toEqual([['Development', 0], ['Implementation', 0], ['Quality Assurance', 0]]);
  await fresh.close();
});
it('can go back to the copy made before a restore', async () => {
  const file = await download(s, '/api/backup/file');
  await manager('PATCH', `/api/plans/${p.plan}`, { changes: { sponsor: { from: '', to: 'Noor' } } });
  await upload(s, 'restore', file);
  expect((await manager('GET', `/api/plans/${p.plan}`)).body.sponsor).toBe('');
  const { copies } = (await s.admin('GET', '/api/backup')).body;
  expect(copies[0].reason).toBe('before-restore');
  expect((await s.admin('POST', `/api/backup/copies/${copies[0].name}/restore`)).status).toBe(200);
  expect((await manager('GET', `/api/plans/${p.plan}`)).body.sponsor).toBe('Noor');
  expect((await s.admin('POST', '/api/backup/copies/..%2Ffalcon.db/restore')).status).toBe(404);
});
it('accepts edited values, and explains every problem without changing anything', async () => {
  const file = await download(s, '/api/backup/file');
  const good = edit(file, (b) => { const r = b.get('Milestones')!; r[1]![at(r, 'Name')] = 'Launch'; r[1]![at(r, 'Target date')] = '46480'; });
  expect((await upload(s, 'restore', good)).body.message).toBeUndefined();
  expect((await manager('GET', `/api/plans/${p.plan}/milestones`)).body.milestones[0]).toMatchObject({ name: 'Launch', targetDate: '2027-04-03' });
  const before = await contents(s);
  const broken = async (change: (b: Map<string, string[][]>) => void) => { const r = await upload(s, 'restore', edit(file, change)); expect(r.status, JSON.stringify(r.body)).toBe(422); return r.body.message; };
  const set = (sheet: string, column: string, v: string, row = 1) => (b: Map<string, string[][]>) => { const r = b.get(sheet)!; r[row]![at(r, column)] = v; };
  expect(await broken((b) => { set('Plans', 'Start date', '31/12/2027')(b); set('Plans', 'Committed', 'maybe')(b); })).toBe('Plans, row 2: "Start date" should be a date such as 2027-01-31, not "31/12/2027"\nPlans, row 2: "Committed" should be Yes or No, not "maybe"');
  expect(await broken((b) => { b.delete('Lines'); })).toMatch(/The Lines sheet is missing/);
  expect(await broken((b) => { b.get('Lines')![0]![1] = 'Titel'; })).toMatch(/Lines has a column Falcon does not know: "Titel"/);
  expect(await broken((b) => { b.get('People')!.splice(1, 1); })).toMatch(/Milestones, row 2: refers to something that is not on the People sheet/);
  expect(await broken(set('Lines', 'Status', 'Donee'))).toMatch(/Lines, row 2: has a value Falcon does not allow/);
  expect(await broken((b) => { const r = b.get('People')!; r.push([...r[1]!]); })).toMatch(/People, row 3: repeats another row/);
  expect(await broken(set('Lines', 'End date', '2029-01-01'))).toMatch(/"Card rails" is outside the plan dates/);
  expect(await broken(set('Team roles', 'Quantity', '0.1'))).toMatch(/Payments: Squad has 0.1 places for Developer/);
  expect(await broken((b) => { b.get('Long text')!.splice(2, 1); })).toMatch(/Versions, row 2: part of "Snapshot" is missing/);
  expect(await broken((b) => { b.get('About')![0]![0] = 'My sheet'; })).toMatch(/not a Falcon backup/);
  expect((await upload(s, 'check', Buffer.from('nonsense'))).body.message).toMatch(/not an Excel file/);
  expect(await contents(s)).toEqual(before);
  const notes = (await upload(s, 'check', edit(file, (b) => { b.get('Lines')!.pop(); }))).body.notes;
  expect(notes[0]).toMatch(/Lines had 26 rows when the backup was made and has 25 now/);
});
it('is for SuperAdmins only', async () => {
  for (const url of ['/api/backup', '/api/backup/file', '/api/excel/users']) expect((await manager('GET', url)).status).toBe(403);
  expect((await upload(s, 'restore', Buffer.from(''), 'user1')).status).toBe(403);
});

it('exports each page with its filters, and hides what the page hides', async () => {
  const viewer = await s.member('Plan viewers');
  const name = (await s.admin('GET', '/api/users')).body.users.at(-1).username;
  const book = async (path: string, user?: string) => readExcel(await download(s, `/api/excel${path}`, user));
  const [full, limited] = [await book(`/plans/${p.plan}/project`), await book(`/plans/${p.plan}/project`, name)];
  const cell = (rows: string[][], header: string, i = 1) => { const h = rows.findIndex((r) => r.includes(header)); return rows[h + i]![rows[h]!.indexOf(header)]; };
  const shown = (await manager('GET', `/api/plans/${p.plan}/project`)).body;
  expect(Number(cell(full.get('Project plan')!, 'Total (AED)', shown.lines.length + 1))).toBe(Number(shown.costs.total));
  expect(JSON.stringify([...full])).toContain('Cost by quarter');
  expect(JSON.stringify([...limited])).not.toMatch(/Cost by|\(AED\)|Rate/);
  const filtered = await book(`/plans/${p.plan}/project?workstream=Build`);
  expect(filtered.get('Summary')!.flat()).toContain('Filters: Workstream: Build');
  expect(filtered.get('Project plan')!).toHaveLength(3);
  expect(JSON.stringify([...await book('/people')])).toContain('lina@example.com');
  expect(JSON.stringify([...await book(`/plans/${p.plan}/history`, name)])).not.toMatch(/3\.6725|lina@/);
  expect((await book(`/plans/${p.plan}/resourcing?team=${p.team}`)).get('Summary')!.flat()).toContain('Filters: Team: Squad');
  expect((await viewer('GET', '/api/excel/people')).status).toBe(403);
  const cost = await book(`/plans/${p.plan}/cost?split=role&kind=people&from=2027-04-01&to=2027-06-30`), view = (await manager('GET', `/api/plans/${p.plan}/cost?split=role&kind=people&from=2027-04-01&to=2027-06-30`)).body;
  expect(Number(cell([...cost.values()][1]!, 'Total (AED)', view.costs.rows.length + 1))).toBe(Number(view.costs.total));
  expect(JSON.stringify([...await book('/history?plan=none')])).not.toContain('Card rails');
  expect((await viewer('GET', `/api/excel/plans/${p.plan}/cost`)).status).toBe(403);
  expect(JSON.stringify([...await book('/settings')])).toMatch(/Asia\/Karachi.*Flexi/);
  for (const path of ['/plans', '/people', '/users', '/workload', '/history', ...['project', 'milestones', 'catalogue', 'resourcing', 'history', 'cost', 'budget', 'settings'].map((x) => `/plans/${p.plan}/${x}`)]) {
    const b = await book(path);
    expect([...b.keys()][0], path).toBe('Summary');
    expect(b.size, path).toBeGreaterThan(1);
  }
});
