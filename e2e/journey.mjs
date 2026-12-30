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
const launch = () => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'apps/server/dist/main.js'], { env: { ...process.env, DATA_DIR: data, PORT, SETUP_CODE: 'e2e', INSECURE_COOKIES: 'true', BACKUP_DIR: '', ALERT_WEBHOOK_URL: '' }, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
let server = launch();
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] }); // the Kudos garden needs WebGL
const step = async (name, work) => {
  try { await work(); } catch (e) { if (shots) for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: `${shots}/failed-${i}.png` }).catch(() => {}); throw e; }
  console.log(`ok  ${name}`);
};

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
/** Ticks values in a filter that takes several. */
const tick = async (page, label, ...values) => {
  await page.getByRole('button', { name: new RegExp(`^${label}: `) }).click();
  for (const v of values) await page.getByRole('menuitemcheckbox', { name: v, exact: true }).click();
  await page.keyboard.press('Escape');
};
const menu = async (page, actions, item) => { await press(page, actions); await page.getByRole('menuitem', { name: item, exact: true }).click(); };
const press = (page, name) => page.getByRole('button', { name, exact: true }).click();
const accessible = async (page, name) => {
  // Colours are judged once everything has come to rest.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  assert.deepEqual(violations.map((v) => `${name}: ${v.id} ${v.nodes[0].target} ${v.nodes[0].failureSummary}`), []);
  if (shots) await page.screenshot({ path: `${shots}/${name}.png` });
};
const signIn = async (username, options, home = 'Plans') => { const p = await open(options); await fill(p, { Username: username, Password: PW }); await press(p, 'Sign in'); await p.getByRole('heading', { name: home, exact: true }).waitFor(); return p; };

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
    await admin.getByRole('link', { name: 'Admin' }).click();
    for (const [name, group] of [['maya', 'Plan managers'], ['viewer', 'Plan viewers'], ['rana', 'Resource managers'], ['cara', 'Capacity managers'], ['sam', 'Team members']]) {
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
    await maya.getByRole('link', { name: 'Overview' }).click();
    await maya.getByText('0 of 6 done').waitFor();
    await accessible(maya, 'overview-empty');
    await maya.getByRole('link', { name: 'Add roles and their rates' }).click();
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
    await tick(rana, 'Employer', 'Acme');
    await rana.getByText('1 of 2').waitFor();
    assert(rana.url().includes('employer=Acme'));
    await maya.getByRole('link', { name: 'Plans', exact: true }).click();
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
    const panel = (name) => menu(maya, `Actions for ${name}`, 'Open details');
    await panel('Card rails');
    await press(maya, 'Duplicate');
    await maya.getByLabel('Name of Card rails (copy)').waitFor();
    await maya.getByLabel('Select all in Build').check();
    await maya.getByText('2 selected').waitFor();
    await fill(maya, { 'New end': '2027-05-31' });
    await accessible(maya, 'bulk');
    await press(maya, 'Change lines');
    await maya.waitForFunction(() => document.querySelector('[aria-label="End of Card rails"]').value === '2027-05-31');
    await maya.getByText('selected').waitFor({ state: 'detached' });
    await maya.getByLabel('Select Card rails', { exact: true }).check();
    await fill(maya, { 'New end': '2027-04-30' });
    await press(maya, 'Change lines');
    await maya.waitForFunction(() => document.querySelector('[aria-label="End of Card rails"]').value === '2027-04-30');
    await maya.getByText('selected').waitFor({ state: 'detached' });
    await panel('Card rails (copy)');
    await press(maya, 'Archive');
    await maya.getByLabel('Name of Card rails (copy)').waitFor({ state: 'detached' });
    await maya.getByLabel('Show').selectOption({ label: 'Archived (1)' });
    await maya.getByLabel('Name of Card rails (copy)').waitFor();
    await press(maya, 'Clear filters');
    await maya.getByLabel('Name of Card rails', { exact: true }).waitFor();
  });
  await step('add, link and move lines in the grid, and always be asked before dates move', async () => {
    const row = (name) => maya.locator('tr[data-line]', { has: maya.getByLabel(`Name of ${name}`, { exact: true }) });
    const day = (name, which) => maya.getByLabel(`${which} of ${name}`, { exact: true }).inputValue();
    const dialog = maya.getByRole('dialog', { name: 'Change the dates of Card rails?' });
    // Drags one part of a bar sideways, by some days.
    const drag = async (name, grip, days) => {
      await row(name).scrollIntoViewIfNeeded();
      const bar = row(name).locator('[data-bar]').first(); await bar.hover();
      const box = await (grip ? row(name).locator(`[data-grip=${grip}]`) : bar).boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
      const px = (await maya.locator('th[data-period="2027-04"]').boundingBox()).width / 30;
      await maya.mouse.move(x, y); await maya.mouse.down(); await maya.mouse.move(x + 6, y); await maya.mouse.move(x + px * days, y, { steps: 5 }); await maya.mouse.up();
    };
    // Type a workstream and two lines without leaving the grid.
    await maya.getByLabel('New workstream').fill('Launch'); await maya.keyboard.press('Enter');
    await maya.getByLabel('New line in Launch', { exact: true }).waitFor();
    await maya.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'New line in Launch');
    for (const [name, from, to] of [['Rehearsal', '2027-05-01', '2027-05-14'], ['Go live week', '2027-05-15', '2027-05-21']]) {
      await maya.getByLabel('New line in Launch', { exact: true }).fill(name);
      await maya.getByLabel('Start of the new line in Launch').fill(from); await maya.getByLabel('End of the new line in Launch').fill(to);
      if (name === 'Rehearsal') await accessible(maya, 'grid-new-line');
      await maya.getByLabel('New line in Launch', { exact: true }).press('Enter');
      await maya.getByLabel(`Name of ${name}`).waitFor();
      assert.equal(await day(name, 'Start'), from);
    }
    // Rehearsal waits for Card rails, and Go live week waits for Rehearsal.
    await maya.getByRole('button', { name: /what Rehearsal starts after/ }).click();
    await maya.getByLabel('Work that comes before Rehearsal').selectOption({ label: 'Card rails' }); await press(maya, 'Add earlier work');
    await maya.getByRole('button', { name: 'Remove the link to Card rails' }).waitFor();
    await maya.getByLabel('Work that comes after Rehearsal').selectOption({ label: 'Go live week' }); await press(maya, 'Add later work');
    await maya.getByRole('button', { name: 'Remove the link to Go live week' }).waitFor();
    await accessible(maya, 'grid-links');
    await maya.keyboard.press('Escape');
    await maya.waitForFunction(() => document.querySelectorAll('path[data-link]').length === 2);
    // A drag asks first, and Cancel changes nothing.
    await drag('Card rails', '', 10);
    await dialog.getByText('Also move the 2 lines after it').waitFor();
    await maya.waitForTimeout(200); await accessible(maya, 'move-confirm');
    assert.equal((await dialog.getByRole('row', { name: /^Starts/ }).getByRole('cell').allTextContents())[1], 'Apr 11, 2027');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached' });
    await maya.reload(); await maya.getByLabel('Name of Rehearsal').waitFor();
    assert.equal(await day('Card rails', 'Start'), '2027-04-01');
    // Card rails is all of April, so its bar has to cover that column exactly. A pixel is a third of a day here.
    const [drawn, april] = [await row('Card rails').locator('[data-bar]').boundingBox(), await maya.locator('th[data-period="2027-04"]').boundingBox()];
    assert.ok(Math.abs(drawn.x - april.x) < 0.1 && Math.abs(drawn.width - april.width) < 0.1, `the bar is at ${drawn.x}, ${drawn.width} wide, and April at ${april.x}, ${april.width} wide`);
    // Pulling the end moves what follows, and one Undo puts all of it back.
    await drag('Card rails', 'end', 5);
    await dialog.getByRole('button', { name: 'Move 3 lines' }).click();
    await maya.getByText('3 lines moved').waitFor();
    assert.deepEqual([await day('Card rails', 'Start'), await day('Card rails', 'End'), await day('Rehearsal', 'Start'), await day('Go live week', 'End')], ['2027-04-01', '2027-05-05', '2027-05-06', '2027-05-26']);
    await press(maya, 'Undo');
    await maya.getByText('Dates put back').waitFor();
    assert.deepEqual([await day('Card rails', 'End'), await day('Go live week', 'End')], ['2027-04-30', '2027-05-21']);
    // A typed date that others depend on asks too. Moving only this line marks the next one.
    await maya.getByLabel('End of Card rails', { exact: true }).fill('2027-05-03'); await maya.keyboard.press('Enter');
    await dialog.getByLabel(/Also move the 2 lines/).uncheck();
    await dialog.getByRole('button', { name: 'Change dates' }).click();
    await maya.getByRole('button', { name: /starts too early, what Rehearsal starts after/ }).click();
    await press(maya, 'Move it later');
    await maya.getByRole('dialog', { name: 'Change the dates of Rehearsal?' }).getByRole('button', { name: 'Move 2 lines' }).click();
    await maya.getByText('2 lines moved').waitFor();
    assert.equal(await day('Rehearsal', 'Start'), '2027-05-04');
    // Drawing an arrow asks as well. A circle is refused.
    await row('Go live week').scrollIntoViewIfNeeded(); await row('Go live week').locator('[data-bar]').first().hover();
    const [from, to] = [await row('Go live week').locator('[data-grip=link]').boundingBox(), await row('Card rails').boundingBox()];
    await maya.mouse.move(from.x + 7, from.y + 7); await maya.mouse.down(); await maya.mouse.move(from.x + 20, from.y); await maya.mouse.move(from.x + 20, to.y + 20, { steps: 4 }); await maya.mouse.up();
    await maya.getByRole('dialog', { name: 'Start Card rails after Go live week?' }).getByRole('button', { name: 'Link lines' }).click();
    await maya.getByText(/go round in a circle/).waitFor();
    await press(maya, 'Cancel');
    // Teams from the grid, the timeline on its own, and back.
    await maya.getByRole('button', { name: 'Assign on Rehearsal' }).click(); await press(maya, 'Add Squad'); await maya.getByLabel('Allocation of Squad').waitFor();
    await accessible(maya, 'grid-teams'); await press(maya, 'Remove Squad'); await maya.getByText('No teams assigned yet.').waitFor(); await maya.keyboard.press('Escape');
    const heads = () => maya.locator('th[data-period]').evaluateAll((all) => all.map((th) => th.dataset.period));
    await press(maya, 'Timeline only'); await press(maya, 'Quarter'); await maya.waitForTimeout(200); await accessible(maya, 'timeline-quarters');
    assert.deepEqual(await heads(), ['2026/27 Q4', '2027/28 Q1', '2027/28 Q2', '2027/28 Q3']);
    await press(maya, 'Year'); await maya.waitForTimeout(200); await accessible(maya, 'timeline-years');
    assert.deepEqual(await heads(), ['2026/27', '2027/28']);
    // A bar can be pulled in any view, and still asks.
    const bar = await row('Go live week').locator('[data-bar]').first().boundingBox();
    await maya.mouse.move(bar.x + bar.width / 2, bar.y + 9); await maya.mouse.down(); await maya.mouse.move(bar.x + 60, bar.y + 9, { steps: 4 }); await maya.mouse.up();
    await maya.getByRole('dialog', { name: 'Change the dates of Go live week?' }).getByRole('button', { name: 'Cancel' }).click();
    // Dates are chosen by financial year, then a quarter or month of it.
    await maya.getByLabel('Dates').selectOption({ label: 'FY 2027/28' }); await maya.waitForURL(/from=2027-04-01&to=2028-03-31/);
    await press(maya, 'Month'); await maya.waitForFunction(() => document.querySelector('th[data-period]').dataset.period === '2027-04');
    // Closer, and back. The bar grows with its column.
    const wide = () => maya.locator('th[data-period="2027-04"]').evaluate((th) => th.offsetWidth), fits = await wide();
    await press(maya, 'Zoom in'); assert.ok(Math.abs(await wide() - fits * 1.5) < 2);
    await maya.locator('th[data-period="2027-05"]').hover(); await maya.keyboard.down('Control'); await maya.mouse.wheel(0, -100); await maya.keyboard.up('Control');
    await maya.waitForFunction((w) => document.querySelector('th[data-period="2027-04"]').offsetWidth > w, fits * 1.6);
    await press(maya, 'Zoom out'); await press(maya, 'Zoom out'); await maya.getByRole('button', { name: 'Zoom out' }).and(maya.locator(':disabled')).waitFor(); assert.equal(await wide(), fits);
    // Pointing at a bar tells what it is about.
    await row('Card rails').locator('[data-bar]').hover(); await maya.locator('[data-about]').getByText('Card rails').waitFor(); await maya.mouse.move(5, 5); await maya.locator('[data-about]').waitFor({ state: 'detached' });
    // Sorting is for looking. The plan's own order is changed from the menu or by dragging, and can be undone.
    const names = () => maya.locator('tr[data-line] th input[aria-label^="Name of"]').evaluateAll((all) => all.map((i) => i.value)), until = (want) => maya.waitForFunction((w) => [...document.querySelectorAll('tr[data-line] th input[aria-label^="Name of"]')].map((i) => i.value).join('|') === w, want.join('|'));
    const own = await names(); assert.ok(own.length > 1);
    await press(maya, 'Line'); await press(maya, 'Line'); await maya.locator('th[aria-sort=descending]').waitFor(); await accessible(maya, 'plan-sorted'); await press(maya, 'Back to the plan’s order'); await until(own);
    const streams = await maya.locator('tr[data-line]').evaluateAll((all) => all.map((tr) => { let at = tr; while (!at.dataset.row.startsWith('g-')) at = at.previousElementSibling; return at.dataset.row; })), k = streams.findIndex((g, i) => g === streams[i + 1]);
    const swapped = own.with(k, own[k + 1]).with(k + 1, own[k]);
    await menu(maya, `Actions for ${own[k]}`, 'Move down'); await until(swapped);
    await maya.getByRole('button', { name: 'Undo' }).last().click(); await until(own);
    const two = own.slice(k, k + 2); await row(two[1]).hover();
    const dots = await row(two[1]).locator('[data-move]').boundingBox(), up = await row(two[0]).boundingBox();
    await maya.mouse.move(dots.x + 8, dots.y + 20); await maya.mouse.down(); await maya.mouse.move(dots.x + 8, dots.y + 8); await maya.mouse.move(dots.x + 12, up.y + 4, { steps: 4 }); await maya.mouse.up(); await until(swapped);
    await maya.reload(); await row(own[k]).waitFor(); await until(swapped);
    await maya.getByLabel('Quarter or month').selectOption({ label: 'Q1, Apr to Jun' }); await maya.waitForURL(/to=2027-06-30/);
    await maya.waitForFunction(() => document.querySelectorAll('th[data-period]').length === 3); await accessible(maya, 'plan-dates');
    await maya.getByLabel('Quarter or month').selectOption({ label: 'May 2027' }); await maya.waitForURL(/from=2027-05-01&to=2027-05-31/);
    await press(maya, 'Clear filters'); await maya.getByLabel('Quarter or month').waitFor({ state: 'detached' });
    await press(maya, 'All columns');
    for (const name of ['Rehearsal', 'Go live week']) { await menu(maya, `Actions for ${name}`, 'Delete'); await maya.getByRole('dialog').getByRole('button', { name: 'Delete line' }).click(); await maya.getByLabel(`Name of ${name}`).waitFor({ state: 'detached' }); }
    await maya.getByLabel('End of Card rails', { exact: true }).fill('2027-04-30'); await maya.keyboard.press('Enter');
    await maya.waitForFunction(() => document.querySelector('[aria-label="End of Card rails"]').getAttribute('aria-busy') === 'false');
    await maya.getByRole('dialog').waitFor({ state: 'detached' });
    assert.deepEqual(maya.problems, []);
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
    assert.equal(new URL(rana.url()).pathname, '/capacity/workload', 'the old address still works');
    await rana.getByRole('link', { name: 'Payments 2027' }).first().waitFor();
    await accessible(rana, 'workload');
    assert.deepEqual(rana.problems, []);
  });
  await step('put people in teams, plan a PI and set demand against capacity', async () => {
    const cara = await signIn('cara', {}, 'Leave');
    const dialog = cara.getByRole('dialog'), send = (name) => dialog.getByRole('button', { name, exact: true }).click();
    await cara.getByRole('link', { name: 'Capacity' }).click();
    await cara.getByRole('heading', { name: 'Team capacity' }).waitFor();
    await cara.getByRole('link', { name: 'Settings' }).click();
    await press(cara, 'Add holidays');
    await fill(cara, { Holidays: '5 Apr 2027, Spring holiday\n5/4/2027, Unclear' });
    await send('Add holidays');
    await cara.getByText('Write it as 2027-12-02').waitFor();
    await accessible(cara, 'holidays');
    await send('Done');
    await accessible(cara, 'capacity-settings');
    await press(cara, 'Add country');
    await fill(cara, { Name: 'Egypt', 'Copy holidays from': 'Standard calendar' });
    await dialog.getByLabel('Friday').check(); await dialog.getByLabel('Sunday').uncheck();
    await accessible(cara, 'add-country');
    await send('Add country');
    await cara.getByText('Weekend: Friday and Saturday').waitFor();
    await cara.getByText('Spring holiday').waitFor();
    await accessible(cara, 'countries');
    await cara.getByRole('link', { name: 'Choose people on Teams' }).click();
    await cara.getByLabel(/^Choose (?!everyone)/).first().check();
    await press(cara, 'Set country');
    await fill(cara, { Country: 'Egypt' });
    await send('Set country');
    await cara.getByRole('cell', { name: /, Egypt/ }).waitFor();
    await press(cara, 'Add team');
    await fill(cara, { Name: 'Cards' });
    await send('Add team');
    await cara.getByLabel('Choose everyone shown').check();
    await press(cara, 'Change teams');
    await dialog.getByLabel('Team').selectOption({ label: 'Cards' });
    await fill(cara, { From: '2027-01-01' });
    await accessible(cara, 'change-teams');
    await send('Change teams');
    await cara.getByRole('cell', { name: 'Cards', exact: true }).first().waitFor();
    await accessible(cara, 'organisation');
    await cara.getByRole('link', { name: 'PIs and sprints' }).click();
    await press(cara, 'Add PI');
    await fill(cara, { Name: 'PI 2', 'Start date': '2027-04-01', 'End date': '2027-04-30', 'Active capacity (%)': '80' });
    await send('Add PI');
    await cara.getByRole('cell', { name: 'Firebreak' }).waitFor();
    await press(cara, 'Activate');
    await cara.getByRole('button', { name: 'Close PI' }).waitFor();
    await accessible(cara, 'pis');
    await cara.getByRole('link', { name: 'See capacity' }).click();
    await press(cara, 'Cards');
    // Ten weekdays, one of them a holiday, at 80%.
    await cara.getByRole('button', { name: 'Sam Lee, Sprint 1: 7.2 days' }).first().click();
    await cara.getByRole('heading', { name: 'Change Sam Lee for Sprint 1' }).waitFor();
    await fill(cara, { 'Extra days': '1', Reason: 'Covering support' });
    await cara.waitForTimeout(300); // The panel fades in.
    await accessible(cara, 'explain');
    await send('Save change');
    await cara.getByText('Days added or taken away').waitFor();
    await send('Close');
    await cara.getByRole('button', { name: 'Sam Lee, Sprint 1: 8.2 days, changed for this sprint' }).waitFor();
    await accessible(cara, 'capacity');
    // A filter that hides people from the page hides them from the working too.
    await cara.getByRole('combobox', { name: /^Show/ }).selectOption({ label: 'Changed for a sprint' });
    await cara.getByRole('button', { name: 'Cards, Sprint 1: 8.2 days' }).click();
    await dialog.getByRole('columnheader', { name: 'Person' }).waitFor();
    assert.deepEqual(await dialog.locator('tbody tr td:first-child').allTextContents(), ['Sam Lee']);
    assert.equal(await dialog.locator('tfoot td').last().textContent(), '8.2');
    await send('Close');

    // The plan manager links the delivery team, and the shortage appears.
    await maya.goto(projectUrl.replace(/\/project.*/, '/teams'));
    await press(maya, 'Actions for Squad');
    await maya.getByRole('menuitem', { name: 'Edit team' }).click();
    await fill(maya, { 'Organisation team': 'Cards' });
    await press(maya, 'Save team');
    await maya.getByRole('cell', { name: 'Cards' }).waitFor();
    await maya.goto(`${URL_}/capacity/demand`);
    await maya.getByLabel('Try adding a plan').selectOption({ label: 'Payments 2027' });
    await maya.getByRole('button', { name: /^Cards/ }).click();
    await maya.getByRole('link', { name: 'Payments 2027' }).waitFor();
    await accessible(maya, 'demand');
    // Counting only one delivery team keeps its demand.
    await press(maya, 'More filters');
    await maya.getByRole('button', { name: /^Delivery team/ }).click();
    await maya.getByRole('menuitemcheckbox', { name: 'Squad in Payments 2027' }).click();
    await maya.keyboard.press('Escape');
    await maya.getByText('Other work the same teams do is left out').waitFor();
    await maya.getByRole('button', { name: /^Cards/ }).waitFor();
    await accessible(maya, 'demand-team');
    // A capacity manager sees it too, and can open the work behind it, but no costs.
    await cara.goto(`${URL_}/capacity/pis`); await cara.getByRole('link', { name: 'Demand', exact: true }).click();
    await cara.getByLabel('Try adding a plan').selectOption({ label: 'Payments 2027' });
    await cara.getByRole('button', { name: /^Cards/ }).click();
    await cara.getByRole('link', { name: 'Payments 2027' }).click();
    await cara.getByRole('heading', { name: 'Project plan' }).waitFor();
    assert.deepEqual(await cara.getByRole('navigation', { name: 'Plan' }).getByRole('link').allTextContents(), ['Project plan', 'Resourcing']);
    assert.equal(await cara.getByRole('button', { name: 'Add line' }).count(), 0);
    assert.deepEqual(cara.problems, []);
  });
  await step('see who is free by capability, and set capabilities in bulk', async () => {
    const rana = await signIn('rana'), dialog = rana.getByRole('dialog');
    await rana.goto(`${URL_}/capacity/availability?from=2027-04-01&to=2027-05-31`);
    await rana.getByRole('heading', { name: 'Availability' }).waitFor();
    await rana.getByText('No plan is Committed yet').waitFor();
    await rana.getByLabel('Try adding a plan').selectOption({ label: 'Payments 2027' });
    await rana.getByText('still needs').waitFor();
    await accessible(rana, 'availability');
    for (const by of ['Week', 'Day']) { await rana.getByLabel('View by').selectOption({ label: by }); await rana.getByRole('columnheader', { name: by === 'Week' ? /Weeks of/ : /Fri/ }).first().waitFor(); await accessible(rana, `availability-${by}`); }
    assert.equal(await rana.getByRole('columnheader', { name: /Sat|Sprint/ }).count(), 0);
    // Everyone starts without a capability, and the page leads to where it is set.
    await rana.getByRole('link', { name: 'Choose for people' }).click();
    await rana.getByRole('heading', { name: 'People' }).waitFor();
    await rana.getByLabel('Choose Sam Lee').first().check();
    await press(rana, 'Set capability');
    await dialog.getByLabel('Capability').selectOption({ label: 'Quality Assurance' });
    await accessible(rana, 'set-capability');
    await dialog.getByRole('button', { name: 'Set capability' }).click();
    await rana.getByText('Capability set for 1 person').waitFor();
    await rana.goto(`${URL_}/capacity/availability?from=2027-04-01&to=2027-05-31`);
    await rana.getByLabel('Try adding a plan').selectOption({ label: 'Payments 2027' });
    await rana.getByRole('button', { name: /^Quality Assurance, Free/ }).click();
    await dialog.getByText('Sam Lee').first().waitFor();
    await rana.waitForTimeout(300); // The panel fades in.
    await accessible(rana, 'availability-people');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await rana.getByRole('button', { name: /^Quality Assurance/, expanded: false }).click();
    await rana.getByRole('button', { name: /^Quality Assurance, Cards, Free/ }).waitFor();
    await rana.getByRole('button', { name: /^Coming free/ }).click();
    await accessible(rana, 'coming-free');
    await rana.getByRole('button', { name: /^Open places/ }).click();
    await rana.getByRole('region', { name: 'Open places' }).waitFor();
    await accessible(rana, 'open-places');

    // A plan manager says what kind of work each role is.
    await maya.goto(projectUrl.replace(/\/project.*/, '/teams'));
    await press(maya, 'Set capabilities');
    await maya.getByRole('dialog').getByRole('combobox').first().selectOption({ label: 'Development' });
    await accessible(maya, 'role-capabilities');
    await press(maya, 'Save capabilities');
    await maya.getByRole('cell', { name: 'Development', exact: true }).first().waitFor();

    // The list itself is the capacity manager's.
    const cara = await signIn('cara', {}, 'Leave');
    await cara.goto(`${URL_}/capacity/settings`);
    await press(cara, 'Add capability');
    await fill(cara, { Name: 'Design' });
    await cara.getByRole('dialog').getByRole('button', { name: 'Add capability' }).click();
    await cara.getByRole('cell', { name: 'Design', exact: true }).waitFor();
    await menu(cara, 'Actions for Design', 'Retire');
    await cara.getByText('retired, kept where it is used').waitFor();
    await accessible(cara, 'capabilities');
    await menu(cara, 'Actions for Design', 'Delete');
    await cara.getByRole('alertdialog').or(cara.getByRole('dialog')).getByRole('button', { name: 'Delete' }).click();
    await cara.getByRole('cell', { name: /^Design/ }).waitFor({ state: 'detached' });
    await cara.getByRole('link', { name: 'Availability' }).click();
    await cara.getByRole('button', { name: /^Everyone shown, Free/ }).waitFor();
    assert.deepEqual([...rana.problems, ...cara.problems], []);
  });
  await step('refuse a stale save, delete a mistake and erase someone', async () => {
    const save = (page, method, path, body) => page.evaluate(async ([m, p, b]) => (await fetch(`/api${p}`, { method: m, ...(b && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }) })).json(), [method, path, body]);
    await admin.goto(`${URL_}/users`);
    await menu(admin, 'Actions for sam', 'Change access');
    const sam = (await save(admin, 'GET', '/users')).users.find((u) => u.username === 'sam');
    await save(admin, 'PATCH', `/users/${sam.id}`, { changes: { groupIds: { from: sam.groupIds, to: [] } } });
    await admin.getByRole('dialog').getByLabel('Plan viewers').check();
    await press(admin, 'Save access');
    await admin.getByRole('dialog').getByText(/changed/).first().waitFor();
    await accessible(admin, 'stale-access');
    await press(admin, 'Cancel');
    await save(admin, 'PATCH', `/users/${sam.id}`, { changes: { groupIds: { from: [], to: sam.groupIds } } });

    await admin.goto(`${URL_}/people`);
    const dialog = admin.getByRole('dialog'), add = async (name) => { await press(admin, 'Add person'); await fill(admin, { Name: name, Employer: 'Umbrella' }); await dialog.getByRole('button', { name: 'Add person' }).click(); await press(admin, `Edit ${name}`); };
    await add('Typed Twice');
    await press(admin, 'Delete person'); await dialog.waitFor();
    await accessible(admin, 'delete-person');
    await press(admin, 'Delete person');
    await admin.getByText('Typed Twice deleted').waitFor();
    await add('Greta Vance');
    await press(admin, 'Erase personal details');
    await press(admin, 'Erase for good');
    await admin.getByText(/Greta Vance is still active/).waitFor();
    await press(admin, 'Cancel');
    await fill(admin, { 'End date': '2027-06-30' });
    await dialog.getByLabel(/^Active/).uncheck();
    await press(admin, 'Save person');
    await press(admin, 'Edit Greta Vance');
    await press(admin, 'Erase personal details'); await dialog.waitFor();
    await accessible(admin, 'erase-person');
    await press(admin, 'Erase for good');
    await admin.getByRole('cell', { name: 'Former person 1' }).waitFor();
    await admin.goto(`${URL_}/history`);
    await admin.getByText('had personal details erased').first().waitFor();
    assert(!(await admin.locator('main').innerText()).includes('Greta'), 'History still names someone who was erased');
  });
  await step('book leave, and keep its type and note private', async () => {
    await admin.goto(`${URL_}/users`);
    await menu(admin, 'Actions for sam', 'Change access');
    await admin.getByLabel('Person in the directory').selectOption({ index: 1 });
    await press(admin, 'Save access');
    const sam = await signIn('sam', {}, 'Leave'), cara = await signIn('cara', {}, 'Leave');
    // Drawn across the days of the timeline, both ways.
    await sam.goto(`${URL_}/leave?on=2099-06-01`);
    const days = sam.getByRole('row', { name: /^Sam Lee/ }).locator('td').first(), strip = await days.boundingBox(), day = strip.width / 30;
    await sam.mouse.move(strip.x + day * 9.5, strip.y + 20); await sam.mouse.down(); await sam.mouse.move(strip.x + day * 7.5, strip.y + 20, { steps: 3 }); await sam.mouse.up();
    assert.deepEqual([await sam.getByLabel('First day').inputValue(), await sam.getByLabel('Last day').inputValue()], ['2099-06-08', '2099-06-10']);
    await press(sam, 'Cancel');
    await press(sam, 'Book leave');
    await fill(sam, { 'First day': '2099-06-01', 'Last day': '2099-06-02', Note: 'Hospital visit', Type: 'Sick leave' });
    await sam.getByLabel('Ends at midday').check();
    await sam.getByText('1.5 working days').waitFor();
    await accessible(sam, 'book-leave');
    await sam.getByRole('dialog').getByRole('button', { name: 'Book leave' }).click();
    await sam.getByText('Leave booked').waitFor();
    await sam.goto(`${URL_}/leave?on=2099-06-01`);
    await sam.getByRole('button', { name: /Sam Lee, Sick leave/ }).waitFor();
    await accessible(sam, 'leave');
    const seen = async (page) => { await page.goto(`${URL_}/leave?on=2099-06-01`); await page.getByRole('button', { name: /^Sam Lee, / }).waitFor(); return page.payloads.join(); };
    assert(!(await seen(maya)).includes('Hospital'), 'Plan manager received a leave note');
    assert((await seen(cara)).includes('Hospital'));
    await press(cara, 'Calendar');
    await cara.getByRole('button', { name: /1 away/ }).first().click();
    await cara.getByRole('dialog').getByText('Sick leave').waitFor();
    await accessible(cara, 'leave-day');
    await press(cara, 'Close');
    await press(cara, 'List');
    await accessible(cara, 'leave-list');
    await press(sam, 'Sam Lee, Sick leave, ' + await sam.evaluate(() => { const d = (x) => new Date(x + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); return `${d('2099-06-01')} to ${d('2099-06-02')}`; }) + ', until midday, 1.5 working days');
    await press(sam, 'Cancel this leave');
    await press(sam, 'Cancel leave');
    await sam.getByText('Leave cancelled').waitFor();
    await maya.goto(projectUrl);
    assert.deepEqual([...sam.problems, ...cara.problems], []);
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
    await maya.goto(projectUrl.replace(/\/project.*/, '/overview'));
    await press(maya, 'Commit plan'); await maya.getByRole('dialog').waitFor();
    await accessible(maya, 'commit');
    await maya.getByRole('dialog').getByRole('button', { name: 'Commit plan' }).click();
    await maya.getByText('Plan committed and a version saved').waitFor();
    await maya.getByRole('button', { name: 'Commit plan' }).waitFor({ state: 'detached' });
    await maya.goto(projectUrl.replace(/\/project.*/, '/history'));
    await maya.getByRole('cell', { name: /^Committed / }).first().waitFor();
    await maya.getByRole('link', { name: 'Falcon' }).click();
    await maya.getByRole('cell', { name: 'Yes' }).waitFor();
    await menu('Payments 2027', 'Duplicate');
    await press(maya, 'Duplicate plan');
    await maya.getByRole('link', { name: 'Payments 2027 copy', exact: true }).waitFor();
    // The copy holds the same people, so committing it as well would double-book them.
    // From one plan to the same page of another, and back to the list.
    await maya.goto(projectUrl.replace(/\/project.*/, '/resourcing?by=quarter'));
    await maya.getByRole('button', { name: /^Payments 2027 ?, switch plan/ }).waitFor();
    // The mark under the open page ends up exactly on it, also when the name of the plan arrives late and pushes the pages along.
    await maya.waitForFunction(() => [...document.querySelectorAll('nav')].every((nav) => { const [open, mark] = ['.active', '.mark'].map((q) => nav.querySelector(q)?.getBoundingClientRect()); return !!open && Math.abs(open.left - mark.left) < 1 && Math.abs(open.width - mark.width) < 1; }));
    await maya.getByRole('button', { name: /^Payments 2027 ?, switch plan/ }).click(); await accessible(maya, 'switch-plan');
    await maya.getByRole('menuitem', { name: 'Payments 2027 copy' }).click();
    const other = maya.getByRole('button', { name: /^Payments 2027 copy ?, switch plan/ }); await other.waitFor();
    assert.match(maya.url(), /\/plans\/[^/]+\/resourcing$/); assert.notEqual(maya.url().split('/')[4], projectUrl.split('/')[4]);
    await other.click(); await maya.getByRole('menuitem', { name: 'All plans' }).click();
    await menu('Payments 2027 copy', 'Commit');
    await press(maya, 'Commit plan');
    await maya.getByText(/Sam Lee to 200%/).waitFor();
    await accessible(maya, 'commit-warning');
    await press(maya, 'Cancel'); await maya.getByRole('dialog').waitFor({ state: 'detached' });
    await accessible(maya, 'plans');
    await tick(maya, 'Status', 'Active', 'On Hold');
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
  await step('group costs, set a budget, and record actuals by typing and pasting', async () => {
    const budgetUrl = projectUrl.replace(/\/project.*/, '/budget');
    await maya.getByRole('link', { name: 'Budget', exact: true }).click();
    await maya.getByText('No budget is set').waitFor();
    await press(maya, 'Set budget');
    await fill(maya, { Budget: '30,000' });
    await accessible(maya, 'set-budget');
    await press(maya, 'Save budget');
    await maya.getByText('3,750 under').waitFor();
    for (const [name, inside] of [['Payments'], ['Cards', 'Payments'], ['Fraud', 'Payments']]) {
      await press(maya, 'Add cost group');
      const dialog = maya.getByRole('dialog');
      await fill(maya, { Name: name });
      if (inside) await dialog.getByLabel('Inside').selectOption({ label: inside });
      await dialog.getByRole('button', { name: 'Add cost group' }).click();
      await maya.getByRole('link', { name, exact: true }).waitFor();
    }
    await press(maya, 'Actions for Fraud');
    await maya.getByRole('menuitem', { name: 'Rename or move' }).click();
    await maya.waitForFunction(() => document.activeElement?.getAttribute('name') === 'name');
    await press(maya, 'Cancel');
    // Put the line in a group, and give it a licence that counts towards another one.
    await maya.goto(projectUrl);
    await menu(maya, 'Actions for Card network', 'Open details');
    await maya.getByLabel('Cost group', { exact: true }).last().selectOption({ label: '\u00a0\u00a0\u00a0Cards' });
    await press(maya, 'Add other cost');
    await fill(maya, { 'What it is': 'Fraud licences', Amount: '1,000' });
    await maya.getByLabel('Cost group', { exact: true }).last().selectOption({ label: '\u00a0\u00a0\u00a0Fraud' });
    await accessible(maya, 'other-cost');
    await press(maya, 'Add cost');
    await maya.getByText('Other costs = AED 1,000.00').waitFor();
    await maya.getByText('Total AED 27,250.00').waitFor();
    await maya.keyboard.press('Escape');
    // Type an actual; Enter moves down to the next group.
    await maya.goto(`${budgetUrl}?from=2027-04&to=2027-05`);
    const cell = (group, month = 'Apr') => maya.getByLabel(`Actual for ${group}, ${month} 2027`, { exact: true });
    await cell('Cards').fill('26,000.50'); await cell('Cards').press('Enter');
    await maya.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Actual for Fraud, Apr 2027');
    await maya.waitForFunction(() => document.querySelector('[aria-label="Actual for Cards, Apr 2027"]').value === '26,001');
    assert.equal(await cell('Payments').count(), 0, 'A sum from below cannot be typed over');
    await cell('Fraud').fill('lots'); await cell('Fraud').press('Tab');
    await maya.getByText('“lots” is not an amount').waitFor();
    await cell('Fraud').fill(''); await cell('Fraud').press('Escape');
    // Paste a block across both groups and months, then undo it.
    const paste = (where, text) => where.evaluate((e, t) => { e.focus(); const d = new DataTransfer(); d.setData('text/plain', t); e.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, text);
    await paste(cell('Cards'), '27,000\t500\n(1,000)\t\n');
    await maya.getByText('3 actuals saved').waitFor();
    await maya.waitForFunction(() => document.querySelector('[aria-label="Actual for Fraud, Apr 2027"]').value === '-1,000' && document.querySelector('[aria-label="Actual for Fraud, May 2027"]').value === '');
    await press(maya, 'Undo');
    await maya.getByText('3 actuals put back').waitFor();
    await maya.waitForFunction(() => document.querySelector('[aria-label="Actual for Cards, Apr 2027"]').value === '26,001' && document.querySelector('[aria-label="Actual for Fraud, Apr 2027"]').value === '');
    await paste(cell('Fraud', 'May'), '1\t2');
    await maya.getByText('The block has 2 columns').waitFor();
    // Someone else records a value while a cell is only being looked at, and while it is being typed in.
    const other = await signIn('admin');
    await other.goto(`${budgetUrl}?from=2027-04&to=2027-05`);
    const theirs = other.getByLabel('Actual for Cards, May 2027', { exact: true });
    await theirs.focus();
    await cell('Cards', 'May').fill('750'); await cell('Cards', 'May').press('Enter');
    await maya.waitForFunction(() => document.querySelector('[aria-label="Actual for Cards, May 2027"]').value === '750');
    await theirs.press('Tab');
    await theirs.fill('900'); await theirs.press('Tab');
    await other.getByText(/changed/i).last().waitFor();
    await other.waitForFunction(() => document.querySelector('[aria-label="Actual for Cards, May 2027"]').value === '750');
    assert.deepEqual(other.problems, []);
    await accessible(maya, 'budget');
    await maya.goto(`${budgetUrl}?by=quarter`);
    await maya.getByText('View by month to record actuals').waitFor();
    await maya.getByRole('link', { name: 'Fraud', exact: true }).click();
    await maya.getByText(/costing.*AED 1,000 in Fraud/).waitFor();
    assert.deepEqual(maya.problems, []);
  });
  await step('see where the plan stands, and go from there to what needs attention', async () => {
    await maya.getByRole('link', { name: 'Overview' }).click();
    await maya.getByRole('heading', { name: 'Payments 2027', exact: true }).waitFor();
    await maya.getByText('Next milestones').waitFor();
    assert.equal(await maya.getByText('Finish setting up').count(), 0, 'Setup is complete, so the checklist is gone');
    await maya.getByRole('cell', { name: /Forecast 27.3k/ }).waitFor();
    await maya.getByText(/Go live, Apr 20, 2027, At Risk/).waitFor();
    await accessible(maya, 'overview');
    await maya.getByLabel('View by').selectOption('quarter');
    await maya.getByRole('columnheader', { name: /Q4/ }).waitFor();
    await maya.getByRole('link', { name: '1 milestone is at risk' }).click();
    await maya.getByRole('cell', { name: 'Go live', exact: true }).waitFor();
    assert(maya.url().includes('status=At'));
    // Plans can be found by budget.
    await maya.getByRole('link', { name: 'Plans', exact: true }).click();
    await maya.getByRole('cell', { name: '30,000' }).waitFor();
    await press(maya, 'More filters');
    await maya.getByLabel('Budget from').fill('30,001');
    await maya.getByText('No plans match these filters').waitFor();
    await maya.getByLabel('Budget from').fill('30,000');
    await maya.getByRole('cell', { name: '30,000' }).waitFor();
    await accessible(maya, 'plans-budget');
    assert.deepEqual(maya.problems, []);
  });
  await step('find anything from any page, and add without leaving it', async () => {
    const finder = maya.getByRole('combobox', { name: 'Search or add' }), option = (name) => maya.getByRole('option', { name });
    await maya.goto(`${URL_}/people`);
    await maya.getByRole('heading', { name: 'People', exact: true }).waitFor();
    await maya.keyboard.press('Control+k');
    await option('Payments 2027 Overview').waitFor();
    await accessible(maya, 'finder');
    // Words in any order, across the line and its plan.
    await finder.fill('payments card');
    await option(/Card network/).waitFor();
    await accessible(maya, 'finder-results');
    await finder.fill('network card');
    await maya.getByRole('option', { name: /Card network.*Payments 2027/, selected: true }).waitFor();
    await finder.press('Enter');
    await maya.getByRole('dialog').getByRole('heading', { name: 'Card network' }).waitFor();
    assert.match(maya.url(), /open=/);
    await maya.reload();
    await maya.getByRole('dialog').getByRole('heading', { name: 'Card network' }).waitFor();
    await maya.keyboard.press('Escape');
    await maya.getByRole('dialog').waitFor({ state: 'detached' });
    assert.doesNotMatch(maya.url(), /open=/);
    // Outside a plan it asks which one, then adds without moving away.
    await maya.goto(`${URL_}/people`);
    await maya.getByRole('button', { name: /Search or add/ }).click();
    await finder.fill('add mile');
    await finder.press('Enter');
    await maya.getByRole('dialog').getByRole('button', { name: 'Add milestone' }).or(maya.getByRole('combobox', { name: /Which plan/ })).first().waitFor();
    if (await maya.getByRole('combobox', { name: /Which plan/ }).count()) { await maya.getByRole('combobox').fill('payments 2027'); await maya.getByRole('option', { name: /^Payments 2027/ }).first().click(); }
    await maya.getByLabel('Name', { exact: true }).waitFor();
    assert.equal(await maya.evaluate(() => document.activeElement?.getAttribute('name')), 'name', 'The form is ready to type in');
    await maya.keyboard.press('Control+k');
    assert.equal(await maya.getByRole('dialog').count(), 1, 'Search does not open over a form');
    await fill(maya, { Name: 'Board sign-off', 'Target date': '2027-06-01' });
    await maya.getByRole('dialog').getByRole('button', { name: 'Add milestone' }).click();
    await maya.getByText('Milestone added to Payments 2027').waitFor();
    assert(maya.url().endsWith('/people'));
    await press(maya, 'Open');
    await maya.getByRole('cell', { name: 'Board sign-off', exact: true }).waitFor();
    assert.deepEqual(maya.problems, []);
  });
  await step('split the cost, open any amount, and take the filters to the next tab', async () => {
    await maya.goto(projectUrl);
    await maya.getByRole('link', { name: 'Cost', exact: true }).click();
    await maya.getByLabel('Split by').selectOption({ label: 'Role' });
    await press(maya, /^Developer, Apr 2027: 21,000/);
    await maya.getByRole('dialog').getByRole('cell', { name: '1,000.00' }).waitFor();
    await maya.waitForTimeout(300);
    await accessible(maya, 'cost-breakdown');
    await maya.keyboard.press('Escape');
    await press(maya, 'More filters');
    await tick(maya, 'Role', 'Developer', 'Tester');
    await maya.getByRole('cell', { name: 'Other costs' }).waitFor({ state: 'detached' });
    assert.match(maya.url(), /role=.+role=/);
    await maya.getByLabel('Dates').selectOption({ label: 'FY 2027/28' }); await maya.getByLabel('Quarter or month').selectOption({ label: 'Q1, Apr to Jun' });
    await maya.waitForURL(/to=2027-06-30/);
    await accessible(maya, 'cost');
    await maya.getByRole('link', { name: 'Budget', exact: true }).click();
    await maya.waitForURL(/from=2027-04/);
    assert.equal(await maya.getByLabel('Quarter or month').inputValue(), '2027/28 Q1');
    await press(maya, /^Forecast for Cards, Apr 2027: 26,250/);
    await maya.getByText(/Actuals AED 26,000.50/).waitFor();
    await maya.waitForTimeout(300);
    await accessible(maya, 'budget-breakdown');
    await maya.keyboard.press('Escape');
    // Dates that are no whole period, as in an older link, are still shown and can be cleared.
    await maya.goto(`${maya.url().split('?')[0].replace(/budget$/, 'cost')}?from=2027-04-05&to=2027-06-20`);
    await maya.waitForFunction(() => /Apr 5, 2027 to Jun 20, 2027/.test([...document.querySelectorAll('select')].map((s) => s.selectedOptions[0]?.text).join()));
    await press(maya, 'Clear filters');
    await maya.getByRole('link', { name: 'Budget', exact: true }).click();
    await maya.getByRole('heading', { name: 'Budget', exact: true }).first().waitFor();
    assert.deepEqual(maya.problems, []);
  });
  await step('a holiday lowers the cost of a plan, and others see it without reloading', async () => {
    const other = await signIn('admin');
    await other.clock.install();
    await other.goto(projectUrl);
    await other.getByText(/costing AED 27,250/).waitFor();
    // 5 April is a holiday in the standard calendar, which new plans follow. This plan stops following it.
    await maya.getByRole('link', { name: 'Settings', exact: true }).click();
    await maya.getByText('Spring holiday').waitFor();
    await maya.getByLabel('Holidays and weekend').selectOption('own');
    await fill(maya, { 'Hours in a working day': '7.5' });
    await accessible(maya, 'plan-settings');
    await press(maya, 'Save settings');
    await maya.getByRole('button', { name: /^Delete Spring holiday/ }).click();
    await maya.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
    await maya.getByText('No holidays fall within the plan').waitFor();
    // It asks every 30 seconds. Moving this page's clock on saves the wait.
    await other.clock.fastForward(31_000); await other.clock.resume();
    await other.getByText(/costing AED 28,500/).waitFor();
    await maya.getByLabel('Holidays and weekend').selectOption({ index: 0 });
    await press(maya, 'Save settings');
    await maya.getByText('Spring holiday').waitFor();
    await maya.goto(projectUrl);
    await maya.getByText(/costing AED 27,250/).waitFor();
    assert.deepEqual([...maya.problems, ...other.problems], []);
  });
  await step('a viewer sees the same plan and never receives a cost', async () => {
    const viewer = await signIn('viewer', { colorScheme: 'dark' });
    await viewer.goto(projectUrl);
    await viewer.getByLabel('Name of Card network').waitFor();
    await accessible(viewer, 'viewer');
    await menu(viewer, /^Actions for Card network/, 'Open details');
    await viewer.getByRole('cell', { name: 'Squad' }).waitFor();
    await viewer.keyboard.press('Escape');
    await viewer.getByRole('link', { name: 'Teams and rates' }).click();
    await viewer.getByRole('cell', { name: 'Developer', exact: true }).waitFor();
    await viewer.keyboard.press('Control+k');
    await viewer.getByRole('combobox', { name: 'Search', exact: true }).fill('add');
    await viewer.getByText('Nothing matches “add”').waitFor();
    await viewer.keyboard.press('Escape');
    await viewer.getByRole('link', { name: 'Overview' }).click();
    await viewer.getByText('Needs attention').waitFor();
    await accessible(viewer, 'viewer-overview');
    await viewer.getByRole('link', { name: 'History' }).click();
    await viewer.getByText('Approved').first().waitFor();
    const seen = (await viewer.locator('body').innerText()) + viewer.payloads.filter((p) => !p.includes('"state"')).join();
    for (const leak of ['27,500', '27500', '22000', '26,250', '26250', '21000', '1000', '"costs"', '"rates"', '26000', '30000', 'Fraud licences']) assert(!seen.includes(leak), `Viewer received ${leak}`);
    assert.equal(await viewer.getByRole('button', { name: /^Add/ }).count(), 0);
    assert.deepEqual(viewer.problems, []);
  });
  await step('no page scrolls sideways on a phone', async () => {
    const phone = await signIn('admin', { viewport: { width: 390, height: 844 } });
    const plan = projectUrl.replace(/\/project.*/, '');
    const pages = Object.entries({ plans: `${URL_}/plans`, people: `${URL_}/people`, users: `${URL_}/users`, history: `${URL_}/history`, settings: `${URL_}/settings`, groups: `${URL_}/users?view=groups`, roles: `${URL_}/users?view=roles`, access: `${URL_}/access`, 'plan-settings': `${plan}/settings`, cost: `${plan}/cost`, overview: `${plan}/overview`, project: `${plan}/project`, budget: `${plan}/budget`, milestones: `${plan}/milestones`, resourcing: `${plan}/resourcing`, workload: `${URL_}/workload`, leave: `${URL_}/leave`, 'leave-calendar': `${URL_}/leave?view=calendar&on=2027-04-01`, capacity: `${URL_}/capacity/days`, availability: `${URL_}/capacity/availability`, 'coming-free': `${URL_}/capacity/availability?view=coming`, demand: `${URL_}/capacity/demand`, pis: `${URL_}/capacity/pis`, organisation: `${URL_}/capacity/teams`, 'capacity-settings': `${URL_}/capacity/settings`, backup: `${URL_}/backup`, teams: `${plan}/teams`, 'plan-history': `${plan}/history` });
    const visit = async (phone) => { for (let next; (next = pages.shift());) { const [name, url] = next;
      await phone.goto(url);
      await phone.getByRole('heading', { level: 1 }).waitFor();
      assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${name} scrolls sideways`);
      await accessible(phone, `phone-${name}`);
    } };
    // Three pages at a time, sharing one sign-in.
    const others = await Promise.all([1, 2].map(async () => { const p = await phone.context().newPage(); p.setDefaultTimeout(8000); return p; }));
    await Promise.all([phone, ...others].map(visit));
    await press(phone, 'Search or add');
    await phone.getByRole('option', { name: 'Add line' }).waitFor();
    await accessible(phone, 'phone-finder');
    await phone.keyboard.press('Escape');
    await phone.goto(`${plan}/project`);
    await press(phone, 'Filters');
    await tick(phone, 'Status', 'Planned');
    await press(phone, 'Clear filters');
    assert.deepEqual(phone.problems, []);
  });
  await step('run the workspace: roles, groups, a forgotten password, settings and history', async () => {
    const boss = await signIn('admin'), dialog = boss.getByRole('dialog'), send = (name) => dialog.getByRole('button', { name, exact: true }).click();
    await boss.goto(`${URL_}/users`);
    await press(boss, 'Roles');
    await menu(boss, 'Actions for Plan viewer', 'Copy');
    await fill(boss, { Name: 'Auditor' });
    await dialog.getByText('Set single pages').first().click();
    await dialog.getByLabel('History and versions').selectOption('write');
    await boss.waitForTimeout(300);
    await accessible(boss, 'role');
    await send('Add role');
    await boss.getByRole('cell', { name: 'Auditor', exact: true }).waitFor();
    await accessible(boss, 'roles');
    await press(boss, 'Groups');
    await press(boss, 'Add group');
    await fill(boss, { Name: 'Auditors' });
    await dialog.getByLabel('Auditor').check();
    await send('Add group');
    await boss.getByRole('cell', { name: 'Auditors', exact: true }).waitFor();
    await accessible(boss, 'groups');
    await press(boss, 'Users');
    await menu(boss, 'Actions for viewer', 'Change access');
    await dialog.getByLabel('Plan viewers').uncheck(); await dialog.getByLabel('Auditors').check();
    await send('Save access');
    await menu(boss, 'Actions for viewer', 'Reset password'); await dialog.getByLabel('New password').waitFor();
    await accessible(boss, 'reset-password');
    const next = await dialog.getByLabel('New password').inputValue();
    assert.match(next, /^(\w{4}-){3}\w{4}$/);
    await send('Reset password');
    await boss.getByText('Password of viewer reset').waitFor();
    // The old password is gone, the new one works, and they can see what they may do and why.
    const viewer = await open();
    await fill(viewer, { Username: 'viewer', Password: PW }); await press(viewer, 'Sign in');
    await viewer.getByText('The username or password is not right').or(viewer.getByRole('alert')).first().waitFor();
    await fill(viewer, { Password: next }); await press(viewer, 'Sign in');
    await viewer.getByRole('heading', { name: 'Plans', exact: true }).waitFor();
    await menu(viewer, 'viewer', 'My access');
    await viewer.getByRole('row', { name: /^History and versions View and change Auditor/ }).waitFor();
    await accessible(viewer, 'access');

    await boss.getByRole('link', { name: 'Settings', exact: true }).click();
    await boss.getByLabel('Financial year starts in').selectOption({ label: 'January' });
    await press(boss, 'Save settings');
    await boss.getByText('Settings saved').waitFor();
    await press(boss, 'Add type');
    await fill(boss, { Name: 'Intern' });
    await send('Add type');
    await boss.getByRole('cell', { name: 'Intern', exact: true }).waitFor();
    await accessible(boss, 'settings');
    await boss.goto(`${projectUrl.replace(/\/project.*/, '/cost')}?by=quarter`);
    await press(boss, /^All shown, Q2 .*: 27,250/);
    await boss.keyboard.press('Escape');
    await boss.goto(`${URL_}/history`);
    await tick(boss, 'Plan', 'Outside plans');
    await boss.getByRole('cell', { name: /Group Auditors added/ }).waitFor();
    await boss.getByRole('cell', { name: /viewer given a new password/ }).waitFor();
    await boss.getByText('Financial year starts in month: 4 to 1').waitFor();
    assert(!boss.payloads.join().includes(next), 'A password came back from the server');
    await accessible(boss, 'workspace-history');
    assert.deepEqual([...boss.problems, ...viewer.problems], []);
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
    if (process.platform === 'win32') server.send('shutdown'); else server.kill('SIGTERM');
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
  await step('thank someone in the Kudos garden, only where access allows it', async () => {
    const boss = await signIn('admin');
    await boss.evaluate(async (password) => {
      const call = async (method, path, body) => { const r = await fetch(`/api${path}`, { method, body: body && JSON.stringify(body), headers: body && { 'content-type': 'application/json' } }), data = await r.json(); if (!r.ok) throw new Error(`${path}: ${data.message}`); return data; };
      const { types } = await call('GET', '/people'), { groups } = await call('GET', '/users');
      const unit = async (kind, name, parentId) => (await call('POST', '/organisation/units', { kind, name, parentId })).id;
      const join = async (name, teamId) => { const { id } = await call('POST', '/people', { name, typeId: types[0].id }); await call('POST', '/organisation/placements', { people: [{ id, teams: [] }], startDate: '2024-01-01', teams: [{ teamId, share: 100 }] }); return id; };
      const lending = await unit('team', 'Lending', await unit('area', 'Loans', null)), web = await unit('team', 'Web', await unit('area', 'Online', null));
      const nadia = await join('Nadia Rahimi', lending); await join('Lena Fischer', lending); await join('Otto Brandt', web);
      await call('POST', '/users', { username: 'nadia', password, groupIds: [groups.find((g) => g.name === 'Team members').id], personId: nadia });
    }, PW);
    // Computers without a graphics card, such as GitHub's, need many seconds to draw the garden.
    const nadia = await signIn('nadia', {}, 'Leave'); nadia.setDefaultTimeout(40_000);
    await nadia.getByRole('link', { name: 'Kudos', exact: true }).click();
    await nadia.getByRole('group', { name: 'Loans' }).or(nadia.getByText('Loans', { exact: true })).first().waitFor();
    await nadia.getByRole('group', { name: 'Online' }).or(nadia.getByText('Online', { exact: true })).first().waitFor();
    await press(nadia, 'Thank someone');
    assert.deepEqual(await nadia.getByLabel('Who').locator('option').allTextContents(), ['Choose a person', 'Lena Fischer']);
    await fill(nadia, { Who: 'Lena Fischer', Note: 'Stayed late for the release' });
    await nadia.getByLabel('Shout-out').check();
    await accessible(nadia, 'thank');
    await press(nadia, 'Plant thank-you');
    await nadia.getByText('Stayed late for the release').waitFor();
    await accessible(nadia, 'garden');
    // Everyone sees every island. A SuperAdmin hides one from them, and then lets them thank there.
    await boss.goto(`${URL_}/users?view=areas`);
    const cell = boss.getByLabel('nadia in Online');
    assert.match(await cell.locator('option').first().textContent(), /From groups: see$/);
    await cell.selectOption({ label: 'No access' });
    await boss.getByText('nadia, Online: no access', { exact: true }).waitFor();
    await accessible(boss, 'kudos-areas');
    await nadia.goto(`${URL_}/kudos`);
    await nadia.getByText('Loans', { exact: true }).first().waitFor();
    assert.equal(await nadia.getByText('Online', { exact: true }).count(), 0, 'an island that is hidden from them');
    await cell.selectOption({ label: 'See and thank' });
    await boss.getByText('nadia, Online: see and thank', { exact: true }).waitFor();
    await nadia.reload();
    await press(nadia, 'Thank someone');
    await fill(nadia, { Who: 'Otto Brandt' });
    await press(nadia, 'Plant thank-you');
    await nadia.goto(`${URL_}/kudos?view=list`);
    await nadia.getByRole('row', { name: /Otto Brandt.*Thanks.*Nadia Rahimi/ }).waitFor();
    await accessible(nadia, 'kudos-list');
    const phone = await signIn('nadia', { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', colorScheme: 'dark' }, 'Leave'); phone.setDefaultTimeout(40_000);
    for (const [name, path] of [['garden', '/kudos'], ['kudos-list', '/kudos?view=list']]) {
      await phone.goto(URL_ + path); await phone.getByRole('heading', { name: 'Kudos garden' }).waitFor(); await phone.getByText('Lena Fischer').first().waitFor();
      assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} scrolls sideways on a phone`);
      await accessible(phone, `phone-${name}`);
    }
    assert.deepEqual([...boss.problems, ...nadia.problems, ...phone.problems], []);
    for (const p of [boss, nadia, phone]) await p.context().close();
  });
  await step('report a page that breaks, and mark the problem as fixed', async () => {
    const boss = await signIn('admin');
    await boss.route('**/api/people?*', (r) => r.fulfill({ json: {} }));
    await boss.goto(`${URL_}/people`);
    await boss.getByRole('heading', { name: 'This page stopped working' }).waitFor();
    await accessible(boss, 'broken');
    await boss.unroute('**/api/people?*');
    await press(boss, 'Try again');
    await boss.getByRole('heading', { name: 'People', exact: true }).waitFor();
    await boss.goto(`${URL_}/users`);
    await boss.getByRole('link', { name: /^Problems.*not fixed: \d/ }).click();
    await boss.getByText('Nobody is told about new problems').waitFor();
    const row = boss.getByRole('row', { name: /The page \/people stopped working/ });
    await row.getByText('Technical detail').click();
    await accessible(boss, 'problems');
    await row.getByRole('button', { name: /^Mark as fixed/ }).click();
    await row.waitFor({ state: 'detached' });
    await boss.goto(`${URL_}/problems?show=fixed`);
    await row.waitFor();
  });
  await step('find out how to do something, and go from there to the page', async () => {
    await maya.goto(projectUrl); await maya.getByRole('heading', { name: 'Project plan' }).waitFor();
    await maya.getByRole('link', { name: 'Help', exact: true }).click();
    await maya.getByRole('heading', { name: 'Build a plan' }).waitFor();
    await accessible(maya, 'help');
    assert.equal(await maya.getByRole('link', { name: /^Give someone access/ }).count(), 0, 'help starts with the jobs of the reader');
    await press(maya, 'Everyone’s jobs');
    await maya.getByRole('navigation', { name: 'Jobs in Falcon' }).getByRole('link', { name: /^Give someone access/ }).click();
    await maya.getByText('your account does not cover all of it').waitFor();
    assert.equal(await maya.locator('section ol').getByRole('link').count(), 0, 'no links to pages they cannot open');
    await accessible(maya, 'help-other');
    await maya.getByRole('navigation', { name: 'Jobs in Falcon' }).getByRole('link', { name: /^Keep a plan on track/ }).click();
    await maya.locator('section ol').getByRole('link', { name: 'Overview' }).click();
    await maya.getByRole('heading', { name: 'Needs attention' }).waitFor();
    // Every step has to lead to a page that opens.
    await admin.goto(`${URL_}/help`);
    const list = admin.getByRole('navigation', { name: 'Jobs in Falcon' }).getByRole('link');
    await list.first().waitFor();
    const jobs = await list.evaluateAll((all) => all.map((a) => a.href)), pages = new Set();
    assert.equal(jobs.length, 18);
    for (const job of jobs) { await admin.goto(job); await admin.locator('section ol li').first().waitFor(); for (const href of await admin.locator('section ol').getByRole('link').evaluateAll((all) => all.map((a) => a.href))) pages.add(href); }
    const left = [...pages];
    await Promise.all([1, 2, 3].map(async () => {
      const tab = await admin.context().newPage();
      for (let href; (href = left.pop());) { await tab.goto(href); await tab.getByRole('heading', { level: 1 }).first().waitFor(); assert.equal(await tab.getByText('This page does not exist').count(), 0, href); }
      await tab.close();
    }));
    const phone = await signIn('maya', { viewport: { width: 390, height: 844 } });
    await phone.goto(`${URL_}/help`); await phone.getByLabel('Job', { exact: true }).selectOption({ label: 'Commit a plan' }); await phone.getByRole('heading', { name: 'Commit a plan' }).waitFor();
    await phone.goto(`${URL_}/help`); await phone.getByRole('heading', { name: 'Build a plan' }).waitFor();
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'help scrolls sideways on a phone');
    await accessible(phone, 'phone-help'); await phone.context().close();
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
