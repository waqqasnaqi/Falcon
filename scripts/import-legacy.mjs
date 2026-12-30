// One-off import of an old Falcon backup (plan, team-capacity and kudos JSON files) into a Falcon database.
// Usage: node --disable-warning=ExperimentalWarning scripts/import-legacy.mjs <backup.zip | folder> [dataFolder]
// Stop Falcon first. A safety copy is made, and everything is imported in one transaction or not at all.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { legacyBackup } from './legacy-backup.mjs';

const [source, dataArg] = process.argv.slice(2);
if (!source) { console.error('Usage: node --disable-warning=ExperimentalWarning scripts/import-legacy.mjs <backup.zip | folder> [dataFolder]'); process.exit(2); }
const root = resolve(import.meta.dirname, '..');
const dataDir = resolve(dataArg ?? join(root, 'data'));

const find = legacyBackup(source);
const planFile = find('plan-'), capacity = find('team-capacity-').data, kudosFile = find('kudos-').data;

const db = new DatabaseSync(join(dataDir, 'falcon.db'), { timeout: 5000 });
db.function('new_id', () => randomUUID());
db.function('fold', { deterministic: true }, (v) => (typeof v === 'string' ? v.toLowerCase() : v));
db.exec('pragma locking_mode = exclusive; pragma journal_mode = wal; pragma synchronous = full; pragma foreign_keys = on; begin immediate; commit');

const stamp = new Date().toISOString().slice(0, 23).replaceAll(/[:.]/g, '-');
mkdirSync(join(dataDir, 'copies'), { recursive: true });
const copy = join(dataDir, 'copies', `falcon-${stamp}-before-import.db`);
db.prepare('vacuum into ?').run(copy);
console.log(`Safety copy: ${copy}`);

db.exec("create table if not exists schema_migration (name text primary key not null, applied_at timestamp not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))");
const done = new Set(db.prepare('select name from schema_migration').all().map((r) => r.name));
const migrations = join(root, 'db', 'migrations');

const run = (sql, ...v) => db.prepare(sql).run(...v);
const one = (sql, ...v) => db.prepare(sql).get(...v);
const all = (sql, ...v) => db.prepare(sql).all(...v);
const id = () => randomUUID();
const text = (v) => String(v);
const warn = [];
const count = {};
const bump = (k, n = 1) => { count[k] = (count[k] ?? 0) + n; };
const isoWeekday = (n) => (n === 0 ? 7 : n);
const toWeekend = (days) => [...new Set((days ?? [6, 0]).map(isoWeekday))].sort();

db.exec('begin immediate');
try {
  for (const name of readdirSync(migrations).filter((f) => f.endsWith('.sql') && !done.has(f)).sort()) {
    db.exec(readFileSync(join(migrations, name), 'utf8'));
    run('insert into schema_migration (name) values (?)', name);
    console.log(`Applied migration ${name}`);
  }

  const plans = Object.values(planFile.plans);
  for (const p of plans) if (one('select 1 x from plan where name = ?', p.plan.name)) throw new Error(`A plan called "${p.plan.name}" already exists, so this backup looks already imported. Nothing was changed.`);

  // People ------------------------------------------------------------------------------------------------------------
  const typeId = (name) => (one('select id from worker_type where fold(name) = fold(?)', name) ?? (run('insert into worker_type (name) values (?)', name), one('select id from worker_type where name = ?', name))).id;
  const known = new Map();
  for (const p of plans) for (const a of p.audit ?? []) if (a.userId && a.user) known.set(a.userId, a.user);
  const resources = plans.flatMap((p) => p.resources ?? []);
  const personOf = new Map();
  let placeholder = 0;
  for (const profile of capacity.profiles) {
    const name = known.get(profile.userId);
    let person = name && one('select id from person where fold(name) = fold(?)', name);
    if (!person) {
      const pad = name ? name : `User ${String(++placeholder).padStart(2, '0')}`;
      const nid = id();
      run('insert into person (id, name, type_id, in_capacity) values (?, ?, ?, ?)', nid, pad, typeId('FTE'), profile.inCapacityPlanning === false ? 0 : 1);
      person = { id: nid };
      bump(name ? 'people (named)' : 'people (placeholders)');
    } else bump('people (matched existing)');
    personOf.set(profile.userId, person.id);
    run('update person set in_capacity = ? where id = ?', profile.inCapacityPlanning === false ? 0 : 1, person.id);
  }
  for (const r of resources) {
    const full = `${r.firstName} ${r.lastName}`.trim();
    const person = one('select id, email from person where fold(name) = fold(?)', full);
    if (person && !person.email && r.email && !one('select 1 x from person where fold(email) = fold(?)', r.email)) run('update person set email = ?, employer = ? where id = ?', r.email, r.company ?? '', person.id);
  }

  // Organisation ------------------------------------------------------------------------------------------------------
  const unit = new Map();
  const ensureUnit = (kind, oldId, name, parent) => {
    const found = one('select id from organisation_unit where kind = ? and fold(name) = fold(?)', kind, name);
    const uid = found?.id ?? id();
    if (!found) { run('insert into organisation_unit (id, kind, name, parent_id) values (?, ?, ?, ?)', uid, kind, name, parent ?? null); bump(`organisation ${kind}s`); }
    unit.set(oldId, uid);
  };
  for (const x of capacity.portfolios) ensureUnit('portfolio', x.id, x.name, null);
  for (const x of capacity.areas) ensureUnit('area', x.id, x.name, unit.get(x.parentId));
  for (const x of capacity.arts) ensureUnit('team', x.id, x.name, unit.get(x.parentId));

  const byPerson = Map.groupBy(capacity.teamAllocations, (a) => a.userId);
  for (const profile of capacity.profiles) {
    const rows = byPerson.get(profile.userId) ?? (profile.artId ? [{ artId: profile.artId, pct: 100, updatedAt: '2026-12-11' }] : []);
    if (!rows.length) continue;
    const start = rows.map((r) => String(r.updatedAt).slice(0, 10)).sort()[0];
    const seen = new Set();
    for (const r of rows) {
      const team = unit.get(r.artId);
      if (!team || seen.has(team)) continue;
      seen.add(team);
      run('insert into team_allocation (person_id, start_date, team_id, share) values (?, ?, ?, ?)', personOf.get(profile.userId), start, team, text(r.pct));
      bump('team allocations');
    }
  }

  // Leave, holidays, PIs ----------------------------------------------------------------------------------------------
  const alias = { other: 'Other leave' };
  const leaveType = new Map();
  for (const t of capacity.leaveTypes) {
    const name = alias[t.name.toLowerCase()] ?? t.name;
    let row = one('select id from leave_type where fold(name) = fold(?)', name);
    if (!row) { row = { id: id() }; run('insert into leave_type (id, name) values (?, ?)', row.id, name); bump('leave types'); }
    leaveType.set(t.id, row.id);
  }
  for (const l of capacity.holidays) {
    run('insert into leave (person_id, type_id, start_date, end_date, start_half, end_half, note) values (?, ?, ?, ?, ?, ?, ?)', personOf.get(l.userId), leaveType.get(l.leaveTypeId), l.startDate, l.endDate, l.halfDayStart ? 1 : 0, l.halfDayEnd ? 1 : 0, (l.note ?? '').slice(0, 200));
    bump('leave records');
  }
  // Falcon refuses to restore a backup that holds overlapping leave, so it must not get in here.
  const [starts, ends] = [(l) => `julianday(${l}.start_date) * 2 + ${l}.start_half`, (l) => `julianday(${l}.end_date) * 2 + 1 - ${l}.end_half`]; // Counted in half days: a morning and an afternoon do not overlap.
  const clashes = all(`select distinct p.name, max(a.start_date, b.start_date) as start_date from leave a join leave b on b.person_id = a.person_id and a.rowid < b.rowid and ${starts('a')} <= ${ends('b')} and ${starts('b')} <= ${ends('a')} join person p on p.id = a.person_id order by 1, 2`);
  if (clashes.length) throw new Error(`Some leave overlaps. Correct it in the old Falcon, then export again:\n${clashes.map((c) => `${c.name}, from ${c.start_date}`).join('\n')}`);
  for (const h of capacity.publicHolidays) { if (run('insert or ignore into holiday (country_id, date, name) values (null, ?, ?)', h.date, h.name).changes) bump('public holidays'); }

  const s = capacity.settings;
  const weekend = toWeekend(s.weekendDays);
  run('update workspace_setting set weekend = ?, sprint_days = ?, past_leave_open = ?', JSON.stringify(weekend), s.sprintLengthDays ?? 10, s.allowPastEditsByUsers ? 1 : 0);
  const sprintDays = s.sprintLengthDays ?? 10;
  const sprintsOf = (start, end) => {
    const days = [];
    for (let t = Date.parse(`${start}T00:00:00Z`); t <= Date.parse(`${end}T00:00:00Z`); t += 86_400_000) if (!weekend.includes(isoWeekday(new Date(t).getUTCDay()))) days.push(t);
    const out = [];
    for (let i = 0; i < days.length; i += sprintDays) { const part = days.slice(i, i + sprintDays); out.push({ name: part.length === sprintDays ? `Sprint ${out.length + 1}` : 'Firebreak', start: new Date(part[0]).toISOString().slice(0, 10), end: new Date(part.at(-1)).toISOString().slice(0, 10) }); }
    return out;
  };
  for (const pi of capacity.pis.filter((x) => !x.isDeleted)) {
    if (pi.customSprints) warn.push(`PI "${pi.name}" had custom sprints; standard sprints were generated instead.`);
    const pct = capacity.activeCapacity.find((a) => a.piId === pi.id && a.sprintNumber == null)?.pct ?? 100;
    const pid = id();
    run('insert into pi (id, name, description, start_date, end_date, status, active_capacity) values (?, ?, ?, ?, ?, ?, ?)', pid, pi.name, pi.description ?? '', pi.startDate, pi.endDate, pi.isClosed ? 'Closed' : pi.isActive ? 'Active' : 'Draft', text(pct));
    const sprints = sprintsOf(pi.startDate, pi.endDate);
    const ids = sprints.map((x) => { const sid = id(); run('insert into sprint (id, pi_id, name, start_date, end_date) values (?, ?, ?, ?, ?)', sid, pid, x.name, x.start, x.end); return sid; });
    for (const a of capacity.activeCapacity.filter((x) => x.piId === pi.id && x.sprintNumber != null)) if (ids[a.sprintNumber - 1]) run('update sprint set active_capacity = ? where id = ?', text(a.pct), ids[a.sprintNumber - 1]);
    bump('PIs'); bump('sprints', ids.length);
  }
  if (capacity.capacityOverrides?.length) warn.push(`${capacity.capacityOverrides.length} capacity overrides were not imported.`);

  // Plans -------------------------------------------------------------------------------------------------------------
  const planStatus = { archived: 'Closed', 'in review': 'Draft', approved: 'Active', draft: 'Draft', active: 'Active', 'on hold': 'On Hold', closed: 'Closed' };
  const lineStatus = new Set(['Not Started', 'Planned', 'In Progress', 'At Risk', 'Complete', 'Delayed', 'Cancelled']);
  const msStatus = new Set(['Planned', 'At Risk', 'Achieved', 'Missed']);
  const unitOf = { once: 'once', month: 'month', monthly: 'month', year: 'year', yearly: 'year', annual: 'year', annually: 'year' };
  for (const p of plans) {
    const o = p.plan, cal = p.settings?.calendar ?? {}, pid = id();
    run('insert into plan (id, name, currency, start_date, end_date, status, committed, hours_per_day, weekend, sponsor, manager, department, notes) values (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)',
      pid, o.name, o.currency, o.start, o.end, planStatus[String(o.status).toLowerCase()] ?? 'Draft', text(cal.hoursPerDay ?? 8), JSON.stringify(toWeekend(cal.weekends)), o.sponsor ?? '', o.manager ?? '', o.department ?? '', o.description ?? '');
    for (const h of cal.holidays ?? []) run('insert or ignore into plan_holiday (plan_id, date, name) values (?, ?, ?)', pid, h.date, h.name ?? 'Holiday');
    for (const [cur, value] of Object.entries({ [o.currency]: 1, ...(p.settings?.fx ?? {}) })) run('insert or replace into fx_rate (plan_id, currency, value) values (?, ?, ?)', pid, cur, text(value));
    if (o.budget > 0) run('insert into budget (plan_id, amount, currency) values (?, ?, ?)', pid, text(o.budget), o.currency);

    const role = new Map();
    for (const r of p.roles) {
      const type = typeId(r.resourceType ?? 'FTE'), dup = one('select id from role where plan_id = ? and name = ? and grade = ? and type_id = ?', pid, r.name, r.grade, type);
      role.set(r.id, dup?.id ?? (() => { const rid = id(); run('insert into role (id, plan_id, name, grade, type_id) values (?, ?, ?, ?, ?)', rid, pid, r.name, r.grade, type); bump('roles'); return rid; })());
    }
    for (const r of p.rates) {
      if (r.resourceId || !role.has(r.roleId)) { bump('rates skipped'); continue; }
      if (run('insert or ignore into rate (plan_id, role_id, start_date, amount, currency, unit) values (?, ?, ?, ?, ?, ?)', pid, role.get(r.roleId), r.from, text(r.amount), r.currency, String(r.unit).toLowerCase()).changes) bump('rates');
    }

    const team = new Map();
    for (const t of p.teams) {
      const tid = id();
      run('insert into delivery_team (id, plan_id, name) values (?, ?, ?)', tid, pid, t.name);
      team.set(t.id, tid); bump('delivery teams');
      for (const rq of t.roleRequirements ?? []) if (role.has(rq.roleId) && rq.quantity > 0) run('insert or replace into delivery_team_role (plan_id, team_id, role_id, quantity) values (?, ?, ?, ?)', pid, tid, role.get(rq.roleId), text(rq.quantity));
    }

    const group = new Map(), pending = [...(p.costGroups ?? [])];
    while (pending.length) {
      const before = pending.length;
      for (const g of [...pending]) {
        if (g.parentId && !group.has(g.parentId)) continue;
        pending.splice(pending.indexOf(g), 1);
        const dup = one('select id from cost_group where plan_id = ? and fold(name) = fold(?)', pid, g.name);
        const gid = dup?.id ?? id();
        if (!dup) { run('insert into cost_group (id, plan_id, name, parent_id) values (?, ?, ?, ?)', gid, pid, g.name, g.parentId ? group.get(g.parentId) : null); bump('cost groups'); }
        group.set(g.id, gid);
      }
      if (pending.length === before) throw new Error(`Cost groups in "${o.name}" have a loop.`);
    }

    const line = new Map();
    for (const l of p.lines) {
      const lid = id();
      run('insert into project_line (id, plan_id, name, workstream, start_date, end_date, status, description, cost_group_id) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        lid, pid, l.name, l.stream || l.category || 'General', l.start, l.end, lineStatus.has(l.status) ? l.status : 'Planned', l.description ?? '', l.costGroupId ? group.get(l.costGroupId) ?? null : null);
      line.set(l.id, lid); bump('lines');
    }
    for (const a of p.allocations) {
      if (!line.has(a.lineId) || !team.has(a.teamId) || !(a.percent > 0)) { bump('team allocations skipped'); continue; }
      run('insert into line_team (plan_id, line_id, team_id, allocation, cost_excluded) values (?, ?, ?, ?, ?)', pid, line.get(a.lineId), team.get(a.teamId), text(a.percent), a.excluded ? 1 : 0);
      bump('line teams');
    }
    for (const c of p.costs) {
      const unitName = unitOf[String(c.frequency).toLowerCase()];
      if (!line.has(c.lineId) || !unitName || c.excluded) { bump('costs skipped'); continue; }
      run('insert into cost_item (plan_id, line_id, name, amount, currency, quantity, unit, yearly_increase) values (?, ?, ?, ?, ?, ?, ?, ?)', pid, line.get(c.lineId), c.name, text(c.amount), c.currency, text(c.quantity > 0 ? c.quantity : 1), unitName, text(c.escalation ?? 0));
      bump('other costs');
    }
    for (const m of p.milestones ?? []) {
      run('insert into milestone (plan_id, name, target_date, status, notes, line_id) values (?, ?, ?, ?, ?, ?)', pid, m.name, m.target, msStatus.has(m.status) ? m.status : 'Planned', [m.owner && `Owner: ${m.owner}`, m.description].filter(Boolean).join('. '), line.get(m.lineId) ?? null);
      bump('milestones');
    }
    if (Object.keys(p.actuals ?? {}).length) warn.push(`Actuals in "${o.name}" were not imported.`);
    if ((p.versions ?? []).length) warn.push(`Saved versions in "${o.name}" were not imported.`);
    run('insert into audit_entry (username, plan_id, record, record_id, action, label) values (?, ?, ?, ?, ?, ?)', 'legacy import', pid, 'plan', pid, 'import', o.name);
    bump('plans');
  }

  // Kudos -------------------------------------------------------------------------------------------------------------
  const kind = { shout: 'shout-out', thanks: 'thanks', kudos: 'kudos' };
  for (const group of Object.values(kudosFile.seeds ?? {})) {
    for (const k of Object.values(group.seeds ?? {})) {
      const from = personOf.get(String(k.from).replace(/^u:/, '')), to = personOf.get(String(group.to).replace(/^u:/, ''));
      if (k.removed || !from || !to || from === to || !kind[k.kind]) { bump('kudos skipped'); continue; }
      run('insert into kudos (from_id, to_id, kind, note, at) values (?, ?, ?, ?, ?)', from, to, kind[k.kind], k.note ?? '', new Date(k.at).toISOString());
      bump('kudos');
    }
  }

  const bad = all('pragma foreign_key_check');
  if (bad.length) throw new Error(`Foreign key problems: ${JSON.stringify(bad.slice(0, 5))}`);
  db.exec('commit');
} catch (error) {
  db.exec('rollback');
  console.error(`Import failed, nothing was changed.\n${error.stack ?? error}`);
  process.exit(1);
}
db.close();
console.log('Imported:', count);
for (const w of warn) console.log('Note:', w);
