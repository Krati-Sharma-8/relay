export async function api<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method, credentials: 'same-origin', headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) throw new Error(result?.error ?? (response.status >= 500 ? 'Relay is temporarily unavailable. Please try again.' : 'Relay could not complete the request.'));
  return result as T;
}
export interface Viewer {
  owner: boolean; mode: string; fixtureOwner: boolean; remaining: number | null; scope: string; auth: 'local' | 'site'; scheduled: boolean;
}
export interface Published {
  graph: import('./graph').Graph; version: number; created: number;
}
