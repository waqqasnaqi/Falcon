// Walks the main journeys in a real browser against an empty database and the production build.
// Needs: npm run build, and Playwright with Chromium. Works in a new temporary folder each time.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { AxeBuilder } = require('@axe-core/playwright');

const PORT = 4100, URL_ = `http://127.0.0.1:${PORT}`, PW = 'a long enough password', shots = process.env.E2E_SHOTS;
const data = await mkdtemp(`${tmpdir()}/falcon-e2e-`);
const ready = async () => { for (let i = 0; i < 100; i++) { if (await fetch(`${URL_}/healthz`).then((r) => r.ok, () => false)) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error('Falcon did not start'); };
const launch = () => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'apps/server/dist/main.js'], { env: { ...process.env, DATA_DIR: data, PORT, SETUP_CODE: 'e2e', INSECURE_COOKIES: 'true' }, stdio: ['ignore', 'ignore', 'inherit'] });
let server = launch();
const browser = await chromium.launch();
const step = async (name, work) => { await work(); console.log(`ok  ${name}`); };

const open = async (options = {}) => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 860 }, ...options })).newPage();
  page.setDefaultTimeout(8000);
  page.problems = []; page.payloads = [];
  page.on('pageerror', (e) => page.problems.push(e.message));
  page.on('response', async (r) => { if (r.url().includes('/api/')) page.payloads.push(await r.text().catch(() => '')); });
  await page.goto(URL_);
  return page;
};
const fill = async (page, values) => { for (const [label, v] of Object.entries(values)) { const f = page.getByLabel(label, { exact: true }); (await f.evaluate((e) => e.tagName)) === 'SELECT' ? await f.selectOption({ label: v }) : await f.fill(v); } };
const press = (page, name) => page.getByRole('button', { name, exact: true }).click();
const accessible = async (page, name) => {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  assert.deepEqual(violations.map((v) => `${name}: ${v.id} ${v.nodes[0].target} ${v.nodes[0].failureSummary}`), []);
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const signIn = async (username, options) => { const p = await open(options); await fill(p, { Username: username, Password: PW }); await press(p, 'Sign in'); await p.getByRole('heading', { name: 'Plans', exact: true }).waitFor(); return p; };

try {
  await ready();
  let admin, maya, projectUrl;
  await step('set up the first SuperAdmin', async () => {
    admin = await open();
    await accessible(admin, 'setup');
    await fill(admin, { 'Setup code': 'e2e', Username: 'admin', Password: 'short' });
    await press(admin, 'Create SuperAdmin');
    await admin.getByText('Use at least 12 characters').first().waitFor();
    await fill(admin, { Password: PW });
    await press(admin, 'Create SuperAdmin');
    await admin.getByRole('link', { name: 'My first plan' }).waitFor();
  });
  await step('add a plan manager and a viewer', async () => {
    await admin.getByRole('link', { name: 'Users' }).click();
    for (const [name, group] of [['maya', 'Plan managers'], ['viewer', 'Plan viewers'], ['rana', 'Resource managers']]) {
      await press(admin, 'Add user');
      await fill(admin, { Username: name, Password: PW });
      await admin.getByLabel(group).check();
      if (name === 'maya') await accessible(admin, 'add-user');
      await admin.getByRole('dialog').getByRole('button', { name: 'Add user' }).click();
      await admin.getByRole('cell', { name, exact: true }).waitFor();
    }
    await accessible(admin, 'users');
  });
  await step('create a plan, roles with rates and a team', async () => {
    maya = await signIn('maya');
    await press(maya, 'Create plan');
    await fill(maya, { Name: 'Payments 2027', 'Start date': '2027-01-01', 'End date': '2027-12-31' });
    await maya.getByRole('dialog').getByRole('button', { name: 'Create plan' }).click();
    for (const [name, rate] of [['Developer', '1000'], ['Tester', '500']]) {
      await press(maya, 'Add role');
      await fill(maya, { Name: name, Rate: rate });
      await maya.getByRole('dialog').getByRole('button', { name: 'Add role' }).click();
      await maya.getByRole('cell', { name, exact: true }).waitFor();
    }
    await press(maya, 'Add team');
    await fill(maya, { Name: 'Squad', 'Developer, grade 8, FTE': '2', 'Tester, grade 8, FTE': '1' });
    await maya.getByRole('dialog').getByRole('button', { name: 'Add team' }).click();
    await maya.getByText('2 × Developer, 1 × Tester').waitFor();
    await accessible(maya, 'teams');
  });
  await step('add a line, assign the team and see AED 27,500', async () => {
    await maya.getByRole('link', { name: 'Project plan' }).click();
    await press(maya, 'Add line');
    await fill(maya, { Name: 'Card rails', Workstream: 'Build', 'Start date': '2027-04-01', 'End date': '2027-04-30' });
    await maya.getByRole('dialog').getByRole('button', { name: 'Add line' }).click();
    await maya.getByRole('heading', { name: 'Card rails' }).waitFor();
    await fill(maya, { 'Allocation %': '50' });
    await press(maya, 'Assign team');
    await maya.getByText('= AED 27,500.00').waitFor();
    await maya.getByRole('cell', { name: '22,000' }).waitFor();
    await maya.waitForTimeout(300);
    await accessible(maya, 'line-panel');
    await press(maya, 'Close');
    projectUrl = maya.url();
    await accessible(maya, 'project');
  });
  await step('keep people once, and hide contact details', async () => {
    const rana = await signIn('rana');
    await rana.getByRole('link', { name: 'People' }).click();
    await rana.getByText('The directory is empty').waitFor();
    const add = async (button = 'Add person') => rana.getByRole('dialog').getByRole('button', { name: button }).click();
    await press(rana, 'Add person');
    await fill(rana, { Name: 'Sam Lee', Email: 'sam@example.com', Employer: 'Acme' });
    await accessible(rana, 'add-person');
    await add();
    await rana.getByRole('cell', { name: 'sam@example.com' }).waitFor();
    await press(rana, 'Add person');
    await fill(rana, { Name: 'Sam Lee' });
    await add();
    await rana.getByText('Sam Lee is already in the directory (Acme)').waitFor();
    await add('Add anyway');
    await rana.getByText('2 in the directory').waitFor();
    await accessible(rana, 'people');
    await rana.getByLabel('Employer').selectOption('Acme');
    await rana.getByText('1 of 2').waitFor();
    assert(rana.url().includes('employer=Acme'));
    await maya.getByRole('link', { name: 'All plans' }).click();
    await maya.getByRole('link', { name: 'People' }).click();
    await maya.getByRole('cell', { name: 'Sam Lee' }).first().waitFor();
    assert(!maya.payloads.join().includes('sam@example.com'), 'Plan manager received contact details');
    assert.deepEqual(rana.problems, []);
  });
  await step('add a milestone and see it on the timeline', async () => {
    await maya.goto(projectUrl);
    await maya.getByRole('link', { name: 'Milestones' }).click();
    await press(maya, 'Add milestone');
    await fill(maya, { Name: 'Go live', 'Target date': '2027-04-20', Status: 'At Risk', Line: 'Build: Card rails' });
    await accessible(maya, 'add-milestone');
    await maya.getByRole('dialog').getByRole('button', { name: 'Add milestone' }).click();
    await maya.getByRole('cell', { name: 'Go live', exact: true }).waitFor();
    await accessible(maya, 'milestones');
    await maya.getByRole('link', { name: 'Project plan' }).click();
    await maya.getByText('Milestone: Go live').waitFor();
    await accessible(maya, 'timeline');
  });
  await step('duplicate and archive lines, then move dates together', async () => {
    const panel = async (name) => maya.getByRole('button', { name: new RegExp(`open ${name}$`) }).click();
    await panel('Card rails');
    await press(maya, 'Duplicate');
    await maya.getByLabel('Name of Card rails (copy)').waitFor();
    await maya.getByLabel('Select all in Build').check();
    await maya.getByText('2 selected').waitFor();
    await fill(maya, { 'New end': '2027-05-31' });
    await accessible(maya, 'bulk');
    await press(maya, 'Change dates');
    await maya.waitForFunction(() => document.querySelector('[aria-label="End of Card rails"]').value === '2027-05-31');
    await maya.getByText('selected').waitFor({ state: 'detached' });
    await maya.getByLabel('Select Card rails', { exact: true }).check();
    await fill(maya, { 'New end': '2027-04-30' });
    await press(maya, 'Change dates');
    await maya.waitForFunction(() => document.querySelector('[aria-label="End of Card rails"]').value === '2027-04-30');
    await maya.getByText('selected').waitFor({ state: 'detached' });
    await panel('Card rails \\(copy\\)');
    await press(maya, 'Archive');
    await maya.getByLabel('Name of Card rails (copy)').waitFor({ state: 'detached' });
    await maya.getByLabel('Show').selectOption({ label: 'Archived (1)' });
    await maya.getByLabel('Name of Card rails (copy)').waitFor();
    await press(maya, 'Clear filters');
    await maya.getByLabel('Name of Card rails', { exact: true }).waitFor();
  });
  await step('fill places, see what is open, and transfer someone', async () => {
    const rana = await signIn('rana');
    await rana.goto(projectUrl);
    await rana.getByRole('link', { name: 'Resourcing' }).click();
    await rana.getByText('0 people assigned').waitFor();
    await press(rana, 'Assign someone as Developer in Squad');
    const dialog = rana.getByRole('dialog');
    await dialog.getByLabel('Person').selectOption({ index: 1 });
    await accessible(rana, 'assign');
    await press(rana, 'Assign person');
    await rana.getByText('Every place').waitFor({ state: 'detached' });
    await rana.getByText('1 person assigned').waitFor();
    await press(rana, 'Actions for Sam Lee, Developer');
    await rana.getByRole('menuitem', { name: 'Transfer' }).click();
    await fill(rana, { 'New place': 'Tester in Squad', 'Starts there on': '2027-04-15' });
    await press(rana, 'Transfer person');
    await press(rana, 'Actions for Sam Lee, Tester');
    await rana.keyboard.press('Escape');
    await rana.getByLabel('View by').selectOption('quarter');
    await rana.getByRole('columnheader', { name: /Q1/ }).waitFor();
    await rana.getByLabel('View by').selectOption('');
    await accessible(rana, 'resourcing');
    // A second plan may use the same person, but only after confirming.
    await rana.goto(`${URL_}/workload?plans=all&from=2027-04-01&to=2027-06-30`);
    await rana.getByRole('button', { name: /Sam Lee.*2 assignments/ }).click();
    await rana.getByRole('link', { name: 'Payments 2027' }).first().waitFor();
    await accessible(rana, 'workload');
    assert.deepEqual(rana.problems, []);
  });
  await step('save a version, change the plan and restore it', async () => {
    await maya.getByRole('link', { name: 'History' }).click();
    await press(maya, 'Save version');
    await fill(maya, { Name: 'Approved' });
    await maya.getByRole('dialog').getByRole('button', { name: 'Save version' }).click();
    await maya.getByRole('cell', { name: 'Approved', exact: true }).waitFor();
    await maya.getByRole('link', { name: 'Teams and rates' }).click();
    await press(maya, 'AED 1,000.00 per day, edit rate for Developer');
    await fill(maya, { Rate: '2000' });
    await press(maya, 'Save rate');
    await maya.getByText('AED 2,000.00 per day').waitFor();
    await maya.getByRole('link', { name: 'History' }).click();
    await accessible(maya, 'history');
    await press(maya, 'Restore Approved');
    await press(maya, 'Restore version');
    await maya.getByRole('cell', { name: 'Before restoring Approved', exact: true }).waitFor();
    await maya.getByRole('link', { name: 'Teams and rates' }).click();
    await maya.getByText('AED 1,000.00 per day').waitFor();
  });
  await step('edit, commit, duplicate, filter and delete plans', async () => {
    await maya.getByRole('link', { name: 'Falcon' }).click();
    const menu = async (plan, item) => { await press(maya, `Actions for ${plan}`); await maya.getByRole('menuitem', { name: item, exact: true }).click(); };
    await menu('Payments 2027', 'Edit details');
    await fill(maya, { Status: 'Active', Department: 'Retail' });
    await accessible(maya, 'edit-plan');
    await press(maya, 'Save plan');
    await maya.getByRole('cell', { name: 'Retail' }).waitFor();
    await menu('Payments 2027', 'Commit');
    await press(maya, 'Commit plan');
    await maya.getByRole('cell', { name: 'Yes' }).waitFor();
    await menu('Payments 2027', 'Duplicate');
    await press(maya, 'Duplicate plan');
    await maya.getByRole('link', { name: 'Payments 2027 copy', exact: true }).waitFor();
    // The copy holds the same people, so committing it as well would double-book them.
    await menu('Payments 2027 copy', 'Commit');
    await press(maya, 'Commit plan');
    await maya.getByText(/Sam Lee to 200%/).waitFor();
    await accessible(maya, 'commit-warning');
    await press(maya, 'Cancel');
    await accessible(maya, 'plans');
    await maya.getByLabel('Status').selectOption('Active');
    await maya.getByRole('link', { name: 'Payments 2027 copy', exact: true }).waitFor({ state: 'detached' });
    await press(maya, 'Clear filters');
    await menu('Payments 2027 copy', 'Delete');
    await press(maya, 'Delete plan');
    await maya.getByRole('link', { name: 'Payments 2027 copy', exact: true }).waitFor({ state: 'detached' });
    await maya.goto(projectUrl);
  });
  await step('edit in the grid; a refused value goes back', async () => {
    const name = maya.getByLabel('Name of Card rails');
    await name.fill('Card payments'); await name.press('Enter');
    await maya.getByLabel('Name of Card payments').waitFor();
    const end = maya.getByLabel('End of Card payments');
    await end.fill('2028-06-01'); await end.press('Enter');
    await maya.getByText('The plan ends on 2027-12-31').waitFor();
    await maya.waitForFunction(() => document.querySelector('[aria-label="End of Card payments"]').value === '2027-04-30');
    const again = maya.getByLabel('Name of Card payments');
    await again.fill('Nonsense'); await again.press('Escape');
    assert.equal(await again.inputValue(), 'Card payments');
  });
  await step('stop two people overwriting each other', async () => {
    const other = await signIn('admin');
    await other.goto(projectUrl);
    const theirs = other.getByLabel('Name of Card payments');
    await theirs.fill('Card schemes');
    const mine = maya.getByLabel('Name of Card payments');
    await mine.fill('Card network'); await mine.press('Enter');
    await maya.getByLabel('Name of Card network').waitFor();
    await theirs.press('Enter');
    await other.getByText('Someone else changed this first').waitFor();
    await accessible(other, 'conflict');
    await press(other, 'Reload');
    await other.getByLabel('Name of Card network').waitFor();
    assert.deepEqual(other.problems, []);
  });
  await step('a viewer sees the same plan and never receives a cost', async () => {
    const viewer = await signIn('viewer', { colorScheme: 'dark' });
    await viewer.goto(projectUrl);
    await viewer.getByLabel('Name of Card network').waitFor();
    await accessible(viewer, 'viewer');
    await viewer.getByRole('button', { name: /open Card network/ }).click();
    await viewer.getByRole('cell', { name: 'Squad' }).waitFor();
    await viewer.keyboard.press('Escape');
    await viewer.getByRole('link', { name: 'Teams and rates' }).click();
    await viewer.getByRole('cell', { name: 'Developer', exact: true }).waitFor();
    await viewer.getByRole('link', { name: 'History' }).click();
    await viewer.getByText('Approved').first().waitFor();
    const seen = (await viewer.locator('body').innerText()) + viewer.payloads.filter((p) => !p.includes('"state"')).join();
    for (const leak of ['27,500', '27500', '22000', '1000', '"costs"', '"rates"']) assert(!seen.includes(leak), `Viewer received ${leak}`);
    assert.equal(await viewer.getByRole('button', { name: /^Add/ }).count(), 0);
    assert.deepEqual(viewer.problems, []);
  });
  await step('no page scrolls sideways on a phone', async () => {
    const phone = await signIn('admin', { viewport: { width: 390, height: 844 } });
    const plan = projectUrl.replace(/\/project.*/, '');
    for (const [name, url] of Object.entries({ plans: `${URL_}/plans`, people: `${URL_}/people`, users: `${URL_}/users`, project: `${plan}/project`, milestones: `${plan}/milestones`, resourcing: `${plan}/resourcing`, workload: `${URL_}/workload`, backup: `${URL_}/backup`, teams: `${plan}/teams`, history: `${plan}/history` })) {
      await phone.goto(url);
      await phone.getByRole('heading', { level: 1 }).waitFor();
      assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${name} scrolls sideways`);
      await accessible(phone, `phone-${name}`);
    }
    await phone.goto(`${plan}/project`);
    await press(phone, 'Filters');
    await phone.getByRole('search').getByLabel('Status').selectOption('Planned');
    await press(phone, 'Clear filters');
    assert.deepEqual(phone.problems, []);
  });
  await step('export, back up, stop for the weekend, and restore', async () => {
    const boss = await signIn('admin');
    const save = async (name) => { const [file] = await Promise.all([boss.waitForEvent('download'), press(boss, name)]); return { path: await file.path(), name: file.suggestedFilename() }; };
    await boss.goto(projectUrl);
    assert.match((await save('Export to Excel')).name, /^Falcon Payments 2027 project plan .+\.xlsx$/);
    await boss.goto(`${URL_}/backup`);
    const backup = await save('Download backup');
    assert.match(backup.name, /^Falcon backup .+\.xlsx$/);

    // Stopping and starting the server keeps the data and the sign-in.
    const stopped = new Promise((done) => server.once('exit', done));
    server.kill('SIGTERM');
    assert.equal(await stopped, 0);
    server = launch();
    await ready();
    await boss.goto(projectUrl);
    const name = boss.getByLabel('Name of Card network');
    await name.fill('Changed on Monday'); await name.press('Enter');
    await boss.getByLabel('Name of Changed on Monday').waitFor();

    await boss.goto(`${URL_}/backup`);
    await boss.getByRole('cell', { name: 'Falcon stopped' }).waitFor();
    await writeFile(`${data}/wrong.xlsx`, 'not a workbook');
    await boss.getByLabel('Backup file').setInputFiles(`${data}/wrong.xlsx`);
    await boss.getByText('This is not an Excel file').waitFor();
    await boss.getByLabel('Backup file').setInputFiles(backup.path);
    await boss.getByText('The file was checked and can be restored').waitFor();
    await accessible(boss, 'restore');
    await press(boss, 'Replace everything');
    await boss.getByRole('cell', { name: 'Before a restore' }).waitFor();
    await accessible(boss, 'backup');
    await boss.goto(projectUrl);
    await boss.getByLabel('Name of Card network').waitFor();
    // And the restore itself can be undone.
    await boss.goto(`${URL_}/backup`);
    await boss.getByRole('row', { name: /Before a restore/ }).getByRole('button').click();
    await press(boss, 'Replace everything');
    await boss.getByText('Restored.').waitFor();
    await boss.goto(projectUrl);
    await boss.getByLabel('Name of Changed on Monday').waitFor();
    assert.deepEqual(boss.problems, []);
  });
  await step('sign out ends the session', async () => {
    await press(maya, 'maya');
    await maya.getByRole('menuitem', { name: 'Sign out' }).click();
    await maya.getByRole('heading', { name: 'Sign in to Falcon' }).waitFor();
    await accessible(maya, 'sign-in');
    assert.deepEqual([...maya.problems, ...admin.problems], []);
  });
} finally {
  await browser.close();
  server.kill();
}
