import { describe, expect, it } from 'vitest';
import { allowWrite, hostedIdentity } from '../server/access';
import { verifySchedulerToken } from '../server/scheduler-auth';
import type { Env } from '../server/providers';

const publicOrigin = 'https://relay.example.test';
const internal = 'http://127.0.0.1:3000';
const mutation = (origin: string, extra?: Record<string, string>) =>
  new Request(`${internal}/api/runs`, { method: 'POST', headers: { Origin: origin, ...extra } });

describe('deployment access', () => {
  it('accepts the configured public origin behind a reverse proxy', () => {
    expect(allowWrite(mutation(publicOrigin, { 'Sec-Fetch-Site': 'same-origin' }), { PUBLIC_ORIGIN: publicOrigin } as Env)).toBe(true);
  });
  it('rejects foreign origins and forged proxy headers', () => {
    expect(allowWrite(mutation('https://other.example.test', { 'X-Forwarded-Host': 'other.example.test' }), { PUBLIC_ORIGIN: publicOrigin } as Env)).toBe(false);
    expect(allowWrite(mutation(internal), { PUBLIC_ORIGIN: publicOrigin } as Env)).toBe(false);
  });
  it('scopes profiles to stable platform subjects only in hosted mode', async () => {
    const site = { AUTH_MODE: 'site' } as Env;
    const viewer = (id: string, email: string) => new Request(publicOrigin, { headers: { 'oai-authenticated-user-id': id, 'oai-authenticated-user-email': email } });
    const alice = await hostedIdentity(viewer('alice', 'same@example.test'), site);
    expect(alice?.owner).toBe(true);
    expect(await hostedIdentity(viewer('alice', 'different@example.test'), site)).toEqual(alice);
    expect(await hostedIdentity(viewer('other', 'same@example.test'), site)).not.toEqual(alice);
    expect(await hostedIdentity(viewer('alice', 'same@example.test'), {} as Env)).toBeUndefined();
    expect(await hostedIdentity(new Request(publicOrigin), site)).toBeUndefined();
  });
  it('requires a signed scheduler token for the bound repository, workflow and endpoint', async () => {
    const signing = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const keys = await crypto.subtle.generateKey({ ...signing, modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]) }, true, ['sign','verify']);
    const jwk = { ...(await crypto.subtle.exportKey('jwk', keys.publicKey)), kid: 'test-key' };
    const fake = async () => Response.json({ keys: [jwk] });
    const audience = `${publicOrigin}/api/scheduled`;
    const now = Math.floor(Date.now() / 1000);
    const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test-key' })).toString('base64url');
    const sign = async (overrides: Record<string, unknown> = {}) => {
      const data = Buffer.from(JSON.stringify({ iss: 'https://token.actions.githubusercontent.com', aud: audience,
        repository_id: '123', repository: 'example/relay', ref: 'refs/heads/main', event_name: 'schedule',
        workflow_ref: 'example/relay/.github/workflows/relay-schedules.yml@refs/heads/main', nbf: now - 2, exp: now + 300, ...overrides,
      })).toString('base64url');
      const signature = await crypto.subtle.sign(signing, keys.privateKey, new TextEncoder().encode(`${head}.${data}`));
      return `${head}.${data}.${Buffer.from(signature).toString('base64url')}`;
    };
    expect(await verifySchedulerToken(await sign(), audience, '123', {}, fake as typeof fetch)).toBe('verified');
    expect(await verifySchedulerToken(await sign({ repository_id: '456' }), audience, '123', {}, fake as typeof fetch)).toBe('claims rejected');
    expect(await verifySchedulerToken(await sign({ event_name: 'pull_request' }), audience, '123', {}, fake as typeof fetch)).toBe('claims rejected');
    expect(await verifySchedulerToken(await sign(), audience + '-other', '123', {}, fake as typeof fetch)).toBe('claims rejected');
    const unavailable = async () => new Response('', { status: 503 });
    expect(await verifySchedulerToken(await sign(), audience, '123', { SCHEDULER_JWKS: JSON.stringify({ keys: [jwk] }) }, unavailable as typeof fetch)).toBe('verified');
  });
});
