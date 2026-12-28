import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import type { Db } from '../src/db.ts';
import { guard } from '../src/guard.ts';

const MODULES = resolve(import.meta.dirname, '../src/modules');
const MAY_USE: Record<string, string[]> = { access: ['audit', 'people', 'workspace'], kudos: ['audit', 'people', 'workspace'], people: ['audit'], plan: ['audit', 'people', 'capacity'], capacity: ['audit', 'people'], cost: ['plan', 'audit'], resourcing: ['plan', 'people', 'audit'], audit: [], workspace: ['audit'] };
const OWNS: Record<string, string[]> = {
  access: ['user_account', 'session', 'sign_in_throttle', 'access_role', 'role_capability_level', 'role_page_level', 'role_permission', 'role_area_level', 'user_area_level', 'access_group', 'group_role', 'group_member'],
  plan: ['plan', 'plan_holiday', 'milestone', 'plan_version', 'role', 'delivery_team', 'delivery_team_role', 'project_line', 'line_team', 'line_dependency', 'cost_group'],
  people: ['person', 'country', 'worker_type', 'capability', 'organisation_unit', 'team_allocation'],
  capacity: ['holiday', 'leave_type', 'leave', 'pi', 'sprint', 'sprint_override', 'pi_record'],
  resourcing: ['resource_assignment'],
  cost: ['fx_rate', 'rate', 'cost_item', 'budget', 'actual'], audit: ['audit_entry'], kudos: ['kudos'],
};

it.each(readdirSync(MODULES))('module %s keeps to its own tables and allowed modules', (name) => {
  const source = readdirSync(resolve(MODULES, name)).map((f) => readFileSync(resolve(MODULES, name, f), 'utf8')).join('\n');
  const used = [...source.matchAll(/from '\.\.\/(\w+)\/(.+?)'/g)];
  expect(used.filter(([, m, file]) => !MAY_USE[name]!.includes(m!) || file !== 'index.ts')).toEqual([]);
  const tables = [...source.matchAll(/(?:selectFrom|insertInto|updateTable|deleteFrom|innerJoin|leftJoin)\('(\w+)/g)].map((m) => m[1]!);
  const others = Object.entries(OWNS).filter(([m]) => m !== name).flatMap(([, t]) => t);
  expect(tables.filter((t) => others.includes(t))).toEqual([]);
});

it('will not start with a route that declares no permission', () => {
  const app = Fastify();
  guard(app, {} as Db);
  expect(() => app.get('/api/oops', async () => 'open')).toThrow(/does not declare who may use it/);
});
