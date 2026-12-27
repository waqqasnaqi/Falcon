import { expect, it } from 'vitest';
import { canAccess, hasPermission, resolveAccess, type RoleGrant } from '../src/index.ts';
const viewer: RoleGrant = { capabilities: { plan: 'read' }, pages: {}, permissions: [], areas: {} };
const finance: RoleGrant = { capabilities: { plan: 'read' }, pages: { 'plan.rates': 'write', 'plan.teams': 'none' }, permissions: ['view-costs'], areas: {} };

it('denies everything by default', () => {
  const a = resolveAccess(false, []);
  expect(Object.values(a.pages).every((l) => l === 'none')).toBe(true);
  expect(a.permissions).toEqual([]);
});
it('lets a page level replace the capability level inside one role', () => {
  const a = resolveAccess(false, [finance]);
  expect(canAccess(a, 'plan.rates', 'write')).toBe(true);
  expect(canAccess(a, 'plan.project', 'write')).toBe(false);
  expect(canAccess(a, 'plan.teams')).toBe(false);
  expect(canAccess(a, 'capacity.leave')).toBe(false);
});
it('uses the highest level across roles', () => {
  const a = resolveAccess(false, [finance, viewer]);
  expect(canAccess(a, 'plan.teams')).toBe(true);
  expect(hasPermission(a, 'view-costs')).toBe(true);
});
it('gives a SuperAdmin everything', () => {
  const a = resolveAccess(true, []);
  expect(canAccess(a, 'capacity.pi', 'write') && hasPermission(a, 'manage-pi')).toBe(true);
});
