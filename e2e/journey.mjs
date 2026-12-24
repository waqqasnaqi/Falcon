// Walks the first milestone in a real browser against an empty database and the production build.
// Needs: npm run build, a PostgreSQL superuser URL in E2E_PG, and Playwright with Chromium.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import pg from 'pg';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { AxeBuilder } = require('@axe-core/playwright');

const PG = process.env.E2E_PG ?? 'postgres://postgres@127.0.0.1:5544';
const PORT = 4100, URL_ = `http://127.0.0.1:${PORT}`, DB = 'falcon_e2e', PW = 'a long enough password', shots = process.env.E2E_SHOTS;
const owner = new pg.Client(`${PG}/postgres`);
await owner.connect();
await owner.query(`drop database if exists ${DB} with (force)`);
await owner.query(`create database ${DB}`);
await owner.end();
const run = (file, env) => spawn(process.execPath, [file], { env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] });
await new Promise((ok, no) => run('apps/server/dist/migrate.js', { DATABASE_URL: `${PG}/${DB}`, MIGRATIONS_DIR: 'db/migrations' }).on('exit', (c) => (c ? no(new Error('Migration failed')) : ok())));
const server = run('apps/server/dist/main.js', { DATABASE_URL: `${PG}/${DB}`, PORT, SETUP_CODE: 'e2e', INSECURE_COOKIES: 'true' });
const browser = await chromium.launch();
const step = async (name, work) => { await work(); console.log(`ok  ${name}`); };

const open = async (options = {}) => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 860 }, ...options })).newPage();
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
  for (let i = 0; i < 50; i++) { if (await fetch(`${URL_}/healthz`).then((r) => r.ok, () => false)) break; await new Promise((r) => setTimeout(r, 100)); }
  let admin, maya, projectUrl;
  await step('set up the first SuperAdmin', async () => {
    admin = await open();
    await accessible(admin, 'setup');
    await fill(admin, { 'Setup code': 'e2e', Username: 'admin', Password: 'short' });
    await press(admin, 'Create SuperAdmin');
    await admin.getByText('Use at least 12 characters').first().waitFor();
    await fill(admin, { Password: PW });
    await press(admin, 'Create SuperAdmin');
    await admin.getByText('No plans yet').waitFor();
  });
  await step('add a plan manager and a viewer', async () => {
    await admin.getByRole('link', { name: 'Users' }).click();
    for (const [name, group] of [['maya', 'Plan managers'], ['viewer', 'Plan viewers']]) {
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
      await fill(maya, { Name: name, 'Rate (AED)': rate });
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
    const seen = (await viewer.locator('body').innerText()) + viewer.payloads.filter((p) => !p.includes('"state"')).join();
    for (const leak of ['27,500', '27500', '22000', '1000', '"costs"', '"rates"']) assert(!seen.includes(leak), `Viewer received ${leak}`);
    assert.equal(await viewer.getByRole('button', { name: /^Add/ }).count(), 0);
    assert.deepEqual(viewer.problems, []);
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
