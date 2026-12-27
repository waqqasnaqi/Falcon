import type { KudosKind } from '@falcon/shared';

export const KIND_NAMES: Record<KudosKind, string> = { thanks: 'Thanks', kudos: 'Kudos', 'shout-out': 'Shout-out' };

/* When someone last looked at their own plot, so new thank-yous can be pointed out. Kept in this browser. */
const key = (username: string) => `falcon.garden.seen.${username}`;
export const lastSeen = (username: string): string => { try { return localStorage.getItem(key(username)) ?? ''; } catch { return ''; } };
export const markSeen = (username: string) => { try { localStorage.setItem(key(username), new Date().toISOString()); } catch { /* Then they are pointed out again next time. */ } };
