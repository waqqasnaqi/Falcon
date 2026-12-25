import { api, ApiFailure } from './api.ts';

const told = new Set<string>();
/** Tells the server that a page broke, so someone hears of it. Failed requests are left out: the server already knows. */
export function reportError(error: unknown): void {
  if (!(error instanceof Error) || error instanceof ApiFailure) return;
  // Browser extensions run in the page too, and their mistakes are not ours.
  if (!error.stack?.includes(location.origin)) return;
  const same = `${location.pathname} ${error.message}`;
  if (told.has(same) || told.size >= 20) return;
  told.add(same);
  void api('POST', '/problems', { page: location.pathname.slice(0, 200), name: error.name.slice(0, 60), message: error.message.slice(0, 500), stack: error.stack.slice(0, 4000) }).catch(() => { /* Signed out or offline. There is nobody to tell. */ });
}
export function watchForErrors(): void {
  addEventListener('error', (e) => reportError(e.error));
  addEventListener('unhandledrejection', (e) => reportError(e.reason));
}
