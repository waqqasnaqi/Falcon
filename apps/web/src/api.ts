import { QueryClient } from '@tanstack/react-query';
import type { ApiError } from '@falcon/shared';

export class ApiFailure extends Error {
  constructor(readonly status: number, readonly body: ApiError) { super(body.message); }
}
export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) });
  } catch {
    throw new ApiFailure(0, { code: 'offline', message: 'Falcon could not be reached. Check your connection and try again.' });
  }
  const data = await response.json().catch(() => undefined);
  if (response.ok) return data as T;
  if (response.status === 401 && data?.code === 'signed-out') void queryClient.invalidateQueries({ queryKey: ['session'] });
  throw new ApiFailure(response.status, data ?? { code: 'failed', message: 'Falcon is not responding properly. Try again shortly.' });
}
export const get = <T>(path: string) => api<T>('GET', path);
export const refresh = () => queryClient.invalidateQueries();
/** Builds a query string from the filters that are set. */
export const toQuery = (filter: object) => new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]).toString();
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 10_000, retry: (n, e) => n < 2 && (!(e instanceof ApiFailure) || e.status === 0 || e.status >= 500) } },
});
