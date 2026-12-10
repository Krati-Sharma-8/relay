const issuer = 'https://token.actions.githubusercontent.com';
const workflow = '.github/workflows/relay-schedules.yml@refs/heads/main';

function decode(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}
function parse(value: string) {
  return JSON.parse(new TextDecoder().decode(decode(value))) as Record<string, unknown>;
}

export async function schedulerAuthorized(request: Request, audience: string, repositoryId: string, fetcher = fetch) {
  const token = request.headers.get('X-Relay-Scheduler-Token');
  if (!token || token.length > 10_000) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const [header, payload, signature] = parts;
    const { alg, kid } = parse(header);
    const claims = parse(payload);
    const now = Date.now() / 1000;
    if (alg !== 'RS256' || typeof kid !== 'string' || claims.iss !== issuer || claims.aud !== audience ||
      String(claims.repository_id) !== repositoryId || claims.ref !== 'refs/heads/main' ||
      typeof claims.repository !== 'string' || claims.workflow_ref !== `${claims.repository}/${workflow}` ||
      !['schedule', 'workflow_dispatch'].includes(String(claims.event_name)) ||
      typeof claims.exp !== 'number' || claims.exp <= now || claims.exp > now + 600 ||
      typeof claims.nbf !== 'number' || claims.nbf > now + 30) {
      console.info('Scheduler token claims did not match the release configuration.');
      return false;
    }
    const response = await fetcher(`${issuer}/.well-known/jwks`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!response.ok) {
      console.warn('The scheduler issuer’s key set is unavailable.');
      return false;
    }
    const jwks = await response.json<{ keys: Array<JsonWebKey & { kid?: string }> }>();
    const jwk = jwks.keys.find(key => key.kid === kid && key.kty === 'RSA');
    if (!jwk) {
      console.warn('The scheduler issuer’s key set did not include the signing key.');
      return false;
    }
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode(signature), new TextEncoder().encode(`${header}.${payload}`));
  } catch {
    console.warn('The scheduler token could not be verified.');
    return false;
  }
}
