import type { Env } from './providers';

const issuer = 'https://token.actions.githubusercontent.com';
const workflow = '.github/workflows/relay-schedules.yml@refs/heads/main';
type SigningKey = JsonWebKey & { kid?: string };
type Verification = 'verified' | 'missing token' | 'invalid token' | 'claims rejected' | 'issuer keys unavailable' | 'signing key not found' | 'signature rejected';

function decode(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}
function parse(value: string) {
  return JSON.parse(new TextDecoder().decode(decode(value))) as Record<string, unknown>;
}

async function issuerKeys(env: Pick<Env, 'SCHEDULER_JWKS'>, fetcher: typeof fetch) {
  try {
    const response = await fetcher(`${issuer}/.well-known/jwks`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (response.ok) {
      const { keys } = await response.json<{ keys: SigningKey[] }>();
      if (Array.isArray(keys)) return keys;
    }
  } catch { /* Use the configured issuer snapshot during an upstream failure. */ }
  if (env.SCHEDULER_JWKS) {
    try {
      const { keys } = JSON.parse(env.SCHEDULER_JWKS) as { keys: SigningKey[] };
      if (Array.isArray(keys)) return keys;
    } catch { /* A malformed snapshot cannot authorize a scheduler. */ }
  }
}

export async function verifySchedulerToken(token: unknown, audience: string, repositoryId: string, env: Pick<Env, 'SCHEDULER_JWKS'> = {}, fetcher = fetch): Promise<Verification> {
  if (!token) return 'missing token';
  if (typeof token !== 'string' || token.length > 10_000) return 'invalid token';
  const parts = token.split('.');
  if (parts.length !== 3) return 'invalid token';
  try {
    const [header, payload, signature] = parts;
    const { alg, kid } = parse(header);
    const claims = parse(payload);
    const now = Date.now() / 1000;
    if (alg !== 'RS256' || typeof kid !== 'string' || claims.iss !== issuer || claims.aud !== audience ||
      String(claims.repository_id) !== String(repositoryId) || claims.ref !== 'refs/heads/main' ||
      typeof claims.repository !== 'string' || claims.workflow_ref !== `${claims.repository}/${workflow}` ||
      !['schedule', 'workflow_dispatch'].includes(String(claims.event_name)) ||
      typeof claims.exp !== 'number' || claims.exp <= now || claims.exp > now + 600 ||
      typeof claims.nbf !== 'number' || claims.nbf > now + 30) return 'claims rejected';
    const keys = await issuerKeys(env, fetcher);
    if (!keys) return 'issuer keys unavailable';
    const jwk = keys.find(key => key.kid === kid && key.kty === 'RSA');
    if (!jwk) return 'signing key not found';
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode(signature), new TextEncoder().encode(`${header}.${payload}`));
    return valid ? 'verified' : 'signature rejected';
  } catch {
    return 'invalid token';
  }
}
