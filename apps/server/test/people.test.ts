import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { start, type Client } from './helpers.ts';

describe('directory', () => {
  let s: Awaited<ReturnType<typeof start>>;
  let resource: Client, capacity: Client, manager: Client, typeId: string;
  beforeAll(async () => {
    s = await start();
    [resource, capacity, manager] = [await s.member('Resource managers'), await s.member('Capacity managers'), await s.member('Plan managers')];
    typeId = (await resource('GET', '/api/people')).body.types.find((t: any) => t.name === 'FTE').id;
  });
  afterAll(() => s.close());
  const add = (body: object, c = resource) => c('POST', '/api/people', { typeId, ...body });

  it('asks before adding a second person with the same name, and refuses a repeated ID or email', async () => {
    expect((await add({ name: 'Sam Lee', employeeId: 'E1', email: 'sam@example.com', employer: 'Acme' })).status).toBe(200);
    const twin = await add({ name: 'sam lee' });
    expect([twin.status, twin.body.code]).toEqual([409, 'similar']);
    expect(twin.body.message).toContain('Acme');
    expect((await add({ name: 'Sam Lee', confirmed: true })).status).toBe(200);
    expect((await add({ name: 'Other', employeeId: 'e1' })).body.fields).toHaveProperty('employeeId');
    expect((await add({ name: 'Other', email: 'SAM@example.com' })).body.fields).toHaveProperty('email');
  });
  it('hides contact details without permission, and will not let them be changed blind', async () => {
    const seen = (c: Client) => c('GET', '/api/people?q=Sam').then((r) => r.body.people.find((p: any) => p.employeeId === 'E1'));
    const person = await seen(resource);
    expect(person.contact).toEqual({ email: 'sam@example.com', phone: null });
    for (const c of [capacity, manager]) { const p = await seen(c); expect(p.name).toBe('Sam Lee'); expect(JSON.stringify(p)).not.toContain('sam@example.com'); }
    expect((await capacity('PATCH', `/api/people/${person.id}`, { changes: { email: { from: 'guess', to: 'x@example.com' } } })).status).toBe(403);
    expect((await capacity('PATCH', `/api/people/${person.id}`, { changes: { location: { from: '', to: 'Dubai' } } })).status).toBe(200);
    expect((await manager('PATCH', `/api/people/${person.id}`, { changes: { location: { from: 'Dubai', to: 'X' } } })).status).toBe(403);
    expect((await (await s.member('Team members'))('GET', '/api/people')).status).toBe(403);
  });
  it('never writes contact details to the history, which cannot be edited', async () => {
    const id = (await resource('GET', '/api/people?q=E1')).body.people[0].id;
    expect((await resource('PATCH', `/api/people/${id}`, { changes: { phone: { from: '', to: '+971 555 0100' } } })).status).toBe(200);
    const { rows } = await sql<{ changes: object }>`select changes from audit_entry where record = 'person' and record_id = ${id}`.execute(s.db);
    expect(rows.at(-1)!.changes).toEqual({ phone: 'changed' });
    expect(JSON.stringify(rows)).not.toMatch(/sam@example|555 0100/);
  });
  it('filters, and links one login to one person', async () => {
    const find = async (q: string) => (await resource('GET', `/api/people?${q}`)).body.people.map((p: any) => p.name);
    await add({ name: 'Lina', startDate: '2027-01-01', endDate: '2027-06-30', location: 'Riyadh' });
    expect(await find('location=Riyadh')).toEqual(['Lina']);
    expect(await find('from=2027-07-01')).not.toContain('Lina');
    expect((await add({ name: 'Backwards', startDate: '2027-02-01', endDate: '2027-01-01' })).status).toBe(422);
    const lina = (await resource('GET', '/api/people?q=lina')).body.people[0];
    const { users } = (await s.admin('GET', '/api/users')).body;
    expect((await s.admin('PATCH', `/api/users/${users[0].id}`, { changes: { personId: { from: null, to: lina.id } } })).status).toBe(200);
    expect(await find('login=yes')).toEqual(['Lina']);
    expect((await s.admin('PATCH', `/api/users/${users[1].id}`, { changes: { personId: { from: null, to: lina.id } } })).body.message).toMatch(/already has a login/);
  });
});
