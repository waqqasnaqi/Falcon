import type { FastifyInstance } from 'fastify';
import { canAccess, hasPermission, seesGarden, type Access, type Page, type Permission } from '@falcon/shared';
import type { Db } from './db.ts';
import { AppError } from './errors.ts';
import { findSession, type SignedInUser } from './modules/access/index.ts';

/** What a route requires. A route that declares nothing stops the server from starting. */
export type Requirement =
  | { public: true }
  | { signedIn: true }
  | { superAdmin: true }
  | { garden: true }
  | ({ level: 'read' | 'write'; permission?: Permission } & (
    /** Any one of these pages is enough. */
    | { page: Page | Page[] }
    /** Every one of these pages is needed. */
    | { everyPage: [Page, Page, ...Page[]] }));

declare module 'fastify' {
  interface FastifyContextConfig { access?: Requirement }
  interface FastifyRequest { user: SignedInUser }
}

/** Fields removed from every response unless the user holds the permission. Name money fields accordingly. */
export const PROTECTED_FIELDS: Record<string, Permission> = { cost: 'view-costs', costs: 'view-costs', costItems: 'view-costs', rates: 'view-costs', contact: 'view-contacts' };

export function withoutProtectedFields(value: unknown, access: Access | undefined): unknown {
  if (Array.isArray(value)) return value.map((v) => withoutProtectedFields(v, access));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !PROTECTED_FIELDS[key] || (access && hasPermission(access, PROTECTED_FIELDS[key])))
    .map(([key, v]) => [key, withoutProtectedFields(v, access)]));
}

export const COOKIE = 'falcon_session';
export const forbidden = () => new AppError(403, { code: 'forbidden', message: 'You do not have access to this' });

export function guard(app: FastifyInstance, db: Db): void {
  app.addHook('onRoute', (route) => {
    if (route.url.startsWith('/api') && !route.config?.access) throw new Error(`${String(route.method)} ${route.url} does not declare who may use it`);
  });

  app.addHook('onRequest', async (req) => {
    const needs = req.routeOptions.config.access;
    if (!req.url.startsWith('/api')) return;
    // Browsers always send Origin on cross-site writes, so a mismatch is another site using our cookie.
    if (!['GET', 'HEAD'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin && URL.parse(origin)?.host !== req.host) throw forbidden();
      if (req.headers['sec-fetch-site'] === 'cross-site') throw forbidden();
    }
    if (needs && 'public' in needs) return;

    const token = req.cookies[COOKIE];
    const user = token ? await findSession(db, token) : undefined;
    if (!user) throw new AppError(401, { code: 'signed-out', message: 'Sign in to continue' });
    req.user = user;
    if (!needs) throw new AppError(404, { code: 'not-found', message: 'Not found' });
    if ('signedIn' in needs) return;
    if ('superAdmin' in needs) { if (!user.access.superAdmin) throw forbidden(); return; }
    if ('garden' in needs) { if (!seesGarden(user.access)) throw forbidden(); return; }
    const may = (p: Page) => canAccess(user.access, p, needs.level);
    if (!('everyPage' in needs ? needs.everyPage.every(may) : [needs.page].flat().some(may))) throw forbidden();
    if (needs.permission && !hasPermission(user.access, needs.permission)) throw forbidden();
  });

  app.addHook('preSerialization', async (req, _reply, payload) =>
    req.url.startsWith('/api') ? withoutProtectedFields(payload, req.user?.access) : payload);
}
