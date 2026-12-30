// One-off: gives the "User 01…" people made by import-legacy.mjs their real names and emails, and creates a login for each.
// Usage: npx tsx scripts/map-legacy-users.mjs <backup.zip> <users.xlsx> <falcon url> <admin username> <admin password> [--apply]
// The spreadsheet needs the columns Name, Username and User ID. Without --apply it only prints what it would do.
// A login's password is its username (the email), as asked, so everyone should change it after the first sign-in.
import { readFileSync } from 'node:fs';
import { readExcel } from '../apps/server/src/excel.ts';
import { legacyBackup } from './legacy-backup.mjs';

const [zip, xlsx, url, adminName, adminPassword, flag] = process.argv.slice(2);
if (!adminPassword) { console.error('Usage: npx tsx scripts/map-legacy-users.mjs <backup.zip> <users.xlsx> <url> <username> <password> [--apply]'); process.exit(2); }
const apply = flag === '--apply';

const read = legacyBackup(zip);
const profiles = read('team-capacity-').data.profiles, plans = Object.values(read('plan-').plans);

// Reproduces the order in which import-legacy.mjs numbered its placeholders.
const known = new Map();
for (const p of plans) for (const a of p.audit ?? []) if (a.userId && a.user) known.set(a.userId, a.user);
const placeholder = new Map();
let n = 0;
for (const p of profiles) if (!known.has(p.userId)) placeholder.set(p.userId, `User ${String(++n).padStart(2, '0')}`);

const [header, ...rows] = [...readExcel(new Uint8Array(readFileSync(xlsx))).values()][0];
const cell = (row, title) => { const i = header.findIndex((h) => h?.trim().toLowerCase() === title.toLowerCase()); if (i < 0) throw new Error(`The spreadsheet has no column called ${title}`); return (row[i] ?? '').trim(); };
const people = rows.map((r, i) => ({ row: i + 2, name: cell(r, 'Name'), username: cell(r, 'Username'), userId: cell(r, 'User ID') })).filter((p) => p.name || p.username || p.userId);
const incomplete = people.filter((p) => !p.name || !p.username || !p.userId);
if (incomplete.length) throw new Error(`Name, Username and User ID are needed for everyone. Something is missing in row ${incomplete.map((p) => p.row).join(', ')}.`);
const tidy = (name) => (name === name.toUpperCase() ? name.toLowerCase().replaceAll(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()) : name);

let cookie = '';
const call = async (method, path, body) => {
  const r = await fetch(`${url}/api${path}`, { method, body: body && JSON.stringify(body), headers: { cookie, ...(body && { 'content-type': 'application/json' }) } });
  cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
  const text = await r.text(), data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new Error(`${method} ${path}: ${data?.message ?? r.status}`);
  return data;
};
await call('POST', '/sign-in', { username: adminName, password: adminPassword });
const directory = (await call('GET', '/people')).people, logins = (await call('GET', '/users')).users;
const byName = new Map(directory.map((p) => [p.name.toLowerCase(), p]));
const loginOf = new Map(logins.map((u) => [u.username.toLowerCase(), u]));
const typeId = directory.find((p) => p.type === 'FTE')?.typeId;

const report = { renamed: 0, emails: 0, created: 0, logins: 0, linked: 0, skipped: [], failed: [] };
for (const u of people) {
  try {
    const isEmail = u.username.includes('@');
    const name = tidy(u.name);
    const oldName = placeholder.get(u.userId) ?? known.get(u.userId);
    let person = oldName && byName.get(oldName.toLowerCase());
    if (!person) person = byName.get(name.toLowerCase());
    if (!person && !apply) { report.created++; console.log(`new person ${name}`); }
    else if (!person) {
      const { id } = await call('POST', '/people', { name, typeId, active: true, email: isEmail ? u.username : null });
      person = { id, name, contact: { email: isEmail ? u.username : null } }; report.created++;
    } else {
      const changes = {};
      if (person.name !== name && placeholder.has(u.userId)) changes.name = { from: person.name, to: name };
      if (isEmail && !person.contact?.email) changes.email = { from: null, to: u.username };
      if (Object.keys(changes).length) {
        console.log(`${person.name} -> ${JSON.stringify(Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, v.to])))}`);
        if (apply) await call('PATCH', `/people/${person.id}`, { changes });
        if (changes.name) report.renamed++;
        if (changes.email) report.emails++;
      }
    }
    if (!isEmail) { report.skipped.push(`${u.username} (no login: not an email address, and passwords must be 12+ characters)`); continue; }
    const login = loginOf.get(u.username.toLowerCase());
    if (login) {
      if (!login.personId && apply && person.id) { await call('PATCH', `/users/${login.id}`, { changes: { personId: { from: null, to: person.id } } }); report.linked++; }
      continue;
    }
    if (apply) await call('POST', '/users', { username: u.username, password: u.username, groupIds: [], personId: person.id });
    report.logins++;
  } catch (error) { report.failed.push(`${u.username}: ${error.message}`); }
}
console.log(apply ? 'Applied:' : 'Dry run (nothing changed):', { ...report, skipped: undefined, failed: undefined });
for (const s of report.skipped) console.log('Skipped:', s);
for (const f of report.failed) console.log('Failed:', f);
