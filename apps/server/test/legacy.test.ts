import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { connect } from '../src/db.ts';
import { writeExcel } from '../src/excel.ts';
import { MIGRATIONS, PASSWORD, start } from './helpers.ts';

/** Runs one of the scripts that move data from the old Falcon, as a person would. */
const run = (script: string, ...args: string[]) => new Promise<{ code: number; output: string }>((done) => execFile(process.execPath, ['--import', 'tsx', '--disable-warning=ExperimentalWarning', `scripts/${script}.mjs`, ...args], { cwd: resolve(import.meta.dirname, '../../..') }, (error, out, err) => done({ code: error ? Number(error.code) : 0, output: out + err })));
const day = (n: number, more: object = {}) => ({ userId: 'u1', leaveTypeId: 't', startDate: `2027-04-0${n}`, endDate: `2027-04-0${n}`, ...more });
function backup(holidays: object[]): string {
  const data = { profiles: [{ userId: 'u1' }, { userId: 'u2' }], portfolios: [], areas: [], arts: [], teamAllocations: [], leaveTypes: [{ id: 't', name: 'Annual leave' }], holidays, publicHolidays: [], settings: {}, pis: [], activeCapacity: [] };
  const file = `${mkdtempSync(`${tmpdir()}/falcon-test-`)}/old.zip`;
  writeFileSync(file, zipSync(Object.fromEntries(Object.entries({ 'plan-1.json': { plans: {} }, 'team-capacity-1.json': { data }, 'kudos-1.json': { data: {} } }).map(([name, x]) => [name, strToU8(JSON.stringify(x))]))));
  return file;
}
const unpacked = () => readdirSync(tmpdir()).filter((f) => f.startsWith('falcon-legacy-'));

it('imports an old backup, but not leave that overlaps', async () => {
  const folder = mkdtempSync(`${tmpdir()}/falcon-test-`), before = unpacked();
  const refused = await run('import-legacy', backup([day(5, { endDate: '2027-04-07' }), day(6)]), folder);
  expect(refused.code).toBe(1);
  expect(refused.output).toMatch(/nothing was changed[\s\S]*User 01, from 2027-04-06/);
  const done = await run('import-legacy', backup([day(5, { halfDayEnd: true }), day(5, { halfDayStart: true }), day(6)]), folder);
  expect([done.code, done.output]).toEqual([0, expect.stringContaining("'leave records': 3")]);
  const db = connect(`${folder}/falcon.db`, MIGRATIONS);
  expect(await db.selectFrom('person').select('name').orderBy('name').execute()).toEqual([{ name: 'User 01' }, { name: 'User 02' }]);
  await db.destroy();
  expect(unpacked()).toEqual(before);
});

it('gives imported people their names and logins, and says when the spreadsheet is incomplete', async () => {
  const s = await start(), url = await s.app.listen({ host: '127.0.0.1', port: 0 }), zip = backup([]);
  const typeId = (await s.admin('GET', '/api/people')).body.types.find((t: any) => t.name === 'FTE').id;
  for (const name of ['User 01', 'User 02']) await s.admin('POST', '/api/people', { name, typeId });
  const map = (rows: (string | null)[][]) => { const file = `${mkdtempSync(`${tmpdir()}/falcon-test-`)}/users.xlsx`; writeFileSync(file, writeExcel([{ name: 'Users', tables: [{ data: true, columns: ['Name', 'Username', 'Password', 'User ID'].map((header) => ({ header })), rows }] }])); return run('map-legacy-users', zip, file, url, 'Admin', PASSWORD, '--apply'); };
  // A cell that is empty is left out of the file, and must not shift the ones after it.
  const refused = await map([['Lina & Co', 'lina@example.com', null, 'u1'], ['Sami', 'sami@example.com', null, null]]);
  expect([refused.code, refused.output]).toEqual([1, expect.stringContaining('missing in row 3')]);
  const done = await map([['Lina & Co', 'lina@example.com', null, 'u1'], ['SAMI NOUR', 'sami@example.com', 'x', 'u2']]);
  expect([done.code, done.output]).toEqual([0, expect.not.stringContaining('Failed')]);
  expect((await s.admin('GET', '/api/people')).body.people.map((p: any) => p.name).sort()).toEqual(['Lina & Co', 'Sami Nour']);
  expect((await s.admin('GET', '/api/users')).body.users.map((u: any) => u.username)).toEqual(expect.arrayContaining(['lina@example.com', 'sami@example.com']));
  await s.close();
});
