import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, start } from './helpers.ts';

let s: Awaited<ReturnType<typeof start>>;
beforeAll(async () => { s = await start(); });
afterAll(() => s.close());

describe('setup and sign-in', () => {
  it('can be set up only once, and only with the code', async () => {
    const input = { username: 'intruder', password: PASSWORD };
    expect((await s.anonymous('POST', '/api/setup', { code: 'guess', ...input })).status).toBe(422);
    expect((await s.anonymous('POST', '/api/setup', { code: 'let-me-in', ...input })).status).toBe(409);
  });
  it('matches usernames regardless of case and sets a protected cookie', async () => {
    const r = await s.anonymous('POST', '/api/sign-in', { username: 'ADMIN', password: PASSWORD });
    expect(r.status).toBe(200);
    expect(r.headers['set-cookie']).toMatch(/HttpOnly.*SameSite=Strict/);
    expect((await s.admin('POST', '/api/users', { username: 'admin', password: PASSWORD })).body.message).toBe('That username is already taken');
  });
  it('throttles after five failures, even with the right password or parallel guesses', async () => {
    await s.admin('POST', '/api/users', { username: 'target', password: PASSWORD });
    const guesses = await Promise.all(Array.from({ length: 8 }, () => s.anonymous('POST', '/api/sign-in', { username: 'target', password: 'wrong' })));
    expect(guesses.filter((g) => g.status === 401)).toHaveLength(5);
    const r = await s.anonymous('POST', '/api/sign-in', { username: 'target', password: PASSWORD });
    expect(r.status).toBe(429);
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(25);
  });
  it('doubles the delay up to 15 minutes, and success clears it', async () => {
    await s.admin('POST', '/api/users', { username: 'slow', password: PASSWORD });
    const fail = () => s.anonymous('POST', '/api/sign-in', { username: 'slow', password: 'wrong' });
    const expire = () => s.db.updateTable('sign_in_throttle').set({ locked_until: new Date(0) }).where('username', '=', 'slow').execute();
    const waits: number[] = [];
    for (let i = 1; i <= 12; i++) { await fail(); if (i >= 5) { waits.push(Number((await fail()).headers['retry-after'])); await expire(); } }
    expect(waits).toEqual([30, 60, 120, 240, 480, 900, 900, 900]);
    expect((await s.anonymous('POST', '/api/sign-in', { username: 'slow', password: PASSWORD })).status).toBe(200);
    expect(await s.db.selectFrom('sign_in_throttle').selectAll().where('username', '=', 'slow').execute()).toEqual([]);
  });
  it('forgets failed sign-ins after a day, most of which are for names that do not exist', async () => {
    for (const username of ['ghost', 'recent']) await s.anonymous('POST', '/api/sign-in', { username, password: 'wrong' });
    await s.db.updateTable('sign_in_throttle').set({ locked_until: new Date(Date.now() - 90_000_000) }).where('username', '=', 'ghost').execute();
    await s.as('slow');
    expect((await s.db.selectFrom('sign_in_throttle').select('username').where('username', 'in', ['ghost', 'recent']).execute())).toEqual([{ username: 'recent' }]);
  });
  it('changing a password ends other sessions and retires the old password', async () => {
    await s.admin('POST', '/api/users', { username: 'changer', password: PASSWORD });
    const [here, elsewhere] = [await s.as('changer'), await s.as('changer')];
    expect((await here('POST', '/api/password', { current: 'nope', next: 'a brand new secret' })).status).toBe(422);
    expect((await here('POST', '/api/password', { current: PASSWORD, next: 'a brand new secret' })).status).toBe(200);
    expect((await here('POST', '/api/sign-out')).status).toBe(200);
    expect((await elsewhere('POST', '/api/sign-out')).status).toBe(401);
    expect((await s.anonymous('POST', '/api/sign-in', { username: 'changer', password: PASSWORD })).status).toBe(401);
  });
});

describe('administration', () => {
  const find = async (username: string) => (await s.admin('GET', '/api/users')).body.users.find((u: any) => u.username === username);
  it('protects the last active SuperAdmin', async () => {
    const admin = await find('Admin');
    for (const change of [{ active: { from: true, to: false } }, { superAdmin: { from: true, to: false } }]) {
      expect((await s.admin('PATCH', `/api/users/${admin.id}`, { changes: change })).body.message).toMatch(/last active SuperAdmin/);
    }
  });
  it('applies permission changes and deactivation to the next request', async () => {
    const user = await s.member('Plan viewers');
    const { id } = await find('user1');
    expect((await user('GET', '/api/plans')).status).toBe(200);
    await s.admin('PATCH', `/api/users/${id}`, { changes: { groupIds: { from: (await find('user1')).groupIds, to: [] } } });
    expect((await user('GET', '/api/plans')).status).toBe(403);
    await s.admin('PATCH', `/api/users/${id}`, { changes: { active: { from: true, to: false } } });
    expect((await user('GET', '/api/plans')).status).toBe(401);
  });
  it('adds and removes groups for many users at once, leaving the rest alone', async () => {
    const a = (await s.admin('POST', '/api/users', { username: 'bulk-a', password: PASSWORD })).body.id, b = (await s.admin('POST', '/api/users', { username: 'bulk-b', password: PASSWORD })).body.id;
    const [g1, g2] = (await s.admin('GET', '/api/users')).body.groups.map((g: any) => g.id);
    const bulk = (body: object) => s.admin('POST', '/api/users/groups', { userIds: [a, b], add: [], remove: [], ...body });
    expect((await bulk({ add: [g1] })).body).toEqual({ changed: 2 });
    expect((await bulk({ add: [g1] })).body).toEqual({ changed: 0 });
    expect((await bulk({ add: [g2], remove: [g1] })).body).toEqual({ changed: 2 });
    expect((await find('bulk-a')).groupIds).toEqual([g2]);
    expect((await bulk({ add: [g1], remove: [g1] })).status).toBe(422);
    expect((await bulk({})).status).toBe(422);
  });
  it('refuses writes sent from another site', async () => {
    expect((await s.admin('POST', '/api/users', {}, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await s.admin('POST', '/api/users', {}, { origin: 'null' })).status).toBe(403);
  });
  it('keeps an audit trail that nobody can edit', async () => {
    const entries = await s.db.selectFrom('audit_entry').select(['username', 'action']).execute();
    expect(entries).toContainEqual({ username: 'Admin', action: 'change' });
    await expect(s.db.deleteFrom('audit_entry').execute()).rejects.toThrow(/cannot be changed/);
    await expect(s.db.updateTable('audit_entry').set({ username: 'Someone else' }).execute()).rejects.toThrow(/cannot be changed/);
  });
});
