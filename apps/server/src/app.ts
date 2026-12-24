import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import files from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import {
  credentials, hasPermission, lineChange, lineFilter, newLine, newLineTeam, newPlan, newRate, newRole, newTeam, newUser, passwordChange, setupInput, userChange,
  type Session,
} from '@falcon/shared';
import type { Db } from './db.ts';
import { AppError, fromDatabase, parse } from './errors.ts';
import { COOKIE, forbidden, guard } from './guard.ts';
import * as access from './modules/access/index.ts';
import * as cost from './modules/cost/index.ts';
import * as plans from './modules/plan/index.ts';
import { catalogueView, explanation, projectView } from './views/project.ts';

export interface Options { db: Db; setupCode: string; secureCookies: boolean; webRoot?: string; trustProxy?: boolean; logger?: boolean; signInLimit?: number }

export async function buildApp({ db, setupCode, secureCookies, webRoot, trustProxy = false, logger = false, signInLimit = 30 }: Options) {
  const options: FastifyServerOptions = {
    trustProxy, bodyLimit: 256 * 1024,
    logger: logger && { redact: ['req.headers.cookie', 'req.headers.authorization'], serializers: { req: (r) => ({ method: r.method, url: r.url?.split('?')[0] }) } },
  };
  const app = Fastify(options);
  cost.registerCostChecks();

  await app.register(helmet, { contentSecurityPolicy: { directives: { styleSrc: ["'self'", "'unsafe-inline'"], upgradeInsecureRequests: secureCookies ? [] : null } }, hsts: secureCookies });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  guard(app, db);

  app.setErrorHandler((error, req, reply) => {
    const known = error instanceof AppError ? error : fromDatabase(error);
    if (known) return reply.status(known.status).headers(known.headers).send(known.body);
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status === 429) return reply.status(429).send({ code: 'throttled', message: 'Too many attempts. Wait a minute and try again.' });
    if (status < 500) return reply.status(status).send({ code: 'bad-request', message: 'That request could not be read' });
    req.log.error(error);
    return reply.status(500).send({ code: 'failed', message: 'Something went wrong and nothing was saved. Try again.' });
  });

  const startSession = async (reply: FastifyReply, username: string, password: string) => {
    const { token, expires } = await access.signIn(db, username, password);
    reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict', secure: secureCookies, expires });
    return { ok: true };
  };
  const limited = { rateLimit: { max: signInLimit, timeWindow: '1 minute' } };
  const params = (req: FastifyRequest) => req.params as Record<'plan' | 'line' | 'id' | 'role', string>;

  // Session
  app.get('/healthz', async () => { await db.selectFrom('workspace_setting').select('only_row').execute(); return { ok: true }; });
  app.get('/api/session', { config: { access: { public: true } } }, async (req): Promise<Session> => {
    const token = req.cookies[COOKIE];
    const user = token ? await access.findSession(db, token) : undefined;
    if (user) return { state: 'signed-in', username: user.username, access: user.access };
    return { state: (await access.needsSetup(db)) ? 'setup' : 'signed-out' };
  });
  app.post('/api/setup', { config: { access: { public: true }, ...limited } }, async (req, reply) => {
    const input = parse(setupInput, req.body);
    await access.setUp(db, setupCode, input);
    return startSession(reply, input.username, input.password);
  });
  app.post('/api/sign-in', { config: { access: { public: true }, ...limited } }, async (req, reply) => {
    const { username, password } = parse(credentials, req.body);
    return startSession(reply, username, password);
  });
  app.post('/api/sign-out', { config: { access: { signedIn: true } } }, async (req, reply) => {
    await access.signOut(db, req.cookies[COOKIE]!);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });
  app.post('/api/password', { config: { access: { signedIn: true }, ...limited } }, async (req) => {
    const { current, next } = parse(passwordChange, req.body);
    await access.changePassword(db, req.user, req.cookies[COOKIE]!, current, next);
    return { ok: true };
  });

  // Users
  app.get('/api/users', { config: { access: { superAdmin: true } } }, () => access.listUsers(db));
  app.post('/api/users', { config: { access: { superAdmin: true } } }, async (req) => ({ id: await access.createUser(db, req.user, parse(newUser, req.body)) }));
  app.patch('/api/users/:id', { config: { access: { superAdmin: true } } }, async (req) => { await access.changeUser(db, req.user, params(req).id, parse(userChange, req.body)); return { ok: true }; });

  // Plans
  app.get('/api/plans', { config: { access: { page: 'plan.plans', level: 'read' } } }, () => plans.listPlans(db));
  app.post('/api/plans', { config: { access: { page: 'plan.plans', level: 'write' } } }, async (req) => ({ id: await plans.createPlan(db, req.user, parse(newPlan, req.body), cost.prepareCosts) }));
  app.get('/api/plans/:plan', { config: { access: { page: ['plan.plans', 'plan.project', 'plan.teams', 'plan.rates'], level: 'read' } } }, (req) => plans.getPlan(db, params(req).plan));

  // Project plan
  app.get('/api/plans/:plan/project', { config: { access: { page: 'plan.project', level: 'read' } } }, (req) =>
    projectView(db, params(req).plan, parse(lineFilter, req.query), hasPermission(req.user.access, 'view-costs')));
  app.get('/api/plans/:plan/lines/:line/costs', { config: { access: { page: 'plan.project', level: 'read', permission: 'view-costs' } } }, (req) =>
    explanation(db, params(req).plan, params(req).line, parse(lineFilter, req.query)));
  app.post('/api/plans/:plan/lines', { config: { access: { page: 'plan.project', level: 'write' } } }, async (req) => ({ id: await plans.createLine(db, req.user, params(req).plan, parse(newLine, req.body)) }));
  app.patch('/api/plans/:plan/lines/:line', { config: { access: { page: 'plan.project', level: 'write' } } }, async (req) => { await plans.updateLine(db, req.user, params(req).plan, params(req).line, parse(lineChange, req.body).changes); return { ok: true }; });
  app.delete('/api/plans/:plan/lines/:line', { config: { access: { page: 'plan.project', level: 'write' } } }, async (req) => { await plans.deleteLine(db, req.user, params(req).plan, params(req).line); return { ok: true }; });
  app.post('/api/plans/:plan/lines/:line/teams', { config: { access: { page: 'plan.project', level: 'write' } } }, async (req) => ({ id: await plans.assignTeam(db, req.user, params(req).plan, params(req).line, parse(newLineTeam, req.body)) }));
  app.delete('/api/plans/:plan/assignments/:id', { config: { access: { page: 'plan.project', level: 'write' } } }, async (req) => { await plans.unassignTeam(db, req.user, params(req).plan, params(req).id); return { ok: true }; });

  // Teams, roles and rates
  app.get('/api/plans/:plan/catalogue', { config: { access: { page: ['plan.teams', 'plan.rates', 'plan.project'], level: 'read' } } }, (req) => catalogueView(db, params(req).plan));
  app.post('/api/plans/:plan/roles', { config: { access: { page: 'plan.rates', level: 'write' } } }, async (req) => {
    const input = parse(newRole, req.body);
    if (input.rate && !hasPermission(req.user.access, 'view-costs')) throw forbidden();
    return { id: await cost.createRole(db, req.user, params(req).plan, input) };
  });
  app.post('/api/plans/:plan/roles/:role/rates', { config: { access: { page: 'plan.rates', level: 'write', permission: 'view-costs' } } }, async (req) => ({ id: await cost.createRate(db, req.user, params(req).plan, params(req).role, parse(newRate, req.body)) }));
  app.post('/api/plans/:plan/teams', { config: { access: { page: 'plan.teams', level: 'write' } } }, async (req) => ({ id: await plans.createTeam(db, req.user, params(req).plan, parse(newTeam, req.body)) }));

  if (webRoot) await app.register(files, { root: webRoot, wildcard: false, maxAge: '1h' });
  app.setNotFoundHandler((req, reply) => webRoot && req.method === 'GET' && !req.url.startsWith('/api')
    ? reply.header('cache-control', 'no-cache').sendFile('index.html', { maxAge: 0 })
    : reply.status(404).send({ code: 'not-found', message: 'Not found' }));
  return app;
}
