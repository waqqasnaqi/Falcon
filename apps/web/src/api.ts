import { QueryClient } from '@tanstack/react-query';
import type { ApiError } from '@falcon/shared';

export class ApiFailure extends Error {
  constructor(readonly status: number, readonly body: ApiError) { super(body.message); }
}
const EXCEL = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, ...(body instanceof File ? { body, headers: { 'content-type': EXCEL } } : body !== undefined && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) });
  } catch {
    throw new ApiFailure(0, { code: 'offline', message: 'Falcon could not be reached. Check your connection and try again.' });
  }
  const data = await response.json().catch(() => undefined);
  if (response.ok) return data as T;
  if (response.status === 401 && data?.code === 'signed-out') void queryClient.invalidateQueries({ queryKey: ['session'] });
  throw new ApiFailure(response.status, data ?? { code: 'failed', message: 'Falcon is not responding properly. Try again shortly.' });
}
/** Fetched rather than linked, so a failure is explained instead of being saved as a file. */
export async function download(path: string): Promise<void> {
  const response = await fetch(`/api${path}`).catch(() => { throw new ApiFailure(0, { code: 'offline', message: 'Falcon could not be reached. Check your connection and try again.' }); });
  if (!response.ok) throw new ApiFailure(response.status, (await response.json().catch(() => undefined)) ?? { code: 'failed', message: 'The file could not be made. Try again shortly.' });
  const url = URL.createObjectURL(await response.blob());
  Object.assign(document.createElement('a'), { href: url, download: /filename="(.+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'Falcon.xlsx' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const get = <T>(path: string) => api<T>('GET', path);
export const refresh = () => queryClient.invalidateQueries();
/** Builds a query string from the filters that are set. */
export const toQuery = (filter: object) => new URLSearchParams(Object.entries(filter).flatMap(([k, v]) => [v].flat().filter(Boolean).map((x): [string, string] => [k, String(x)]))).toString();
/** The opposite: a key given more than once becomes a list. */
export function fromQuery(query: string): Record<string, string | string[]> {
  const params = new URLSearchParams(query);
  return Object.fromEntries([...new Set(params.keys())].map((k) => { const all = params.getAll(k); return [k, all.length > 1 ? all : all[0]!]; }));
}
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 10_000, retry: (n, e) => n < 2 && (!(e instanceof ApiFailure) || e.status === 0 || e.status >= 500) } },
});
