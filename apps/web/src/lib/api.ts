import type { ApiResponse, PageMeta } from '@talentflow/shared-types';
import { store } from '@/app/store';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}
export interface Page<T> {
  items: T[];
  meta: PageMeta;
}
type TokenSource = () => Promise<string | null>;
let getToken: TokenSource = async () => null;
let onExpired = () => {};
/** The auth provider plugs itself in here, so the API client does not care which one is active. */
export function configureApi(o: { getToken: TokenSource; onExpired: () => void }) {
  ({ getToken, onExpired } = o);
}
export async function authHeaders(): Promise<Record<string, string>> {
  const token = await getToken();
  const org = store.getState().ui.organizationId;
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(org ? { 'X-Organization-Id': org } : {}) };
}
async function send(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  const auth = await authHeaders();
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers: { ...auth, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'Cannot reach the server. Check your connection and try again.');
  }
  if (res.ok) return res;
  if (res.status === 401 && auth.Authorization) onExpired();
  const failure = (await res.json().catch(() => null)) as ApiResponse<never> | null;
  if (failure && !failure.success)
    throw new ApiError(res.status, failure.error.code, failure.error.message, failure.error.details);
  throw new ApiError(res.status, 'UNAVAILABLE', 'The server is not responding. Try again shortly.');
}
async function json<T>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<T> {
  const res = await send(method, path, body, headers);
  if (res.status === 204) return undefined as T;
  return ((await res.json()) as { data: T }).data;
}
export const api = {
  get: <T>(path: string) => json<T>('GET', path),
  async page<T>(path: string): Promise<Page<T>> {
    const r = (await (await send('GET', path)).json()) as { data: T[]; meta: PageMeta };
    return { items: r.data, meta: r.meta };
  },
  post: <T = void>(path: string, body: unknown = {}, headers?: Record<string, string>) =>
    json<T>('POST', path, body, headers),
  put: <T = void>(path: string, body: unknown = {}) => json<T>('PUT', path, body),
  patch: <T = void>(path: string, body: unknown = {}) => json<T>('PATCH', path, body),
  delete: <T = void>(path: string) => json<T>('DELETE', path),
  /** Fetch a protected file with the session token, then hand it to the browser to save. */
  async download(path: string): Promise<void> {
    const res = await send('GET', path);
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'download';
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
};
export function query(params: Record<string, string | number | boolean | string[] | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    const value = Array.isArray(v) ? v.join(',') : v;
    if (value !== undefined && value !== null && value !== '') q.set(k, String(value));
  }
  const s = q.toString();
  return s ? `?${s}` : '';
}
export const errorMessage = (e: unknown): string =>
  e instanceof Error ? e.message : 'Something went wrong. Try again.';
