import { fixture, format, ports, type Fields, type Step, type StepResult } from '../src/graph';
import { localClock, sheetText } from './schedule';

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  AI?: { run: (model: string, input: object) => Promise<{ response?: string }> };
  PROVIDER_MODE?: string;
  AUTH_MODE?: string;
  PUBLIC_ORIGIN?: string;
  SCHEDULER_REPOSITORY_ID?: string;
  SCHEDULER_JWKS?: string;
  ALLOW_FIXTURE_OWNER?: string;
  OWNER_ACCESS_TOKEN?: string;
  SECRETS_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_PICKER_KEY?: string;
  GOOGLE_PROJECT_NUMBER?: string;
  AI_VISITOR_DAILY?: string;
  AI_SHARED_DAILY?: string;
  AI_OWNER_RESERVE?: string;
  MAX_NODES?: string;
  MAX_AI_NODES?: string;
  MAX_INPUT_CHARS?: string;
  AI_OUTPUT_TOKENS?: string;
  MAX_ACTIVE_SCHEDULES?: string;
  MAX_CONCURRENT_RUNS?: string;
  HISTORY_DAYS?: string;
}
export const bounded = (value: string | undefined, fallback: number, max = fallback) => Math.min(max, Math.max(0, Number.isFinite(Number(value)) ? Math.floor(Number(value)) : fallback));
export const inputLimit = (env: Env) => bounded(env.MAX_INPUT_CHARS, 12000);
export const fixtureMode = (env: Env) => !env.PROVIDER_MODE || env.PROVIDER_MODE === 'fixture';
export const modelEnabled = (env: Env) => env.PROVIDER_MODE === 'live' && !!env.AI;
export const aiModel = '@cf/meta/llama-3.1-8b-instruct-fp8-fast';
export class ProviderError extends Error {
  constructor(message: string, readonly unknown = false) { super(message); }
}
type Provider = 'google-files' | 'gmail' | 'discord';
export type Connection = { webhook?: string; alias?: string; refresh?: string; fixture?: string };
const bytes = (data: string) => Uint8Array.from(atob(data), char => char.charCodeAt(0));
const base64 = (data: Uint8Array) => btoa(Array.from(data, x => String.fromCharCode(x)).join(''));
const jsonHeaders = { 'Content-Type': 'application/json' };
async function secretKey(env: Env) {
  if (!env.SECRETS_KEY) throw new ProviderError('Connection encryption is unavailable. Set SECRETS_KEY.');
  const raw = bytes(env.SECRETS_KEY);
  if (raw.length !== 32) throw new ProviderError('SECRETS_KEY must encode 32 random bytes.');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function putConnection(env: Env, workspace: string, provider: Provider, value: Connection) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`${workspace}:${provider}`) },
    await secretKey(env), new TextEncoder().encode(JSON.stringify(value)),
  );
  await env.DB.prepare('INSERT INTO connections VALUES (?, ?, ?) ON CONFLICT(workspace,provider) DO UPDATE SET encrypted=excluded.encrypted')
    .bind(workspace, provider, `${base64(iv)}.${base64(new Uint8Array(encrypted))}`).run();
}
export async function connection(env: Env, workspace: string, provider: Provider) {
  const row = await env.DB.prepare('SELECT encrypted FROM connections WHERE workspace=? AND provider=?').bind(workspace, provider).first<{ encrypted: string }>();
  if (!row) return;
  const [iv, ciphertext] = row.encrypted.split('.');
  try {
    const value = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes(iv), additionalData: new TextEncoder().encode(`${workspace}:${provider}`) },
      await secretKey(env), bytes(ciphertext),
    );
    return JSON.parse(new TextDecoder().decode(value)) as Connection;
  } catch {
    throw new ProviderError('Connection cannot be read. Reconnect the account.');
  }
}
export function validWebhook(value: string) {
  try {
    const url = new URL(value);
    return url.origin === 'https://discord.com' && !url.username && !url.password && !url.search && !url.hash && /^\/api\/webhooks\/\d+\/[\w-]+$/.test(url.pathname);
  } catch { return false; }
}
async function providerFetch(url: string, init: RequestInit, label: string, write = false, fetcher = fetch) {
  let response: Response;
  try {
    response = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(12_000) });
  } catch {
    throw new ProviderError(write ? `${label} delivery is unknown. Check the destination before retrying.` : `${label} could not be reached. Try again.`, write);
  }
  if (!response.ok) {
    if (write && (response.status >= 500 || response.status === 408)) throw new ProviderError(`${label} delivery is unknown. Check the destination before retrying.`, true);
    if (response.status === 401 || response.status === 403) throw new ProviderError(`${label} access was rejected. Reconnect the account and check its permissions.`);
    throw new ProviderError(`${label} rejected the request (HTTP ${response.status}). Check the selected destination.`);
  }
  return response;
}
export async function checkDiscordWebhook(webhook: string, fetcher = fetch) {
  if (!validWebhook(webhook)) throw new ProviderError('Enter a valid Discord webhook URL.');
  const response = await providerFetch(webhook, { method: 'GET' }, 'Discord webhook', false, fetcher);
  const details = await response.json<{ id?: unknown; channel_id?: unknown }>().catch(() => ({} as { id?: unknown; channel_id?: unknown }));
  if (typeof details.id !== 'string' || typeof details.channel_id !== 'string') throw new ProviderError('Discord did not return a channel for this webhook.');
}

export async function tokenExchange(env: Env, fields: Record<string, string>, fetcher = fetch) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new ProviderError('Google OAuth has not been configured.');
  const response = await providerFetch('https://oauth2.googleapis.com/token', {
    method: 'POST', body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, ...fields }),
  }, 'Google authorization', false, fetcher);
  return response.json<{ access_token: string; refresh_token?: string }>();
}
export async function googleToken(env: Env, workspace: string, provider: 'google-files' | 'gmail', fetcher = fetch) {
  const saved = await connection(env, workspace, provider);
  if (!saved?.refresh) throw new ProviderError('Connect the account in Connections, then retry.');
  try {
    return (await tokenExchange(env, { refresh_token: saved.refresh, grant_type: 'refresh_token' }, fetcher)).access_token;
  } catch {
    throw new ProviderError('Google authorization has expired or was revoked. Reconnect the account and retry.');
  }
}

export async function sheetTabs(env: Env, workspace: string, resource: string) {
  if (!/^[\w-]{5,200}$/.test(resource)) throw new ProviderError('Choose a valid Google Sheets file.');
  const token = await googleToken(env, workspace, 'google-files');
  const response = await providerFetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(resource)}?fields=sheets.properties.title`, {
    headers: { Authorization: `Bearer ${token}` },
  }, 'Google Sheets');
  const data = await response.json<{ sheets?: { properties?: { title?: string } }[] }>();
  return (data.sheets ?? []).flatMap(sheet => sheet.properties?.title ? [sheet.properties.title] : []);
}

export async function readiness(env: Env, workspace: string, nodes: Step[], checkToken = false) {
  if (fixtureMode(env)) return;
  const needed = new Set<Provider>();
  for (const node of nodes) {
    if (['doc', 'rows', 'append'].includes(node.type)) {
      if (!/^[\w-]{5,200}$/.test(node.config.resource ?? '')) throw new ProviderError(`${node.label} needs a selected Google file.`);
      needed.add('google-files');
    }
    if (node.type === 'gmail') {
      needed.add('gmail');
      if (!validEmail(node.config.to)) throw new ProviderError(`${node.label} needs a valid recipient.`);
      if (node.config.action === 'send' && node.config.allowSend !== 'true') throw new ProviderError(`${node.label} requires explicit live-send permission.`);
    }
    if (node.type === 'discord') needed.add('discord');
  }
  for (const provider of needed) {
    if (!await connection(env, workspace, provider)) throw new ProviderError(`Connect ${provider === 'google-files' ? 'Google files' : provider} in Connections.`);
    if (checkToken && provider !== 'discord') await googleToken(env, workspace, provider);
  }
}
export function validEmail(value: string | undefined) {
  return !!value && /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+$/i.test(value) && value.length <= 254;
}
function fixtureText(source: string, preset: string, prompt: string) {
  if (preset === 'Refine') return source.trim().replace(/\s+/g, ' ');
  const sentences = source.match(/[^.!?]+[.!?]?/g)?.map(x => x.trim()).filter(Boolean) ?? [];
  const decisions = sentences.filter(x => /agreed|decided|approved|launch/i.test(x));
  const actions = sentences.filter(x => /\bwill\b|\bshould\b|\baction\b/i.test(x));
  const blockers = sentences.filter(x => /block|wait|risk|issue/i.test(x));
  if (/standup|digest/i.test(prompt)) return `Updates\n${sentences.filter(item => !blockers.includes(item)).join(' ') || 'Unknown'}\n\nBlockers\n${blockers.join(' ') || 'Unknown'}`;
  return [
    `Decisions\n${(decisions.length ? decisions : sentences.filter(x => !actions.includes(x) && !blockers.includes(x))).join(' ') || 'Unknown'}`,
    `Actions\n${actions.map(x => `${x}${/^[A-Z][a-z]+ will/.test(x) ? '' : ' Owner: unknown.'}${/\bby\b|\bdue\b/i.test(x) ? '' : ' Deadline: unknown.'}`).join(' ') || 'Unknown'}`,
    `Blockers\n${blockers.join(' ') || 'Unknown'}`,
  ].join('\n\n');
}
function result(node: Step, output: Fields, receipt?: Record<string, string>): StepResult {
  return { node: node.id, state: 'completed', output, receipt };
}
function bodyOfDocs(data: { body?: { content?: unknown[] } }) {
  const snippets: string[] = [];
  function visit(value: unknown) {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') {
      const object = value as Record<string, unknown>;
      if (object.textRun && typeof object.textRun === 'object') {
        const { content } = object.textRun as { content?: string };
        if (content) snippets.push(content);
      } else Object.values(object).forEach(visit);
    }
  }
  visit(data.body?.content);
  return snippets.join('').trim();
}
export async function executeStep(options: {
  env: Env; workspace: string; run: string; node: Step; values: Fields; input: Fields;
  mode: 'preview' | 'live'; now: Date; zone: string; fetcher?: typeof fetch;
}): Promise<StepResult> {
  const { env, workspace, run, node, values, input, mode, now, zone, fetcher = fetch } = options;
  const { type, config } = node;
  const live = mode === 'live';
  const actual = live && !fixtureMode(env);
  const origin = !live ? 'Preview · zero writes' : actual ? 'Provider' : 'Fixture';
  const body = values.body ?? '';
  const output = (value: string, receipt?: Record<string, string>) => result(node, { text: value }, receipt);
  const receipt = (destination: string, details: Record<string, string> = {}) => ({ destination, mode: origin, ...details });
  const skipped = (destination: string): StepResult => ({ node: node.id, state: 'skipped', receipt: receipt(destination, { reason: 'No rows matched' }) });
  const request = async (url: string, provider: 'google-files' | 'gmail', label: string, payload?: object) => {
    const token = await googleToken(env, workspace, provider, fetcher);
    return providerFetch(url, { method: payload ? 'POST' : 'GET', headers: { ...jsonHeaders, Authorization: `Bearer ${token}` }, body: payload && JSON.stringify(payload) }, label, !!payload, fetcher);
  };
  const resource = encodeURIComponent(config.resource ?? '');
  const tab = `'${(config.tab || 'Sheet1').replaceAll("'", "''")}'`;
  const sheet = `https://sheets.googleapis.com/v4/spreadsheets/${resource}/values/${encodeURIComponent(tab)}`;
  switch (type) {
    case 'form': return result(node, Object.fromEntries(ports(node).outputs.map(p => [p.key, input[`${node.id}.${p.key}`] ?? ''])));
    case 'schedule': return result(node, { trigger: now.toISOString() });
    case 'doc': {
      if (!actual) return output(fixture, receipt('Sample Google Doc'));
      const response = await request(`https://docs.googleapis.com/v1/documents/${resource}`, 'google-files', 'Google Docs');
      return output(bodyOfDocs(await response.json()).slice(0, inputLimit(env)), receipt('Selected Google Doc'));
    }
    case 'rows': {
      const localDay = localClock(now, zone).day;
      let rows: string[][];
      if (!actual) {
        const date = config.dateColumn || 'Date';
        rows = config.fixture === 'empty' ? [[date, 'Update']] : [[date, 'Update'], [localDay, 'Mira finished the launch checklist. Dev is waiting on staging access.']];
      } else {
        const range = `${tab}!A1:AZ1000`;
        const response = await request(`https://sheets.googleapis.com/v4/spreadsheets/${resource}/values/${encodeURIComponent(range)}`, 'google-files', 'Google Sheets');
        rows = (await response.json<{ values?: string[][] }>()).values ?? [];
      }
      const text = sheetText(rows, config.dateColumn, localDay).slice(0, inputLimit(env));
      return text ? output(text, receipt(actual ? 'Selected sheet tab' : 'Sample sheet tab')) : skipped('Google Sheets');
    }
    case 'ai': {
      const source = (values.text ?? '').slice(0, inputLimit(env));
      if (!modelEnabled(env)) return output(fixtureText(source, config.preset, config.prompt ?? ''), { mode: fixtureMode(env) ? 'Deterministic fixture output' : 'Built-in recap' });
      try {
        const response = await env.AI!.run(aiModel, {
          messages: [{ role: 'system', content: `${config.preset === 'Refine' ? 'Refine only the supplied text.' : 'Summarize only the supplied text.'} ${config.prompt ?? ''}` }, { role: 'user', content: source }],
          max_tokens: bounded(env.AI_OUTPUT_TOKENS, 450),
        });
        if (response.response?.trim()) return output(response.response.trim(), { mode: 'Workers AI' });
      } catch { throw new ProviderError('Workers AI is unavailable or its free allocation was reached. Try again after the daily reset.'); }
      throw new ProviderError('Workers AI returned an empty response.');
    }
    case 'format': return output(format(config.template ?? '', values));
    case 'result': return output(body, receipt('Run form', { label: node.label, body }));
    case 'note': {
      const title = values.title || config.title || node.label;
      const id = `${run}-${node.id}`;
      if (live) await env.DB.prepare('INSERT OR IGNORE INTO notes VALUES (?, ?, ?, ?, ?, ?)').bind(id, workspace, run, title, body, now.getTime()).run();
      return output(body, receipt('Relay Notes', { ...(live && actual ? { mode: 'Saved in Relay' } : {}), title, ...(live ? { note: id } : { body }) }));
    }
    case 'discord': {
      if (body.length > 2000 && live) throw new ProviderError('Discord messages must be 2,000 characters or fewer. Shorten the channel formatter.');
      if (!actual) return output(body, receipt(config.alias || 'Sample Discord channel', live ? { reference: `fixture-${node.id}` } : { body }));
      const saved = await connection(env, workspace, 'discord');
      if (!saved?.webhook || !validWebhook(saved.webhook)) throw new ProviderError('Open Connections and save a Discord webhook, then retry this step.');
      const response = await providerFetch(`${saved.webhook}?wait=true`, {
        method: 'POST', headers: jsonHeaders, body: JSON.stringify({ content: body, allowed_mentions: { parse: [] } }),
      }, 'Discord', true, fetcher);
      const payload = await response.json<{ id?: string }>().catch(() => ({} as { id?: string }));
      return output(body, receipt(saved.alias || config.alias || 'Discord channel', payload.id ? { reference: String(payload.id).slice(-6) } : {}));
    }
    case 'gmail': {
      const to = config.to || 'stakeholders@example.com';
      const subject = (values.subject || config.subject || node.label).replace(/[\r\n]/g, ' ').slice(0, 250);
      const send = config.action === 'send';
      const destination = send ? 'Gmail · send email' : 'Gmail · draft';
      if (!live) return output(body, receipt(destination, { to, subject, body }));
      if (!actual) {
        const saved = await connection(env, workspace, 'gmail');
        if (saved?.fixture === 'reject') throw new ProviderError('Gmail fixture rejected the draft. Reconnect in Connections.');
        if (saved?.fixture === 'unknown') throw new ProviderError('Gmail delivery is unknown. Check the destination before retrying.', true);
        if (send && config.allowSend !== 'true') throw new ProviderError('Enable live sending for this recipient before retrying.');
        return output(body, receipt(destination, { reference: `fixture-${node.id}` }));
      }
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new ProviderError('Gmail is unavailable until Google OAuth is configured for this deployment.');
      if (!validEmail(config.to) || (send && config.allowSend !== 'true')) throw new ProviderError('Set a valid Gmail recipient. For sending, enable live send for this recipient.');
      const encodedSubject = `=?UTF-8?B?${base64(new TextEncoder().encode(subject))}?=`;
      const encodedBody = base64(new TextEncoder().encode(body)).match(/.{1,76}/g)?.join('\r\n') ?? '';
      const raw = base64(new TextEncoder().encode(`To: ${to}\r\nSubject: ${encodedSubject}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${encodedBody}`))
        .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
      const endpoint = send ? 'messages/send' : 'drafts';
      const response = await request(`https://gmail.googleapis.com/gmail/v1/users/me/${endpoint}`, 'gmail', 'Gmail', send ? { raw } : { message: { raw } });
      const payload = await response.json<{ id?: string }>().catch(() => ({} as { id?: string }));
      return output(body, receipt(destination, payload.id ? { reference: String(payload.id).slice(-6) } : {}));
    }
    case 'append': {
      const row = ports(node).inputs.map(p => values[p.key] ?? '');
      if (!actual) return output(row.join(' · '), receipt('Google Sheets · append', live ? { reference: `fixture-${node.id}` } : { row: JSON.stringify(row) }));
      const response = await request(`${sheet}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, 'google-files', 'Google Sheets', { values: [row] });
      const payload = await response.json<{ updates?: { updatedRows?: number } }>().catch(() => ({} as { updates?: { updatedRows?: number } }));
      return output(row.join(' · '), receipt('Selected sheet tab', { rows: String(payload.updates?.updatedRows ?? 1) }));
    }
  }
}
