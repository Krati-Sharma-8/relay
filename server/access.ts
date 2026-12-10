import type { Env } from './providers';

export function publicOrigin(request: Request, env: Env) {
  return env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : new URL(request.url).origin;
}

export function allowWrite(request: Request, env: Env) {
  const origin = request.headers.get('Origin');
  if (!origin) return request.headers.get('Sec-Fetch-Site') !== 'cross-site';
  if (request.headers.get('Sec-Fetch-Site') === 'cross-site') return false;
  return origin === publicOrigin(request, env);
}

export async function hostedIdentity(request: Request, env: Env) {
  if (env.AUTH_MODE !== 'site') return;
  // The hosting gateway removes client-supplied identity headers.
  const subject = request.headers.get('oai-authenticated-user-id');
  if (!subject || subject.length > 200) return;
  const hashed = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subject));
  const id = `site-${Array.from(new Uint8Array(hashed), byte => byte.toString(16).padStart(2, '0')).join('')}`;
  return { id, workspace: id, owner: true };
}
