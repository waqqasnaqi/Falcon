// One-off: gives the "User 01…" people made by import-legacy.mjs their real names and emails, and creates a login for each.
// Usage: node scripts/map-legacy-users.mjs <backup.zip> <users.xlsx> <falcon url> <admin username> <admin password> [--apply]
// The spreadsheet needs the columns Name, Username, Password, User ID. Without --apply it only prints what it would do.
// A login's password is its username (the email), as asked, so everyone should change it after the first sign-in.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';

const [zip, xlsx, url, adminName, adminPassword, flag] = process.argv.slice(2);
if (!adminPassword) { console.error('Usage: node scripts/map-legacy-users.mjs <backup.zip> <users.xlsx> <url> <username> <password> [--apply]'); process.exit(2); }
const apply = flag === '--apply';

const out = mkdtempSync(join(tmpdir(), 'falcon-legacy-'));
execFileSync('tar', ['-xf', zip, '-C', out]);
const read = (prefix) => JSON.parse(readFileSync(join(out, readdirSync(out).find((f) => f.startsWith(prefix))), 'utf8'));
const profiles = read('team-capacity-').data.profiles, plans = Object.values(read('plan-').plans);

// Reproduces the order in which import-legacy.mjs numbered its placeholders.
const known = new Map();
for (const p of plans) for (const a of p.audit ?? []) if (a.userId && a.user) known.set(a.userId, a.user);
const placeholder = new Map();
let n = 0;
for (const p of profiles) if (!known.has(p.userId)) placeholder.set(p.userId, `User ${String(++n).padStart(2, '0')}`);

const zipped = unzipSync(new Uint8Array(readFileSync(xlsx)));
const strings = [...strFromU8(zipped['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
const unescape = (s) => s.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&apos;', "'");
const rows = [...strFromU8(zipped['xl/worksheets/sheet1.xml']).matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => [...r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((c) => {
  const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1];
  return unescape(/t="s"/.test(c[1]) ? strings[+v] : (v ?? /<t[^>]*>([\s\S]*?)<\/t>/.exec(c[2] ?? '')?.[1] ?? ''));
}));
const people = rows.slice(1).filter((r) => r[3]).map(([name, username, , userId]) => ({ name: name.trim(), username: username.trim(), userId: userId.trim() }));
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
