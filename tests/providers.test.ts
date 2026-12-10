import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkDiscordWebhook, executeStep, putConnection, connection, validWebhook, type Env } from '../server/providers';
import { fixture, newStep, type Block, type Config } from '../src/graph';

const secrets = new Map<string, string>();
const writes: string[] = [];
const database = {
  prepare(sql: string) {
    return { bind(...args: string[]) {
      return {
        async run() { if (sql.startsWith('INSERT INTO connections')) secrets.set(args.slice(0, 2).join(':'), args[2]); else writes.push(sql); },
        async first() { const encrypted = secrets.get(args.join(':')); return encrypted ? { encrypted } : null; },
      };
    } };
  },
} as unknown as D1Database;
const fake = vi.fn<typeof fetch>();
const ai = vi.fn().mockResolvedValue({ response: 'Decisions: Monday' });
const env = { DB: database, AI: { run: ai }, PROVIDER_MODE: 'live', GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret', SECRETS_KEY: Buffer.alloc(32, 7).toString('base64') } as unknown as Env;
const workspace = 'workspace';
const call = (type: Block, config: Config = {}, mode: 'preview' | 'live' = 'live', values = { body: 'Example body', text: fixture }) => {
  const node = newStep(type, 0, 0, type);
  return executeStep({ env, workspace, run: 'run', node: { ...node, config: { ...node.config, ...config } }, values, input: {}, mode, now: new Date('2026-12-07T03:30:00Z'), zone: 'Asia/Kolkata', fetcher: fake });
};
const response = (value: object, status = 200) => Response.json(value, { status });

beforeEach(async () => {
  fake.mockReset(); ai.mockClear(); secrets.clear(); writes.length = 0;
  await putConnection(env, workspace, 'gmail', { refresh: 'fixture-refresh' });
  await putConnection(env, workspace, 'google-files', { refresh: 'fixture-files' });
  await putConnection(env, workspace, 'discord', { webhook: 'https://discord.com/api/webhooks/12345/fixture-token', alias: 'QA chat' });
});
describe('provider contract', () => {
  it('sends only synthetic content to AI and labels its result', async () => {
    await expect(call('ai')).resolves.toMatchObject({ output: { text: 'Decisions: Monday' } });
    expect(ai).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(ai.mock.calls)).toContain(fixture);
    expect(JSON.stringify(ai.mock.calls)).not.toContain('fixture-refresh');
  });
  it('gives every destination a preview while making zero provider or Notes writes', async () => {
    const outputs = await Promise.all([call('gmail', {}, 'preview'), call('gmail', { action: 'send' }, 'preview'), call('discord', {}, 'preview'), call('note', {}, 'preview'), call('append', {}, 'preview')]);
    expect(outputs.map(result => result.receipt?.mode)).toEqual(Array(5).fill('Preview · zero writes'));
    expect(fake).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });
  it('verifies the Discord channel using a read-only webhook request', async () => {
    fake.mockResolvedValueOnce(response({ id: 'webhook-123', channel_id: 'channel-123' }));
    await expect(checkDiscordWebhook('https://discord.com/api/webhooks/12345/fixture-token', fake)).resolves.toBeUndefined();
    expect(fake.mock.calls[0][1]?.method).toBe('GET');
    await expect(checkDiscordWebhook('https://example.test/api/webhooks/12345/fixture-token', fake)).rejects.toThrow(/valid Discord/);
    expect(fake).toHaveBeenCalledTimes(1);
  });
  it('posts Discord messages with mention parsing disabled', async () => {
    fake.mockResolvedValueOnce(response({ id: 'full-id-019822' }));
    const result = await call('discord', {}, 'live', { body: '@everyone Hello', text: fixture });
    expect(fake.mock.calls[0][0]).toMatch(/^https:\/\/discord\.com\/api\/webhooks\/12345\/.*\?wait=true$/);
    expect(JSON.parse(fake.mock.calls[0][1]!.body as string)).toMatchObject({ allowed_mentions: { parse: [] } });
    expect(result.receipt).toEqual({ mode: 'Provider', destination: 'QA chat', reference: '019822' });
  });
  it('checks Discord provider endpoints and records timeouts as unknown', async () => {
    expect(validWebhook('https://discord.com/api/webhooks/9/key')).toBe(true);
    expect(validWebhook('https://discord.com.example.org/api/webhooks/9/key')).toBe(false);
    fake.mockRejectedValueOnce(new Error('timed out'));
    await expect(call('discord')).rejects.toMatchObject({ unknown: true });
  });
  it('refreshes the Google files grant and extracts plain Doc text', async () => {
    fake.mockResolvedValueOnce(response({ access_token: 'abc' })).mockResolvedValueOnce(response({ body: { content: [{ paragraph: { elements: [{ textRun: { content: 'Transcript\n' } }] } }] } }));
    expect((await call('doc', { resource: 'qa-doc-id' })).output?.text).toBe('Transcript');
    expect(fake.mock.calls[1][0]).toBe('https://docs.googleapis.com/v1/documents/qa-doc-id');
  });
  it('reads selected sheet rows and appends with literal input semantics', async () => {
    fake.mockResolvedValueOnce(response({ access_token: 'abc' })).mockResolvedValueOnce(response({ values: [['Date','Update'], ['2026-12-07','Ready']] }));
    expect((await call('rows', { resource: 'sheet-id', dateColumn: 'Date' })).output?.text).toContain('Update: Ready');
    fake.mockResolvedValueOnce(response({ access_token: 'abc' })).mockResolvedValueOnce(response({ updates: { updatedRows: 1 } }));
    await call('append', { resource: 'sheet-id', fields: 'body' }, 'live', { body: '=SUM(A1:A2)', text: '' });
    expect(fake.mock.calls[3][0]).toContain('valueInputOption=RAW');
    expect(JSON.parse(fake.mock.calls[3][1]!.body as string)).toEqual({ values: [['=SUM(A1:A2)']] });
  });
  it('creates a draft and requires explicit permission before sending', async () => {
    fake.mockResolvedValueOnce(response({ access_token: 'abc' })).mockResolvedValueOnce(response({ id: 'draft-id' }));
    await call('gmail', { to: 'stakeholders@example.com' });
    expect(fake.mock.calls[1][0]).toMatch(/\/drafts$/);
    const payload = JSON.parse(fake.mock.calls[1][1]!.body as string);
    expect(Buffer.from(payload.message.raw, 'base64url').toString()).toContain('To: stakeholders@example.com');
    await expect(call('gmail', { action: 'send', to: 'stakeholders@example.com' })).rejects.toThrow(/enable live send/);
    fake.mockResolvedValueOnce(response({ access_token: 'abc' })).mockResolvedValueOnce(response({ id: 'sent-id' }));
    await call('gmail', { action: 'send', allowSend: 'true', to: 'stakeholders@example.com' });
    expect(fake.mock.calls[3][0]).toMatch(/\/messages\/send$/);
  });
  it('reports revoked Google authorization and accepts a replacement grant', async () => {
    fake.mockResolvedValueOnce(response({}, 400));
    await expect(call('gmail', { to: 'stakeholders@example.com' })).rejects.toThrow(/Reconnect/);
    await putConnection(env, workspace, 'gmail', { refresh: 'replacement' });
    fake.mockResolvedValueOnce(response({ access_token: 'abc' })).mockResolvedValueOnce(response({ id: 'draft-id' }));
    await expect(call('gmail', { to: 'stakeholders@example.com' })).resolves.toMatchObject({ state: 'completed' });
    expect(String(fake.mock.calls[1][1]!.body)).toContain('refresh_token=replacement');
  });
  it('stores encrypted connection values and scopes their ciphertext', async () => {
    const encrypted = secrets.get('workspace:gmail')!;
    expect(encrypted).not.toContain('fixture-refresh');
    secrets.set('other:gmail', encrypted);
    await expect(connection(env, 'other', 'gmail')).rejects.toThrow(/Reconnect/);
  });
});
