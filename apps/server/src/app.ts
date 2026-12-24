import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import files from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import * as s from '@falcon/shared';
import { hasPermission, type Session } from '@falcon/shared';
import type { Db } from './db.ts';
import { AppError, fromDatabase, parse } from './errors.ts';
import { COOKIE, forbidden, guard } from './guard.ts';
import * as access from './modules/access/index.ts';
import * as cost from './modules/cost/index.ts';
import * as people from './modules/people/index.ts';
import * as plans from './modules/plan/index.ts';
import { catalogueView, explanation, historyView, projectView } from './views/project.ts';

export interface Options { db: Db; setupCode: string; secureCookies: boolean; webRoot?: string; trustProxy?: boolean; logger?: boolean; signInLimit?: number }

export async function buildApp({ db, setupCode, secureCookies, webRoot, trustProxy = false, logger = false, signInLimit = 30 }: Options) {
  const options: FastifyServerOptions = {
    trustProxy, bodyLimit: 256 * 1024,
    logger: logger && { redact: ['req.headers.cookie', 'req.headers.authorization'], serializers: { req: (r) => ({ method: r.method, url: r.url?.split('?')[0] }) } },
  };
  const app = Fastify(options);
  cost.registerCosts();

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
  /** The workspace's own date, which decides what is overdue. */
  const workspace = async () => {
    const { time_zone: timeZone } = await db.selectFrom('workspace_setting').select('time_zone').executeTakeFirstOrThrow();
    return { timeZone, today: new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) };
  };
  const params = (req: FastifyRequest) => req.params as Record<'plan' | 'line' | 'id' | 'role' | 'currency', string>;

  // Session
  app.get('/healthz', async () => { await db.selectFrom('workspace_setting').select('only_row').execute(); return { ok: true }; });
  app.get('/api/session', { config: { access: { public: true } } }, async (req): Promise<Session> => {
    const token = req.cookies[COOKIE];
    const user = token ? await access.findSession(db, token) : undefined;
    if (user) return { state: 'signed-in', username: user.username, access: user.access };
    return { state: (await access.needsSetup(db)) ? 'setup' : 'signed-out' };
  });
  app.post('/api/setup', { config: { access: { public: true }, ...limited } }, async (req, reply) => {
    const input = parse(s.setupInput, req.body);
    const year = new Date().getFullYear();
    await access.setUp(db, setupCode, input, (tx, actor) => plans.insertPlan(tx, actor, { name: 'My first plan', currency: 'AED', startDate: `${year}-01-01`, endDate: `${year}-12-31` }, cost.prepareCosts));
    return startSession(reply, input.username, input.password);
  });
  app.post('/api/sign-in', { config: { access: { public: true }, ...limited } }, async (req, reply) => {
    const { username, password } = parse(s.credentials, req.body);
    return startSession(reply, username, password);
  });
  app.post('/api/sign-out', { config: { access: { signedIn: true } } }, async (req, reply) => {
    await access.signOut(db, req.cookies[COOKIE]!);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });
  app.post('/api/password', { config: { access: { signedIn: true }, ...limited } }, async (req) => {
    const { current, next } = parse(s.passwordChange, req.body);
    await access.changePassword(db, req.user, req.cookies[COOKIE]!, current, next);
    return { ok: true };
  });

  // Users
  app.get('/api/users', { config: { access: { superAdmin: true } } }, () => access.listUsers(db));
  app.post('/api/users', { config: { access: { superAdmin: true } } }, async (req) => ({ id: await access.createUser(db, req.user, parse(s.newUser, req.body)) }));
  app.patch('/api/users/:id', { config: { access: { superAdmin: true } } }, async (req) => { await access.changeUser(db, req.user, params(req).id, parse(s.userChange, req.body)); return { ok: true }; });

  // People
  const mayUseContacts = (req: FastifyRequest, fields: object) => {
    if (s.CONTACT_FIELDS.some((f) => f in fields) && !hasPermission(req.user.access, 'view-contacts')) throw forbidden();
  };
  app.get('/api/people', { config: { access: { page: 'people.directory', level: 'read' } } }, async (req) => people.listPeople(db, parse(s.personFilter, req.query), await access.peopleWithLogin(db)));
  app.get('/api/people/names', { config: { access: { page: ['people.directory', 'plan.milestones'], level: 'write' } } }, () => people.getPersonNames(db));
  app.post('/api/people', { config: { access: { page: 'people.directory', level: 'write' } } }, async (req) => { const input = parse(s.newPerson, req.body); mayUseContacts(req, input); return { id: await people.createPerson(db, req.user, input) }; });
  app.patch('/api/people/:id', { config: { access: { page: 'people.directory', level: 'write' } } }, async (req) => { const { changes } = parse(s.personChange, req.body); mayUseContacts(req, changes); await people.updatePerson(db, req.user, params(req).id, changes); return { ok: true }; });

  // Plans
  const planPage = (level: 'read' | 'write', permission?: s.Permission) => ({ config: { access: { page: 'plan.plans' as const, level, ...(permission && { permission }) } } });
  app.get('/api/plans', planPage('read'), (req) => plans.listPlans(db, parse(s.planFilter, req.query)));
  app.post('/api/plans', planPage('write'), async (req) => ({ id: await plans.createPlan(db, req.user, parse(s.newPlan, req.body), cost.prepareCosts) }));
  app.get('/api/plans/:plan', { config: { access: { page: ['plan.plans', 'plan.project', 'plan.milestones', 'plan.teams', 'plan.rates', 'plan.audit'], level: 'read' } } }, (req) => plans.getPlan(db, params(req).plan));
  app.patch('/api/plans/:plan', planPage('write'), async (req) => { await plans.updatePlan(db, req.user, params(req).plan, parse(s.planChange, req.body).changes); return { ok: true }; });
  app.post('/api/plans/:plan/duplicate', planPage('write'), async (req) => ({ id: await plans.duplicatePlan(db, req.user, params(req).plan, parse(s.duplicatePlan, req.body).name) }));
  app.post('/api/plans/:plan/committed', planPage('write', 'commit-plan'), async (req) => { await plans.setCommitted(db, req.user, params(req).plan, parse(s.commitPlan, req.body).committed); return { ok: true }; });
  app.delete('/api/plans/:plan', planPage('write', 'delete-plan'), async (req) => { await plans.deletePlan(db, req.user, params(req).plan); return { ok: true }; });

  // Project plan
  const projectWrite = { config: { access: { page: 'plan.project' as const, level: 'write' as const } } };
  app.get('/api/plans/:plan/project', { config: { access: { page: 'plan.project', level: 'read' } } }, (req) =>
    projectView(db, params(req).plan, parse(s.lineFilter, req.query), hasPermission(req.user.access, 'view-costs')));
  app.get('/api/plans/:plan/lines/:line/costs', { config: { access: { page: 'plan.project', level: 'read', permission: 'view-costs' } } }, (req) =>
    explanation(db, params(req).plan, params(req).line, parse(s.lineFilter, req.query)));
  app.post('/api/plans/:plan/lines', projectWrite, async (req) => ({ id: await plans.createLine(db, req.user, params(req).plan, parse(s.newLine, req.body)) }));
  app.post('/api/plans/:plan/lines/dates', projectWrite, async (req) => ({ changed: await plans.changeDates(db, req.user, params(req).plan, parse(s.bulkDates, req.body)) }));
  app.patch('/api/plans/:plan/lines/:line', projectWrite, async (req) => { await plans.updateLine(db, req.user, params(req).plan, params(req).line, parse(s.lineChange, req.body).changes); return { ok: true }; });
  app.post('/api/plans/:plan/lines/:line/archived', projectWrite, async (req) => { await plans.setArchived(db, req.user, params(req).plan, params(req).line, parse(s.archiveLine, req.body).archived); return { ok: true }; });
  app.post('/api/plans/:plan/lines/:line/duplicate', projectWrite, async (req) => ({ id: await plans.duplicateLine(db, req.user, params(req).plan, params(req).line) }));
  app.delete('/api/plans/:plan/lines/:line', projectWrite, async (req) => { await plans.deleteLine(db, req.user, params(req).plan, params(req).line); return { ok: true }; });
  app.post('/api/plans/:plan/lines/:line/teams', projectWrite, async (req) => ({ id: await plans.assignTeam(db, req.user, params(req).plan, params(req).line, parse(s.newLineTeam, req.body)) }));
  app.patch('/api/plans/:plan/assignments/:id', projectWrite, async (req) => { await plans.updateAssignment(db, req.user, params(req).plan, params(req).id, parse(s.lineTeamChange, req.body)); return { ok: true }; });
  app.delete('/api/plans/:plan/assignments/:id', projectWrite, async (req) => { await plans.unassignTeam(db, req.user, params(req).plan, params(req).id); return { ok: true }; });

  // Milestones
  const milestoneWrite = { config: { access: { page: 'plan.milestones' as const, level: 'write' as const } } };
  app.get('/api/plans/:plan/milestones', { config: { access: { page: 'plan.milestones', level: 'read' } } }, async (req) => plans.listMilestones(db, params(req).plan, parse(s.milestoneFilter, req.query), (await workspace()).today));
  app.post('/api/plans/:plan/milestones', milestoneWrite, async (req) => ({ id: await plans.createMilestone(db, req.user, params(req).plan, parse(s.newMilestone, req.body)) }));
  app.patch('/api/plans/:plan/milestones/:id', milestoneWrite, async (req) => { await plans.updateMilestone(db, req.user, params(req).plan, params(req).id, parse(s.milestoneChange, req.body).changes); return { ok: true }; });
  app.delete('/api/plans/:plan/milestones/:id', milestoneWrite, async (req) => { await plans.deleteMilestone(db, req.user, params(req).plan, params(req).id); return { ok: true }; });

  // Teams, roles and rates
  const roleWrite = { config: { access: { page: 'plan.rates' as const, level: 'write' as const } } };
  const rateWrite = { config: { access: { page: 'plan.rates' as const, level: 'write' as const, permission: 'view-costs' as const } } };
  const teamWrite = { config: { access: { page: 'plan.teams' as const, level: 'write' as const } } };
  app.get('/api/plans/:plan/catalogue', { config: { access: { page: ['plan.teams', 'plan.rates', 'plan.project'], level: 'read' } } }, (req) => catalogueView(db, params(req).plan));
  app.post('/api/plans/:plan/roles', roleWrite, async (req) => {
    const input = parse(s.newRole, req.body);
    if (input.rate && !hasPermission(req.user.access, 'view-costs')) throw forbidden();
    return { id: await cost.createRole(db, req.user, params(req).plan, input) };
  });
  app.patch('/api/plans/:plan/roles/:role', roleWrite, async (req) => { await plans.updateRole(db, req.user, params(req).plan, params(req).role, parse(s.roleChange, req.body).changes); return { ok: true }; });
  app.delete('/api/plans/:plan/roles/:role', roleWrite, async (req) => { await plans.deleteRole(db, req.user, params(req).plan, params(req).role); return { ok: true }; });
  app.post('/api/plans/:plan/roles/:role/rates', rateWrite, async (req) => ({ id: await cost.createRate(db, req.user, params(req).plan, params(req).role, parse(s.newRate, req.body)) }));
  app.patch('/api/plans/:plan/rates/:id', rateWrite, async (req) => { await cost.updateRate(db, req.user, params(req).plan, params(req).id, parse(s.rateChange, req.body).changes); return { ok: true }; });
  app.delete('/api/plans/:plan/rates/:id', rateWrite, async (req) => { await cost.deleteRate(db, req.user, params(req).plan, params(req).id); return { ok: true }; });
  app.put('/api/plans/:plan/exchange', rateWrite, async (req) => { await cost.setExchange(db, req.user, params(req).plan, parse(s.exchangeRate, req.body)); return { ok: true }; });
  app.delete('/api/plans/:plan/exchange/:currency', rateWrite, async (req) => { await cost.deleteExchange(db, req.user, params(req).plan, params(req).currency); return { ok: true }; });
  app.post('/api/plans/:plan/teams', teamWrite, async (req) => ({ id: await plans.createTeam(db, req.user, params(req).plan, parse(s.newTeam, req.body)) }));
  app.patch('/api/plans/:plan/teams/:id', teamWrite, async (req) => { await plans.updateTeam(db, req.user, params(req).plan, params(req).id, parse(s.teamChange, req.body).changes); return { ok: true }; });
  app.delete('/api/plans/:plan/teams/:id', teamWrite, async (req) => { await plans.deleteTeam(db, req.user, params(req).plan, params(req).id); return { ok: true }; });

  // Versions and history
  app.get('/api/plans/:plan/history', { config: { access: { page: 'plan.audit', level: 'read' } } }, async (req) => historyView(db, params(req).plan, parse(s.historyFilter, req.query), (await workspace()).timeZone));
  app.post('/api/plans/:plan/versions', { config: { access: { page: 'plan.audit', level: 'write' } } }, async (req) => ({ id: await plans.saveVersion(db, req.user, params(req).plan, parse(s.newVersion, req.body).name) }));
  app.post('/api/plans/:plan/versions/:id/restore', { config: { access: { page: 'plan.audit', level: 'write', permission: 'delete-plan' } } }, async (req) => { await plans.restoreVersion(db, req.user, params(req).plan, params(req).id); return { ok: true }; });

  if (webRoot) await app.register(files, { root: webRoot, wildcard: false, maxAge: '1h' });
  app.setNotFoundHandler((req, reply) => webRoot && req.method === 'GET' && !req.url.startsWith('/api')
    ? reply.header('cache-control', 'no-cache').sendFile('index.html', { maxAge: 0 })
    : reply.status(404).send({ code: 'not-found', message: 'Not found' }));
  return app;
}
