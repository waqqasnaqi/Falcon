import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { Alerts, type Options } from '../src/alerts.ts';
import { buildApp } from '../src/app.ts';
import { Copies } from '../src/copies.ts';
import { connect, type Db } from '../src/db.ts';

export const PASSWORD = 'correct horse battery';
export const MIGRATIONS = resolve(import.meta.dirname, '../../../db/migrations');


export type Reply = { status: number; body: any; headers: Record<string, any> };
export type Client = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, body?: object, headers?: Record<string, string>) => Promise<Reply>;

export async function start(signInLimit = 10_000, alerting: Partial<Options> = {}): Promise<{ alerts: Alerts; app: FastifyInstance; db: Db; admin: Client; anonymous: Client; as: (username: string) => Promise<Client>; member: (group: string) => Promise<Client>; close: () => Promise<void> }> {
  const db = connect(':memory:', MIGRATIONS);
  const copies = new Copies(db, await mkdtemp(`${tmpdir()}/falcon-copies-`));
  const alerts = new Alerts({ db, ...alerting });
  const app = await buildApp({ db, copies, alerts, setupCode: 'let-me-in', secureCookies: false, signInLimit });
  await app.ready();

  const client = (cookie?: string): Client => async (method, url, body, headers = {}) => {
    const res = await app.inject({ method, url, ...(body && { payload: body }), headers: { ...(cookie && { cookie }), ...headers } });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined, headers: res.headers };
  };
  const anonymous = client();
  const cookieOf = (r: Reply) => String(r.headers['set-cookie']).split(';')[0]!;
  const as = async (username: string) => client(cookieOf(await anonymous('POST', '/api/sign-in', { username, password: PASSWORD })));
  const admin = client(cookieOf(await anonymous('POST', '/api/setup', { code: 'let-me-in', username: 'Admin', password: PASSWORD })));
  let n = 0;
  const member = async (group: string) => {
    const { body } = await admin('GET', '/api/users');
    const username = `user${++n}`;
    await admin('POST', '/api/users', { username, password: PASSWORD, groupIds: [body.groups.find((g: any) => g.name === group).id] });
    return as(username);
  };
  return { app, alerts, db, admin, anonymous, as, member, close: async () => { await app.close(); await db.destroy(); } };
}

/** The brief's reference example: 2 Developers and 1 Tester at 50% for April 2027. */
export async function referencePlan(c: Client) {
  const id = async (r: Promise<Reply>) => { const x = await r; if (x.status !== 200) throw new Error(JSON.stringify(x.body)); return x.body.id as string; };
  const plan = await id(c('POST', '/api/plans', { name: 'Payments', currency: 'AED', startDate: '2027-01-01', endDate: '2027-12-31' }));
  const { body } = await c('GET', `/api/plans/${plan}/catalogue`);
  const typeId = body.roleTypes.find((t: any) => t.name === 'FTE').id;
  const dev = await id(c('POST', `/api/plans/${plan}/roles`, { name: 'Developer', grade: 8, typeId }));
  const tester = await id(c('POST', `/api/plans/${plan}/roles`, { name: 'Tester', grade: 7, typeId }));
  await id(c('POST', `/api/plans/${plan}/roles/${dev}/rates`, { startDate: '2027-01-01', amount: '1000', currency: 'AED', unit: 'day' }));
  await id(c('POST', `/api/plans/${plan}/roles/${tester}/rates`, { startDate: '2027-01-01', amount: '500', currency: 'AED', unit: 'day' }));
  const team = await id(c('POST', `/api/plans/${plan}/teams`, { name: 'Squad', roles: [{ roleId: dev, quantity: 2 }, { roleId: tester, quantity: 1 }] }));
  const line = await id(c('POST', `/api/plans/${plan}/lines`, { name: 'Card rails', workstream: 'Build', startDate: '2027-04-01', endDate: '2027-04-30' }));
  await id(c('POST', `/api/plans/${plan}/lines/${line}/teams`, { teamId: team, allocation: 50 }));
  return { plan, dev, tester, team, line, typeId };
}
