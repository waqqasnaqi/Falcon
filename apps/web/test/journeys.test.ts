import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { resolveAccess, type RoleGrant } from '@falcon/shared';
import { JOURNEYS, LANES, STAGES, journeyFor, lanesOf, mayDo, pageName } from '../src/journeys.ts';

/** The roles a new Falcon starts with, as the migrations set them up. */
const costs = 'view-costs', role = (capabilities: RoleGrant['capabilities'], pages: RoleGrant['pages'] = {}, permissions: RoleGrant['permissions'] = []) => resolveAccess(false, [{ capabilities, pages, permissions, areas: {} }], { area: 'write' });
const STARTING = {
  'Plan viewer': role({ plan: 'read' }),
  'Plan manager': role({ plan: 'write', capacity: 'read', people: 'read' }, {}, [costs, 'commit-plan', 'delete-plan']),
  'Resource manager': role({ plan: 'read', capacity: 'read', people: 'write' }, { 'plan.resourcing': 'write' }, ['view-contacts']),
  Finance: role({ plan: 'read' }, { 'plan.budget': 'write', 'plan.rates': 'write' }, [costs]),
  'Team member': role({ capacity: 'read' }, { 'capacity.leave': 'write' }),
  'Capacity manager': role({ capacity: 'write', people: 'write' }, { 'plan.project': 'read', 'plan.resourcing': 'read' }, ['manage-others-leave', 'manage-pi', 'override-capacity']),
  SuperAdmin: resolveAccess(true, [], { area: 'write' }),
};

it.each(LANES)('shows %s only what that role can do', (lane) => {
  expect(JOURNEYS.filter((j) => j.lane === lane && !mayDo(STARTING[lane], j)).map((j) => j.id)).toEqual([]);
  expect(lanesOf(STARTING[lane])).toContain(lane);
});
it('does not promise a role a job it cannot finish', () => {
  const can = (lane: keyof typeof STARTING) => JOURNEYS.filter((j) => mayDo(STARTING[lane], j)).map((j) => j.id).sort();
  expect(can('Plan viewer')).toEqual(['follow', 'thank']);
  expect(can('Team member')).toEqual(['leave', 'thank']);
  expect(can('Finance')).toEqual(['actuals', 'budget', 'follow', 'thank']);
  expect(can('Resource manager')).toEqual(['demand', 'follow', 'free', 'move', 'people', 'staff', 'thank']);
  expect(can('Capacity manager')).toEqual(['demand', 'free', 'leave', 'people', 'pi', 'teams', 'thank']);
  expect(can('Plan manager')).toEqual(['actuals', 'budget', 'build', 'commit', 'demand', 'follow', 'free', 'staff', 'thank', 'track']);
  expect(can('SuperAdmin')).toHaveLength(JOURNEYS.length);
});
it('names only buttons, fields and filters that are on the screen', () => {
  const src = new URL('../src/', import.meta.url), files = [...readdirSync(new URL('pages/', src)).map((f) => `pages/${f}`), ...readdirSync(new URL('components/', src)).map((f) => `components/${f}`), 'garden/Scene.tsx', 'navigation.ts'].filter((f) => f !== 'pages/Help.tsx');
  const screen = files.map((f) => readFileSync(new URL(f, src), 'utf8')).join('\n');
  const named = [...JOURNEYS.flatMap((j) => j.steps.flatMap((s) => [s.does, s.tip ?? ''])), readFileSync(new URL('pages/Help.tsx', src), 'utf8').split('EVERYWHERE')[1]!].flatMap((t) => [...t.matchAll(/\[([A-Z][^\]'"]+)\]/g)].map((m) => m[1]!));
  expect(named.length).toBeGreaterThan(50);
  expect(named.filter((n) => !["'", '"', '>', '`'].some((a) => ["'", '"', '<', '`'].some((b) => screen.includes(a + n + b))))).toEqual([]);
});
it('draws every journey in its own place, and every line from left to right', () => {
  expect(new Set(JOURNEYS.map((j) => `${j.lane} ${j.stage}`)).size).toBe(JOURNEYS.length);
  for (const j of JOURNEYS) { expect(STAGES[j.stage]).toBeDefined(); for (const id of j.leadsTo ?? []) expect(JOURNEYS.find((x) => x.id === id)!.stage).toBeGreaterThan(j.stage); }
  expect(pageName('/capacity/settings')).toBe('Capacity, Settings');
});
it('opens at the page someone came from, or at their own work', () => {
  expect(journeyFor(STARTING.Finance, '/plans/7f0c1a52/budget').id).toBe('budget');
  expect(journeyFor(STARTING['Plan manager'], '/plans/7f0c1a52/project').id).toBe('build');
  expect(journeyFor(STARTING['Team member']).id).toBe('leave');
  expect(journeyFor(STARTING['Plan viewer'], '/plans').id).toBe('follow');
  expect(journeyFor(resolveAccess(false, [])).id).toBe('set-up');
});
