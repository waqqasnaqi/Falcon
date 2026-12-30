import cookie from '@fastify/cookie';
import type { Socket } from 'node:net';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import files from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import * as s from '@falcon/shared';
import { canAccess, hasPermission, type Session } from '@falcon/shared';
import { markFixed, type Alerts } from './alerts.ts';
import * as backup from './backup.ts';
import type { Copies } from './copies.ts';
import type { Db, Tx } from './db.ts';
import { AppError, fromDatabase, invalid, notFound, parse } from './errors.ts';
import { writeExcel, type Sheet } from './excel.ts';
import * as sheets from './exports.ts';
import { COOKIE, forbidden, guard, withoutProtectedFields, type Requirement } from './guard.ts';
import * as access from './modules/access/index.ts';
import * as cost from './modules/cost/index.ts';
import * as capacity from './modules/capacity/index.ts';
import * as kudos from './modules/kudos/index.ts';
import * as people from './modules/people/index.ts';
import * as plans from './modules/plan/index.ts';
import * as resourcing from './modules/resourcing/index.ts';
import { erasePerson, removePerson } from './removal.ts';
import { getWorkspace, saveWorkspace } from './modules/workspace/index.ts';
import { availabilityView, explainAvailability } from './views/availability.ts';
import { budgetView } from './views/budget.ts';
import { capacityView, demandView, explainCapacity, leavePage, organisationView } from './views/capacity.ts';
import { budgetBreakdown, costBreakdown, costView, explanation } from './views/cost.ts';
import { overviewView, plansView } from './views/overview.ts';
import { catalogueView, historyView, movePreview, projectView } from './views/project.ts';
import { searchView } from './views/search.ts';
import { candidates, resourcingView, workloadView } from './views/resourcing.ts';
import { capacitySettingsView, datesView, workspaceHistoryView, workspaceView } from './views/workspace.ts';

export interface Options { db: Db; copies: Copies; alerts: Alerts; setupCode: string; secureCookies: boolean; webRoot?: string; trustProxy?: boolean; logger?: boolean; signInLimit?: number }

const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function buildApp({ db, copies, alerts, setupCode, secureCookies, webRoot, trustProxy = false, logger = false, signInLimit = 30 }: Options) {
  const options: FastifyServerOptions = {
    trustProxy, bodyLimit: 256 * 1024,
    logger: logger && { redact: ['req.headers.cookie', 'req.headers.authorization'], serializers: { req: (r) => ({ method: r.method, url: r.url?.split('?')[0] }) } },
  };
  const app = Fastify(options);
  // Browsers open spare connections in advance. Node.js counts one that never carried a request as busy, and would wait
  // minutes for it before Falcon could stop. Requests that have begun are still finished.
  const spare = new Set<Socket>();
  let closing = false;
  app.server.on('connection', (socket) => { if (closing) socket.destroy(); else { spare.add(socket); socket.once('close', () => spare.delete(socket)); } });
  app.server.on('request', (req) => spare.delete(req.socket));
  app.addHook('preClose', async () => { closing = true; for (const socket of spare) socket.destroy(); });
  cost.registerCosts();
  resourcing.registerResourcing();

  await app.register(helmet, { contentSecurityPolicy: { directives: { styleSrc: ["'self'", "'unsafe-inline'"], upgradeInsecureRequests: secureCookies ? [] : null } }, hsts: secureCookies });
  await app.register(cookie);
  await app.register(rateLimit, { global: false });
  guard(app, db);
  // "This quarter" in an address becomes real dates here, once, for every page and its Excel file. Dates that were chosen win.
  app.addHook('preHandler', async (req) => {
    const query = req.query as Record<string, string | string[] | undefined>;
    if (req.method !== 'GET' || !(s.DATE_PRESETS as readonly unknown[]).includes(query.dates) || !req.user) return;
    const range = query.from || query.to ? undefined : (await datesView(db, req.user.access)).ranges.find((r) => r.key === query.dates);
    const { dates, ...rest } = query;
    req.query = range ? { ...rest, dates, from: range.from, to: range.to } : rest;
  });

  app.setErrorHandler(async (error, req, reply) => {
    const known = error instanceof AppError ? error : fromDatabase(error);
    if (known) return reply.status(known.status).headers(known.headers).send(known.body);
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    if (status === 429) return reply.status(429).send({ code: 'throttled', message: 'Too many attempts. Wait a minute and try again.' });
    if (status === 413) return reply.status(413).send({ code: 'too-large', message: 'This file is too large' });
    if (status < 500) return reply.status(status).send({ code: 'bad-request', message: 'That request could not be read' });
    req.log.error(error);
    const route = (req.routeOptions.url ?? 'an unknown address').replace(/^\/api/, ''), reading = req.method === 'GET';
    const number = await alerts.report({ kind: 'request', title: `${reading ? 'Opening' : 'Saving'} ${route} failed`, error });
    return reply.status(500).send({ code: 'failed', message: `Something went wrong${reading ? '' : ' and nothing was saved'}. Try again.${number ? ` If it keeps happening, tell an administrator about problem ${number}.` : ''}` });
  });

  const startSession = async (reply: FastifyReply, username: string, password: string) => {
    const { token, expires } = await access.signIn(db, username, password);
    reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'strict', secure: secureCookies, expires });
    return { ok: true };
  };
  const limited = { rateLimit: { max: signInLimit, timeWindow: '1 minute' } };
  const workspace = () => getWorkspace(db);
  const params = (req: FastifyRequest) => req.params as Record<'plan' | 'line' | 'id' | 'role' | 'currency' | 'name' | 'person' | 'sprint' | 'date', string>;

  const sendExcel = (reply: FastifyReply, name: string, file: Uint8Array) => reply.header('content-type', EXCEL).header('cache-control', 'no-store')
    .header('content-disposition', `attachment; filename="${name.replace(/[^\w .-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)}.xlsx"`).send(Buffer.from(file));
  /** A page and its Excel export: one permission, one set of filters, and the same hidden fields. */
  const page = <T>(path: string, access: Requirement, view: (req: FastifyRequest, everything: boolean) => Promise<T>, build: (data: T, context: sheets.ExportContext) => Sheet[]) => {
    app.get(`/api${path}`, { config: { access } }, (req) => view(req, false));
    app.get(`/api/excel${path}`, { config: { access } }, async (req, reply) => {
      const data = withoutProtectedFields(await view(req, true), req.user.access) as T;
      const { timeZone, startMonth, today } = await workspace();
      const [first, ...rest] = build(data, { filters: req.query as Record<string, string | string[]>, timeZone, startMonth, now: new Date(), username: req.user.username });
      return sendExcel(reply, `Falcon ${first!.title!.replace(':', '')} ${today}`, writeExcel([first!, ...rest]));
    });
  };

  // Session
  app.get('/healthz', async () => { await db.selectFrom('workspace_setting').select('only_row').execute(); return { ok: true }; });
  app.get('/api/session', { config: { access: { public: true } } }, async (req): Promise<Session> => {
    const token = req.cookies[COOKIE];
    const user = token ? await access.findSession(db, token) : undefined;
    if (user) return { state: 'signed-in', username: user.username, access: user.access, canBookLeave: canAccess(user.access, 'capacity.leave', 'write') && (!!user.personId || hasPermission(user.access, 'manage-others-leave')) };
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

  // Search. Anyone signed in may ask; they only find what they can open.
  app.get('/api/search', { config: { access: { signedIn: true } } }, (req) => searchView(db, parse(s.searchQuery, req.query).q, req.user.access));

  // The Kudos garden. What each person finds in it follows from the areas they can see.
  const garden = { config: { access: { garden: true as const } } };
  app.get('/api/garden', garden, (req) => kudos.gardenView(db, req.user));
  page('/kudos', { garden: true }, (req, everything) => kudos.listKudos(db, req.user, parse(s.kudosFilter, req.query), everything ? 100_000 : undefined), sheets.kudosSheets);
  app.post('/api/kudos', garden, async (req) => ({ id: await kudos.giveKudos(db, req.user, parse(s.newKudos, req.body)) }));
  app.patch('/api/kudos/:id', garden, async (req) => { await kudos.changeKudos(db, req.user, params(req).id, parse(s.kudosChange, req.body).changes); return { ok: true }; });
  app.delete('/api/kudos/:id', garden, async (req) => { await kudos.removeKudos(db, req.user, params(req).id); return { ok: true }; });

  // Users, groups and roles
  const superAdmin = { config: { access: { superAdmin: true as const } } };
  page('/users', { superAdmin: true }, async (req) => access.listUsers(db, parse(s.userFilter, req.query), (await workspace()).timeZone), sheets.userSheets);
  app.post('/api/users', superAdmin, async (req) => ({ id: await access.createUser(db, req.user, parse(s.newUser, req.body)) }));
  app.post('/api/users/groups', superAdmin, async (req) => access.changeUsersGroups(db, req.user, parse(s.usersGroupsChange, req.body)));
  app.patch('/api/users/:id', superAdmin, async (req) => { await access.changeUser(db, req.user, params(req).id, parse(s.userChange, req.body).changes); return { ok: true }; });
  app.put('/api/users/:id/area', superAdmin, async (req) => { await access.setUserArea(db, req.user, params(req).id, parse(s.userAreaChange, req.body)); return { ok: true }; });
  app.post('/api/users/:id/password', superAdmin, async (req) => { await access.resetPassword(db, req.user, params(req).id, parse(s.passwordReset, req.body).password); return { ok: true }; });
  app.post('/api/roles', superAdmin, async (req) => ({ id: await access.createRole(db, req.user, parse(s.accessRoleFields, req.body)) }));
  app.patch('/api/roles/:id', superAdmin, async (req) => { await access.updateRole(db, req.user, params(req).id, parse(s.accessRoleChange, req.body).changes); return { ok: true }; });
  app.delete('/api/roles/:id', superAdmin, async (req) => { await access.deleteRole(db, req.user, params(req).id); return { ok: true }; });
  app.post('/api/groups', superAdmin, async (req) => ({ id: await access.createGroup(db, req.user, parse(s.accessGroupFields, req.body)) }));
  app.patch('/api/groups/:id', superAdmin, async (req) => { await access.updateGroup(db, req.user, params(req).id, parse(s.accessGroupChange, req.body).changes); return { ok: true }; });
  app.delete('/api/groups/:id', superAdmin, async (req) => { await access.deleteGroup(db, req.user, params(req).id); return { ok: true }; });

  // The workspace
  app.get('/api/access', { config: { access: { signedIn: true } } }, (req) => access.ownAccess(db, req.user));
  app.get('/api/dates', { config: { access: { signedIn: true } } }, (req) => datesView(db, req.user.access));
  page('/history', { superAdmin: true }, (req, everything) => workspaceHistoryView(db, parse(s.workspaceHistoryFilter, req.query), everything ? 100_000 : undefined), sheets.workspaceHistorySheets);
  page('/settings', { superAdmin: true }, () => workspaceView(db), sheets.workspaceSheets);
  page('/problems', { superAdmin: true }, async (req) => alerts.view(parse(s.problemFilter, req.query), (await workspace()).timeZone), sheets.problemSheets);
  app.get('/api/problems/open', superAdmin, async () => ({ open: await alerts.open() }));
  app.post('/api/problems/test', superAdmin, async (req) => { await alerts.test(req.user.username).catch((e: Error) => { throw invalid(`The test did not arrive: ${e.message}`); }); return { ok: true }; });
  app.post('/api/problems/:id/fixed', superAdmin, async (req) => { await markFixed(db, req.user, Number(params(req).id) || 0); return { ok: true }; });
  // Anyone signed in may send this, so what it says is never trusted: ids go, and only the page reaches an alert.
  app.post('/api/problems', { bodyLimit: 32 * 1024, config: { access: { signedIn: true }, rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { page: at, name, message, stack } = parse(s.browserError, req.body);
    const where = at.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, ':id').replace(/[^\w/:-]/g, '').slice(0, 80);
    await alerts.report({ kind: 'browser', title: `The page ${where} stopped working for someone`, error: Object.assign(new Error(message), { name, stack }) });
    return { ok: true };
  });
  app.patch('/api/settings', superAdmin, async (req) => { await saveWorkspace(db, req.user, parse(s.workspaceChange, req.body).changes, plans.everyPlanChanged); return { ok: true }; });
  app.post('/api/worker-types', superAdmin, async (req) => ({ id: await people.createWorkerType(db, req.user, parse(s.workerTypeFields, req.body)) }));
  app.patch('/api/worker-types/:id', superAdmin, async (req) => { await people.updateWorkerType(db, req.user, params(req).id, parse(s.workerTypeChange, req.body).changes); return { ok: true }; });
  app.delete('/api/worker-types/:id', superAdmin, async (req) => { const { id } = params(req); await people.deleteWorkerType(db, req.user, id, (tx) => plans.planNeeding(tx, 'type', id)); return { ok: true }; });

  // People
  const mayUseContacts = (req: FastifyRequest, fields: object) => {
    if (s.CONTACT_FIELDS.some((f) => f in fields) && !hasPermission(req.user.access, 'view-contacts')) throw forbidden();
  };
  page('/people', { page: 'people.directory', level: 'read' }, async (req) => people.listPeople(db, parse(s.personFilter, req.query), await access.peopleWithLogin(db), (await workspace()).today), sheets.peopleSheets);
  app.get('/api/people/names', { config: { access: { page: ['people.directory', 'plan.milestones'], level: 'write' } } }, () => people.getPersonNames(db));
  app.post('/api/people', { config: { access: { page: 'people.directory', level: 'write' } } }, async (req) => { const input = parse(s.newPerson, req.body); mayUseContacts(req, input); return { id: await people.createPerson(db, req.user, input) }; });
  app.post('/api/people/capability', { bodyLimit: 2 * 1024 * 1024, config: { access: { page: 'people.directory', level: 'write' } } }, async (req) => { await people.setCapability(db, req.user, parse(s.peopleCapability, req.body)); return { ok: true }; });
  app.patch('/api/people/:id', { config: { access: { page: 'people.directory', level: 'write' } } }, async (req) => { const { changes } = parse(s.personChange, req.body); mayUseContacts(req, changes); await people.updatePerson(db, req.user, params(req).id, changes); return { ok: true }; });
  app.delete('/api/people/:id', { config: { access: { page: 'people.directory', level: 'write' } } }, async (req) => { await removePerson(db, req.user, params(req).id); return { ok: true }; });
  app.post('/api/people/:id/erase', superAdmin, async (req) => { await erasePerson(db, req.user, params(req).id); return { ok: true }; });

  // Plans
  const planPage = (level: 'read' | 'write', permission?: s.Permission) => ({ config: { access: { page: 'plan.plans' as const, level, ...(permission && { permission }) } } });
  page('/plans', { page: 'plan.plans', level: 'read' }, (req) => plansView(db, parse(s.planFilter, req.query), req.user.access), ({ plans: list }, c) => sheets.plansSheets(list, c));
  app.post('/api/plans', planPage('write'), async (req) => ({ id: await plans.createPlan(db, req.user, parse(s.newPlan, req.body), cost.prepareCosts) }));
  app.get('/api/plans/:plan', { config: { access: { page: ['plan.plans', 'plan.overview', 'plan.project', 'plan.milestones', 'plan.teams', 'plan.rates', 'plan.resourcing', 'plan.cost', 'plan.budget', 'plan.configuration', 'plan.audit'], level: 'read' } } }, (req) => plans.getPlan(db, params(req).plan));
  app.patch('/api/plans/:plan', planPage('write'), async (req) => { await plans.updatePlan(db, req.user, params(req).plan, parse(s.planChange, req.body).changes); return { ok: true }; });
  app.post('/api/plans/:plan/duplicate', planPage('write'), async (req) => ({ id: await plans.duplicatePlan(db, req.user, params(req).plan, parse(s.duplicatePlan, req.body).name) }));
  app.post('/api/plans/:plan/committed', planPage('write', 'commit-plan'), async (req) => { const { committed, confirmed } = parse(s.commitPlan, req.body); await plans.setCommitted(db, req.user, params(req).plan, committed, confirmed); return { ok: true }; });
  app.delete('/api/plans/:plan', planPage('write', 'delete-plan'), async (req) => { await plans.deletePlan(db, req.user, params(req).plan); return { ok: true }; });

  page('/plans/:plan/overview', { page: 'plan.overview', level: 'read' }, async (req, everything) => overviewView(db, params(req).plan, parse(s.overviewFilter, req.query), await workspace(), req.user.access, everything), sheets.overviewSheets);

  // Project plan
  const projectWrite = { config: { access: { page: 'plan.project' as const, level: 'write' as const } } };
  page('/plans/:plan/project', { page: 'plan.project', level: 'read' }, (req) =>
    projectView(db, params(req).plan, parse(s.lineFilter, req.query), hasPermission(req.user.access, 'view-costs')), sheets.projectSheets);
  app.get('/api/plans/:plan/lines/:line/costs', { config: { access: { page: 'plan.project', level: 'read', permission: 'view-costs' } } }, (req) =>
    explanation(db, params(req).plan, params(req).line, parse(s.lineFilter, req.query)));
  app.post('/api/plans/:plan/lines', projectWrite, async (req) => ({ id: await plans.createLine(db, req.user, params(req).plan, parse(s.newLine, req.body)) }));
  app.post('/api/plans/:plan/lines/change', projectWrite, async (req) => ({ changed: await plans.changeLines(db, req.user, params(req).plan, parse(s.bulkChange, req.body)) }));
  app.patch('/api/plans/:plan/lines/:line', projectWrite, async (req) => { await plans.updateLine(db, req.user, params(req).plan, params(req).line, parse(s.lineChange, req.body).changes); return { ok: true }; });
  app.post('/api/plans/:plan/lines/:line/move/preview', projectWrite, (req) => movePreview(db, params(req).plan, params(req).line, parse(s.lineMovePreview, req.body).to, hasPermission(req.user.access, 'view-costs')));
  app.post('/api/plans/:plan/lines/:line/move', projectWrite, async (req) => ({ moved: await plans.moveLine(db, req.user, params(req).plan, params(req).line, parse(s.lineMove, req.body)) }));
  app.post('/api/plans/:plan/lines/:line/place', projectWrite, async (req) => { await plans.placeLine(db, req.user, params(req).plan, params(req).line, parse(s.linePlace, req.body)); return { ok: true }; });
  app.post('/api/plans/:plan/lines/dates', projectWrite, async (req) => { await plans.setLineDates(db, req.user, params(req).plan, parse(s.lineDates, req.body).lines); return { ok: true }; });
  app.post('/api/plans/:plan/dependencies', projectWrite, (req) => plans.createDependency(db, req.user, params(req).plan, parse(s.newDependency, req.body)));
  app.patch('/api/plans/:plan/dependencies/:id', projectWrite, (req) => plans.updateDependency(db, req.user, params(req).plan, params(req).id, parse(s.dependencyChange, req.body).changes));
  app.delete('/api/plans/:plan/dependencies/:id', projectWrite, async (req) => { await plans.deleteDependency(db, req.user, params(req).plan, params(req).id); return { ok: true }; });
  app.post('/api/plans/:plan/lines/:line/archived', projectWrite, async (req) => { await plans.setArchived(db, req.user, params(req).plan, params(req).line, parse(s.archiveLine, req.body).archived); return { ok: true }; });
  app.post('/api/plans/:plan/lines/:line/duplicate', projectWrite, async (req) => ({ id: await plans.duplicateLine(db, req.user, params(req).plan, params(req).line) }));
  app.delete('/api/plans/:plan/lines/:line', projectWrite, async (req) => { await plans.deleteLine(db, req.user, params(req).plan, params(req).line); return { ok: true }; });
  app.post('/api/plans/:plan/lines/:line/teams', projectWrite, async (req) => ({ id: await plans.assignTeam(db, req.user, params(req).plan, params(req).line, parse(s.newLineTeam, req.body)) }));
  app.patch('/api/plans/:plan/assignments/:id', projectWrite, async (req) => { await plans.updateAssignment(db, req.user, params(req).plan, params(req).id, parse(s.lineTeamChange, req.body).changes); return { ok: true }; });
  app.delete('/api/plans/:plan/assignments/:id', projectWrite, async (req) => { await plans.unassignTeam(db, req.user, params(req).plan, params(req).id); return { ok: true }; });

  const itemWrite = { config: { access: { page: 'plan.project' as const, level: 'write' as const, permission: 'view-costs' as const } } };
  app.post('/api/plans/:plan/lines/:line/items', itemWrite, async (req) => ({ id: await cost.createCostItem(db, req.user, params(req).plan, params(req).line, parse(s.newCostItem, req.body)) }));
  app.patch('/api/plans/:plan/items/:id', itemWrite, async (req) => { await cost.updateCostItem(db, req.user, params(req).plan, params(req).id, parse(s.costItemChange, req.body).changes); return { ok: true }; });
  app.delete('/api/plans/:plan/items/:id', itemWrite, async (req) => { await cost.deleteCostItem(db, req.user, params(req).plan, params(req).id); return { ok: true }; });

  // Budget and actuals
  const budgetWrite = { config: { access: { page: 'plan.budget' as const, level: 'write' as const, permission: 'view-costs' as const } } };
  page('/plans/:plan/budget', { page: 'plan.budget', level: 'read', permission: 'view-costs' }, async (req) => budgetView(db, params(req).plan, parse(s.budgetFilter, req.query), await workspace()), sheets.budgetSheets);
  app.put('/api/plans/:plan/budget', budgetWrite, async (req) => { await cost.setBudget(db, req.user, params(req).plan, parse(s.budgetChange, req.body)); return { ok: true }; });
  app.put('/api/plans/:plan/actuals', budgetWrite, async (req) => ({ changed: await cost.recordActuals(db, req.user, params(req).plan, parse(s.actualChanges, req.body)) }));
  app.post('/api/plans/:plan/groups', budgetWrite, async (req) => ({ id: await plans.createCostGroup(db, req.user, params(req).plan, parse(s.costGroupFields, req.body)) }));
  app.patch('/api/plans/:plan/groups/:id', budgetWrite, async (req) => { await plans.updateCostGroup(db, req.user, params(req).plan, params(req).id, parse(s.costGroupChange, req.body).changes); return { ok: true }; });
  app.delete('/api/plans/:plan/groups/:id', budgetWrite, async (req) => { await plans.deleteCostGroup(db, req.user, params(req).plan, params(req).id); return { ok: true }; });

  app.get('/api/plans/:plan/budget/breakdown', { config: { access: { page: 'plan.budget', level: 'read', permission: 'view-costs' } } }, (req) => budgetBreakdown(db, params(req).plan, parse(s.budgetQuestion, req.query)));

  // Costs, split in different ways
  const costRead = { page: 'plan.cost', level: 'read', permission: 'view-costs' } as const;
  page('/plans/:plan/cost', costRead, async (req) => costView(db, params(req).plan, parse(s.costFilter, req.query), (await workspace()).startMonth), sheets.costSheets);
  app.get('/api/plans/:plan/cost/breakdown', { config: { access: costRead } }, (req) => costBreakdown(db, params(req).plan, parse(s.costQuestion, req.query)));

  // Plan settings: working days and hours
  const configurationWrite = { config: { access: { page: 'plan.configuration' as const, level: 'write' as const } } };
  page('/plans/:plan/settings', { page: 'plan.configuration', level: 'read' }, (req) => plans.planSettings(db, params(req).plan), sheets.planSettingSheets);
  app.patch('/api/plans/:plan/settings', configurationWrite, async (req) => { await plans.updateSettings(db, req.user, params(req).plan, parse(s.planSettingChange, req.body).changes); return { ok: true }; });
  app.post('/api/plans/:plan/holidays', configurationWrite, (req) => plans.addPlanHolidays(db, req.user, params(req).plan, parse(s.planHolidayLines, req.body).lines));
  app.delete('/api/plans/:plan/holidays/:date', configurationWrite, async (req) => { await plans.deletePlanHoliday(db, req.user, params(req).plan, params(req).date); return { ok: true }; });

  // Milestones
  const milestoneWrite = { config: { access: { page: 'plan.milestones' as const, level: 'write' as const } } };
  page('/plans/:plan/milestones', { page: 'plan.milestones', level: 'read' }, async (req) => plans.listMilestones(db, params(req).plan, parse(s.milestoneFilter, req.query), (await workspace()).today), sheets.milestoneSheets);
  app.post('/api/plans/:plan/milestones', milestoneWrite, async (req) => ({ id: await plans.createMilestone(db, req.user, params(req).plan, parse(s.newMilestone, req.body)) }));
  app.patch('/api/plans/:plan/milestones/:id', milestoneWrite, async (req) => { await plans.updateMilestone(db, req.user, params(req).plan, params(req).id, parse(s.milestoneChange, req.body).changes); return { ok: true }; });
  app.delete('/api/plans/:plan/milestones/:id', milestoneWrite, async (req) => { await plans.deleteMilestone(db, req.user, params(req).plan, params(req).id); return { ok: true }; });

  // Teams, roles and rates
  const seesOrganisation = (req: FastifyRequest) => canAccess(req.user.access, 'capacity.days');
  const mayLink = (req: FastifyRequest, linked: boolean) => { if (linked && !seesOrganisation(req)) throw forbidden(); };
  const roleWrite = { config: { access: { page: 'plan.rates' as const, level: 'write' as const } } };
  const rateWrite = { config: { access: { page: 'plan.rates' as const, level: 'write' as const, permission: 'view-costs' as const } } };
  const teamWrite = { config: { access: { page: 'plan.teams' as const, level: 'write' as const } } };
  page('/plans/:plan/catalogue', { page: ['plan.teams', 'plan.rates', 'plan.project'], level: 'read' }, (req) => catalogueView(db, params(req).plan, parse(s.catalogueFilter, req.query), seesOrganisation(req), hasPermission(req.user.access, 'view-costs')), sheets.teamSheets);
  app.post('/api/plans/:plan/roles', roleWrite, async (req) => {
    const input = parse(s.newRole, req.body);
    if (input.rate && !hasPermission(req.user.access, 'view-costs')) throw forbidden();
    return { id: await cost.createRole(db, req.user, params(req).plan, input) };
  });
  app.patch('/api/plans/:plan/roles/:role', roleWrite, async (req) => { await plans.updateRole(db, req.user, params(req).plan, params(req).role, parse(s.roleChange, req.body).changes); return { ok: true }; });
  app.post('/api/plans/:plan/roles/capabilities', roleWrite, async (req) => { await plans.setRoleCapabilities(db, req.user, params(req).plan, parse(s.roleCapabilities, req.body)); return { ok: true }; });
  app.delete('/api/plans/:plan/roles/:role', roleWrite, async (req) => { await plans.deleteRole(db, req.user, params(req).plan, params(req).role); return { ok: true }; });
  app.post('/api/plans/:plan/roles/:role/rates', rateWrite, async (req) => ({ id: await cost.createRate(db, req.user, params(req).plan, params(req).role, parse(s.newRate, req.body)) }));
  app.patch('/api/plans/:plan/rates/:id', rateWrite, async (req) => { await cost.updateRate(db, req.user, params(req).plan, params(req).id, parse(s.rateChange, req.body).changes); return { ok: true }; });
  app.delete('/api/plans/:plan/rates/:id', rateWrite, async (req) => { await cost.deleteRate(db, req.user, params(req).plan, params(req).id); return { ok: true }; });
  app.put('/api/plans/:plan/exchange', rateWrite, async (req) => { await cost.setExchange(db, req.user, params(req).plan, parse(s.exchangeChange, req.body)); return { ok: true }; });
  app.delete('/api/plans/:plan/exchange/:currency', rateWrite, async (req) => { await cost.deleteExchange(db, req.user, params(req).plan, params(req).currency); return { ok: true }; });
  app.post('/api/plans/:plan/teams', teamWrite, async (req) => { const input = parse(s.newTeam, req.body); mayLink(req, !!input.organisationTeamId); return { id: await plans.createTeam(db, req.user, params(req).plan, input) }; });
  app.patch('/api/plans/:plan/teams/:id', teamWrite, async (req) => { const { changes } = parse(s.teamChange, req.body); mayLink(req, 'organisationTeamId' in changes); await plans.updateTeam(db, req.user, params(req).plan, params(req).id, changes); return { ok: true }; });
  app.delete('/api/plans/:plan/teams/:id', teamWrite, async (req) => { await plans.deleteTeam(db, req.user, params(req).plan, params(req).id); return { ok: true }; });

  // Resourcing
  const staffWrite = { config: { access: { page: 'plan.resourcing' as const, level: 'write' as const } } };
  /** Employer and location belong to the directory, so only its readers may see or filter by them. */
  const seesDirectory = (req: FastifyRequest) => canAccess(req.user.access, 'people.directory');
  page('/plans/:plan/resourcing', { page: 'plan.resourcing', level: 'read' }, (req) => resourcingView(db, params(req).plan, parse(s.resourcingFilter, req.query), seesDirectory(req)), sheets.resourcingSheets);
  app.get('/api/plans/:plan/resourcing/candidates', staffWrite, (req) => candidates(db, params(req).plan, parse(s.candidateQuery, req.query)));
  app.post('/api/plans/:plan/resourcing', staffWrite, async (req) => ({ id: await resourcing.assignPerson(db, req.user, params(req).plan, parse(s.newPersonAssignment, req.body)) }));
  app.patch('/api/plans/:plan/resourcing/:id', staffWrite, async (req) => { const { changes, confirmed } = parse(s.personAssignmentChange, req.body); await resourcing.updatePersonAssignment(db, req.user, params(req).plan, params(req).id, changes, confirmed); return { ok: true }; });
  app.post('/api/plans/:plan/resourcing/:id/transfer', staffWrite, async (req) => ({ id: await resourcing.transferPerson(db, req.user, params(req).plan, params(req).id, parse(s.transfer, req.body)) }));
  app.delete('/api/plans/:plan/resourcing/:id', staffWrite, async (req) => { await resourcing.unassignPerson(db, req.user, params(req).plan, params(req).id); return { ok: true }; });
  page('/workload', { everyPage: ['people.directory', 'plan.resourcing'], level: 'read' }, async (req) => workloadView(db, parse(s.workloadFilter, req.query), (await workspace()).today), sheets.workloadSheets);

  // Leave
  const booker = async (req: FastifyRequest) => ({ actor: req.user, personId: req.user.personId, manager: hasPermission(req.user.access, 'manage-others-leave'), today: (await workspace()).today });
  const leaveWrite = { config: { access: { page: 'capacity.leave' as const, level: 'write' as const } } };
  page('/leave', { page: 'capacity.leave', level: 'read' }, async (req) => leavePage(db, parse(s.leaveFilter, req.query), await booker(req), canAccess(req.user.access, 'capacity.leave', 'write'), seesDirectory(req)), sheets.leaveSheets);
  app.post('/api/leave', leaveWrite, async (req) => ({ id: await capacity.createLeave(db, await booker(req), parse(s.newLeave, req.body)) }));
  app.patch('/api/leave/:id', leaveWrite, async (req) => { await capacity.updateLeave(db, await booker(req), params(req).id, parse(s.leaveChange, req.body).changes); return { ok: true }; });
  app.delete('/api/leave/:id', leaveWrite, async (req) => { await capacity.deleteLeave(db, await booker(req), params(req).id); return { ok: true }; });

  // Capacity
  const capacityRead = { page: 'capacity.days', level: 'read' } as const;
  page('/capacity/days', capacityRead, async (req) => capacityView(db, parse(s.capacityFilter, req.query), (await workspace()).today, seesDirectory(req)), sheets.capacitySheets);
  app.get('/api/capacity/explain', { config: { access: capacityRead } }, (req) => explainCapacity(db, parse(s.capacityQuestion, req.query), seesDirectory(req)));
  page('/capacity/demand', { everyPage: ['capacity.days', 'plan.project'], level: 'read' }, async (req) => demandView(db, parse(s.demandFilter, req.query), (await workspace()).today), sheets.demandSheets);

  // Shows who works on which plan, so it needs what Resourcing needs.
  const availabilityRead = { everyPage: ['capacity.days', 'plan.resourcing'], level: 'read' } satisfies Requirement;
  page('/capacity/availability', availabilityRead, async (req, everything) => availabilityView(db, parse(s.availabilityFilter, req.query), (await workspace()).today, seesDirectory(req), everything), sheets.availabilitySheets);
  app.get('/api/capacity/availability/explain', { config: { access: availabilityRead } }, async (req) => explainAvailability(db, parse(s.availabilityQuestion, req.query), (await workspace()).today, seesDirectory(req)));

  // PIs and sprints
  const piWrite = (permission?: s.Permission) => ({ config: { access: { page: 'capacity.pi' as const, level: 'write' as const, ...(permission && { permission }) } } });
  page('/capacity/pis', { page: 'capacity.pi', level: 'read' }, () => capacity.pisView(db), sheets.piSheets);
  app.post('/api/capacity/pis', piWrite(), async (req) => ({ id: await capacity.createPi(db, req.user, parse(s.newPi, req.body)) }));
  app.patch('/api/capacity/pis/:id', piWrite(), async (req) => { const { changes, confirmed } = parse(s.piChange, req.body); await capacity.updatePi(db, req.user, params(req).id, changes, confirmed); return { ok: true }; });
  app.post('/api/capacity/pis/:id/reset', piWrite(), async (req) => { await capacity.resetSprints(db, req.user, params(req).id, parse(s.piReset, req.body ?? {}).confirmed); return { ok: true }; });
  app.post('/api/capacity/pis/:id/status', piWrite('manage-pi'), async (req) => { await capacity.setPiStatus(db, req.user, params(req).id, parse(s.piStatus, req.body).status); return { ok: true }; });
  app.delete('/api/capacity/pis/:id', piWrite(), async (req) => { await capacity.deletePi(db, req.user, params(req).id); return { ok: true }; });
  app.patch('/api/capacity/pis/:id/sprints/:sprint/people/:person', piWrite('override-capacity'), async (req) => { const { changes, reason } = parse(s.overrideChange, req.body); const { id, sprint, person } = params(req); await capacity.setOverride(db, req.user, id, sprint, person, changes, reason); return { ok: true }; });

  // Organisation and capacity settings
  const setupWrite = { config: { access: { page: 'capacity.setup' as const, level: 'write' as const } } };
  page('/organisation', { page: 'capacity.setup', level: 'read' }, async (req) => organisationView(db, parse(s.organisationFilter, req.query), (await workspace()).today, seesDirectory(req)), sheets.organisationSheets);
  app.post('/api/organisation/units', setupWrite, async (req) => ({ id: await people.createUnit(db, req.user, parse(s.newUnit, req.body)) }));
  app.patch('/api/organisation/units/:id', setupWrite, async (req) => { await people.updateUnit(db, req.user, params(req).id, parse(s.unitChange, req.body).changes); return { ok: true }; });
  app.delete('/api/organisation/units/:id', setupWrite, async (req) => { const { id } = params(req); await people.deleteUnit(db, req.user, id, async (tx) => (await plans.teamUsing(tx, id)) ?? capacity.closedPiUsing(tx, id)); return { ok: true }; });
  /** Carries what each person was shown with, which is a lot of text for a whole department. */
  const manyPeople = { ...setupWrite, bodyLimit: 2 * 1024 * 1024 };
  app.post('/api/organisation/placements', manyPeople, async (req) => { await people.placePeople(db, req.user, parse(s.placement, req.body)); return { ok: true }; });
  app.delete('/api/organisation/placements/:person/:date', setupWrite, async (req) => { await people.removePlacement(db, req.user, params(req).person, params(req).date); return { ok: true }; });
  app.post('/api/organisation/included', setupWrite, async (req) => { const { personIds, included } = parse(s.inCapacity, req.body); await people.includePeople(db, req.user, personIds, included); return { ok: true }; });
  /** Plans that follow a calendar cost something else when it changes. */
  const calendarChanged = (req: FastifyRequest) => (tx: Tx, countryId: string | null, what: string) => plans.calendarChanged(tx, req.user, countryId, what);
  page('/capacity/settings', { page: 'capacity.setup', level: 'read' }, () => capacitySettingsView(db), sheets.settingSheets);
  app.patch('/api/capacity/settings', setupWrite, async (req) => { await capacity.saveSettings(db, req.user, parse(s.settingChange, req.body).changes, calendarChanged(req)); return { ok: true }; });
  app.post('/api/capacity/holidays', setupWrite, (req) => capacity.addHolidays(db, req.user, parse(s.holidayLines, req.body), calendarChanged(req)));
  app.delete('/api/capacity/holidays/:id', setupWrite, async (req) => { await capacity.deleteHoliday(db, req.user, params(req).id, calendarChanged(req)); return { ok: true }; });
  app.post('/api/capacity/countries', setupWrite, async (req) => {
    const { copyFrom, ...country } = parse(s.newCountry, req.body);
    return { id: await people.createCountry(db, req.user, country, async (tx, id) => { if (copyFrom) await capacity.copyHolidays(tx, copyFrom === 'standard' ? null : copyFrom, id); }) };
  });
  app.patch('/api/capacity/countries/:id', setupWrite, async (req) => { await people.updateCountry(db, req.user, params(req).id, parse(s.countryChange, req.body).changes, calendarChanged(req)); return { ok: true }; });
  app.delete('/api/capacity/countries/:id', setupWrite, async (req) => { const { id } = params(req); await people.deleteCountry(db, req.user, id, (tx) => plans.planNeeding(tx, 'country', id)); return { ok: true }; });
  app.post('/api/organisation/country', manyPeople, async (req) => { const { people: shown, countryId } = parse(s.inCountryFields, req.body); await people.setCountry(db, req.user, shown, countryId); return { ok: true }; });
  app.post('/api/capacity/capabilities', setupWrite, async (req) => ({ id: await people.createCapability(db, req.user, parse(s.newCapability, req.body)) }));
  app.patch('/api/capacity/capabilities/:id', setupWrite, async (req) => { await people.updateCapability(db, req.user, params(req).id, parse(s.capabilityChange, req.body).changes); return { ok: true }; });
  app.delete('/api/capacity/capabilities/:id', setupWrite, async (req) => { const { id } = params(req); await people.deleteCapability(db, req.user, id, (tx) => plans.planNeeding(tx, 'capability', id)); return { ok: true }; });
  app.post('/api/capacity/leave-types', setupWrite, async (req) => ({ id: await capacity.createLeaveType(db, req.user, parse(s.leaveTypeFields, req.body)) }));
  app.patch('/api/capacity/leave-types/:id', setupWrite, async (req) => { await capacity.updateLeaveType(db, req.user, params(req).id, parse(s.leaveTypeChange, req.body).changes); return { ok: true }; });
  app.delete('/api/capacity/leave-types/:id', setupWrite, async (req) => { await capacity.deleteLeaveType(db, req.user, params(req).id); return { ok: true }; });

  // Versions and history
  page('/plans/:plan/history', { page: 'plan.audit', level: 'read' }, async (req, everything) => historyView(db, params(req).plan, parse(s.historyFilter, req.query), (await workspace()).timeZone, everything ? 100_000 : undefined), sheets.historySheets);
  app.post('/api/plans/:plan/versions', { config: { access: { page: 'plan.audit', level: 'write' } } }, async (req) => ({ id: await plans.saveVersion(db, req.user, params(req).plan, parse(s.newVersion, req.body).name) }));
  app.post('/api/plans/:plan/versions/:id/restore', { config: { access: { page: 'plan.audit', level: 'write', permission: 'delete-plan' } } }, async (req) => { await plans.restoreVersion(db, req.user, params(req).plan, params(req).id, parse(s.restorePlan, req.body ?? {}).confirmed); return { ok: true }; });

  // Backup
  app.addContentTypeParser(EXCEL, { parseAs: 'buffer', bodyLimit: 60 * 1024 * 1024 }, (_req, body, done) => done(null, body));
  const upload = (req: FastifyRequest) => { if (!Buffer.isBuffer(req.body)) throw invalid('Choose an Excel file (.xlsx)'); return backup.fromExcel(db, req.body); };
  const copy = (req: FastifyRequest) => { const path = copies.find(params(req).name); if (!path) throw notFound('copy'); return backup.fromCopy(path, copies.list().find((c) => c.name === params(req).name)!.at); };
  app.get('/api/backup', superAdmin, async (): Promise<s.BackupView> => ({ copies: copies.list(), folder: copies.folder }));
  app.get('/api/backup/file', superAdmin, async (req, reply) => sendExcel(reply, `Falcon backup ${new Date().toISOString().slice(0, 16).replace(':', '-')}`, await backup.backupFile(db, req.user)));
  app.post('/api/backup/copies', superAdmin, async () => { await copies.save('manual'); return { ok: true }; });
  app.post('/api/backup/check', { ...superAdmin, bodyLimit: 60 * 1024 * 1024 }, async (req) => backup.rehearse(db, req.user, await upload(req)));
  app.post('/api/backup/restore', { ...superAdmin, bodyLimit: 60 * 1024 * 1024 }, async (req) => backup.restore(db, req.user, copies, await upload(req)));
  app.post('/api/backup/copies/:name/check', superAdmin, async (req) => backup.rehearse(db, req.user, copy(req)));
  app.post('/api/backup/copies/:name/restore', superAdmin, async (req) => backup.restore(db, req.user, copies, copy(req)));

  // The start page names the files of one version, so it is asked for anew each time. Otherwise it could ask for files that an upgrade has replaced.
  if (webRoot) await app.register(files, { root: webRoot, wildcard: false, maxAge: '1h', preCompressed: true, setHeaders: (reply, path) => { if (path.endsWith('index.html')) reply.header('cache-control', 'no-cache'); } });
  app.setNotFoundHandler((req, reply) => webRoot && req.method === 'GET' && !/^\/(api|assets\/)/.test(req.url)
    ? reply.sendFile('index.html')
    : reply.status(404).send({ code: 'not-found', message: 'Not found' }));
  return app;
}
