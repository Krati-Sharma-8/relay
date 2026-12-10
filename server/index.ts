import { fixture, type Fields, type Graph, type Schedule } from '../src/graph';
import { HttpError, beginRun, checkedGraph, draftGraph, getRun, retryRun, validId } from './engine';
import { bounded, checkDiscordWebhook, connection, fixtureMode, googleToken, modelEnabled, putConnection, ProviderError, readiness, sheetTabs, tokenExchange, validWebhook, type Env } from './providers';
import { verifySchedulerToken } from './scheduler-auth';
import { allowWrite, hostedIdentity, publicOrigin } from './access';
import { nextSchedule, scheduleSlot, validSchedule } from './schedule';

type Session = { id: string; workspace: string; owner: boolean; cookie?: string };
type Pub = { version: number; graph: string; created: number };
const days = 86_400_000;
const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
async function replaceSession(env: Env, request: Request, owner: boolean, workspace = crypto.randomUUID() as string) {
  const id = crypto.randomUUID();
  const expires = Date.now() + days * 7;
  await env.DB.prepare('INSERT INTO sessions VALUES (?,?,?,?)').bind(id, workspace, Number(owner), expires).run();
  const secure = publicOrigin(request, env).startsWith('https:') ? '; Secure' : '';
  return { id, owner, workspace, cookie: `relay_session=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secure}` };
}
async function session(env: Env, request: Request, create = false): Promise<Session> {
  const hosted = await hostedIdentity(request, env);
  if (hosted) return hosted;
  const id = request.headers.get('cookie')?.match(/(?:^|;\s*)relay_session=([\w-]+)/)?.[1];
  const existing = id && await env.DB.prepare('SELECT workspace,owner FROM sessions WHERE id=? AND expires>?').bind(id, Date.now()).first<{ workspace: string; owner: number }>();
  if (existing && (env.AUTH_MODE !== 'site' || !existing.owner)) return { id, workspace: existing.workspace, owner: Boolean(existing.owner) };
  if (create) return replaceSession(env, request, false);
  throw new HttpError('Open Relay to initialize your session.', 401);
}
function requireOwner(s: Session) {
  if (!s.owner) throw new HttpError('Sign in to your workspace to use this action.', 403);
}
async function sameSecret(a: string, b: string) {
  const digest = (value: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return (new Uint8Array(x)).reduce((m, byte, i) => m | (byte ^ new Uint8Array(y)[i]), 0) === 0;
}
async function payload<T>(request: Request) {
  if (!request.headers.get('content-type')?.includes('application/json')) throw new HttpError('Use JSON for this request.', 415);
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError('Request data is missing.');
  const decoder = new TextDecoder();
  let length = 0, content = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > 96_000) { await reader.cancel(); throw new HttpError('The workflow request is too large.', 413); }
    content += decoder.decode(value, { stream: true });
  }
  try {
    const body = JSON.parse(content + decoder.decode());
    if (!body || typeof body !== 'object') throw new Error();
    return body as T;
  } catch {
    throw new HttpError('The request contains invalid JSON.');
  }
}
function cookieResponse(response: Response, s: Session) {
  if (s.cookie) response.headers.append('Set-Cookie', s.cookie);
  return response;
}
async function publication(env: Env, workspace: string, workflow: string) {
  return env.DB.prepare('SELECT v.version,v.graph,v.created FROM versions v JOIN workflows w ON w.workspace=v.workspace AND w.id=v.workflow AND w.current=v.version WHERE v.workspace=? AND v.workflow=?').bind(workspace, workflow).first<Pub>();
}
async function publish(env: Env, workspace: string, graph: Graph) {
  checkedGraph(env, graph, true);
  const active = await env.DB.prepare('SELECT active FROM schedules WHERE workspace=? AND workflow=?').bind(workspace, graph.id).first<{ active: number }>();
  if (active?.active) {
    assertSchedulable(graph);
    await readiness(env, workspace, graph.nodes, true);
  }
  const now = Date.now();
  const [created] = await env.DB.batch<{ version: number }>([
    env.DB.prepare('INSERT INTO versions(workspace,workflow,version,graph,created) VALUES (?,?,(SELECT COALESCE(MAX(version),0)+1 FROM versions WHERE workspace=? AND workflow=?),?,?) RETURNING version').bind(workspace, graph.id, workspace, graph.id, JSON.stringify(graph), now),
    env.DB.prepare('INSERT INTO workflows SELECT ?,?,MAX(version) FROM versions WHERE workspace=? AND workflow=? ON CONFLICT(workspace,id) DO UPDATE SET current=excluded.current').bind(workspace, graph.id, workspace, graph.id),
  ]);
  return { version: created.results[0].version, graph, created: now };
}
function assertSchedulable(graph: Graph) {
  if (!graph.nodes.some(n => n.type === 'schedule') || graph.nodes.some(n => n.type === 'form')) throw new HttpError('Publish a graph with a schedule trigger and no manual form inputs.');
  const triggers = new Set(graph.nodes.filter(node => node.type === 'schedule').map(node => node.id));
  if (!graph.edges.some(edge => triggers.has(edge.source))) throw new HttpError('Connect the schedule trigger to a source step.');
}
type ScheduleRow = { workspace: string; workflow: string; days: string; time: string; zone: string; active: number };
const readSchedule = (row: ScheduleRow): Schedule => ({ days: JSON.parse(row.days), time: row.time, zone: row.zone, active: Boolean(row.active) });
async function saveSchedule(env: Env, workspace: string, workflow: string, schedule: Schedule) {
  if (!validSchedule(schedule) || typeof schedule.active !== 'boolean') throw new HttpError('Select weekdays, a valid time, and an IANA timezone such as Asia/Kolkata.');
  if (schedule.active) {
    if (env.AUTH_MODE === 'site' && !env.SCHEDULER_REPOSITORY_ID) throw new HttpError('This deployment does not have a scheduler configured.', 503);
    const published = await publication(env, workspace, workflow);
    if (!published) throw new HttpError('Publish a version before activating the schedule.');
    const graph = JSON.parse(published.graph) as Graph;
    assertSchedulable(graph);
    await readiness(env, workspace, graph.nodes, true);
  }
  const saved = await env.DB.prepare(`
    INSERT INTO schedules(workspace,workflow,days,time,zone,active)
    SELECT ?,?,?,?,?,?
    WHERE ?=0 OR (SELECT COUNT(*) FROM schedules WHERE workspace=? AND workflow!=? AND active=1) < ?
    ON CONFLICT(workspace,workflow) DO UPDATE SET days=excluded.days,time=excluded.time,zone=excluded.zone,active=excluded.active
  `).bind(workspace, workflow, JSON.stringify(schedule.days), schedule.time, schedule.zone, Number(schedule.active), Number(schedule.active), workspace, workflow, bounded(env.MAX_ACTIVE_SCHEDULES, 2)).run();
  if (!saved.meta.changes) throw new HttpError('Active schedule limit reached.');
  return { ...schedule, next: nextSchedule(schedule, new Date()) };
}
const scopes = { 'google-files': 'https://www.googleapis.com/auth/drive.file', gmail: 'https://www.googleapis.com/auth/gmail.compose' };
const callback = (request: Request, env: Env) => `${publicOrigin(request, env)}/api/oauth/callback`;
async function oauthState(env: Env, s: Session, provider: keyof typeof scopes, time: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.GOOGLE_CLIENT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${s.id}:${provider}:${time}`));
  return `${provider}.${time}.${btoa(String.fromCharCode(...new Uint8Array(signature)))}`;
}
async function oauth(env: Env, request: Request, s: Session, route: string) {
  requireOwner(s);
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.SECRETS_KEY) throw new HttpError('Google OAuth and secret encryption must be configured.');
  const query = new URL(request.url).searchParams;
  if (route === 'start') {
    const provider = query.get('provider') as keyof typeof scopes;
    if (!Object.hasOwn(scopes, provider)) throw new HttpError('Choose a Google connection.');
    const state = await oauthState(env, s, provider, Date.now());
    const search = new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, redirect_uri: callback(request, env), response_type: 'code', scope: scopes[provider], access_type: 'offline', prompt: 'consent', state });
    return Response.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${search}`, 302);
  }
  const state = query.get('state') || '';
  const [provider, timestamp] = state.split('.') as [keyof typeof scopes, string];
  const time = Number(timestamp);
  if (!Object.hasOwn(scopes, provider) || !Number.isFinite(time) || Date.now() - time > 600_000 || time > Date.now() || !await sameSecret(state, await oauthState(env, s, provider, time))) throw new HttpError('Authorization expired. Restart it from Connections.');
  if (!query.get('code')) throw new HttpError('Google authorization was declined.');
  const tokens = await tokenExchange(env, { code: query.get('code')!, grant_type: 'authorization_code', redirect_uri: callback(request, env) });
  const refresh = tokens.refresh_token || (await connection(env, s.workspace, provider))?.refresh;
  if (!refresh) throw new HttpError('Google did not return offline access. Revoke the old grant and reconnect.');
  await putConnection(env, s.workspace, provider, { refresh });
  return Response.redirect(`${publicOrigin(request, env)}/?view=connections`, 302);
}
async function api(request: Request, env: Env, ctx: ExecutionContext, url: URL) {
  const [, , route, id, action, node] = url.pathname.split('/');
  const method = request.method;
  if (!['GET','POST','PUT','DELETE'].includes(method)) throw new HttpError('Method not allowed.', 405);
  if (method !== 'GET' && !allowWrite(request, env)) throw new HttpError('Open Relay from its website to make changes.', 403);
  if (route === 'scheduled' && method === 'POST') {
    const token = request.headers.get('Content-Type')?.includes('application/json')
      ? (await payload<{ token?: unknown }>(request)).token
      : undefined;
    if (!env.SCHEDULER_REPOSITORY_ID) throw new HttpError('Scheduler is unavailable.', 503);
    const verification = await verifySchedulerToken(token, `${publicOrigin(request, env)}/api/scheduled`, env.SCHEDULER_REPOSITORY_ID, env);
    if (verification !== 'verified') {
      if (verification === 'missing token') throw new HttpError('Scheduler authorization is required.', 401);
      throw new HttpError(`Scheduler authorization failed (${verification}).`, verification === 'issuer keys unavailable' ? 503 : 401);
    }
    return json({ runsStarted: await scheduled(env, new Date(), 30) });
  }
  if (route === 'session' && method === 'GET') {
    const s = await session(env, request, true);
    const usage = await env.DB.prepare('SELECT units FROM ai_usage WHERE workspace=? AND day=?').bind(s.workspace, new Date().toISOString().slice(0,10)).first<{ units: number }>();
    const hasAllowance = fixtureMode(env) || modelEnabled(env);
    const remaining = hasAllowance ? Math.max(0, bounded(s.owner ? env.AI_SHARED_DAILY : env.AI_VISITOR_DAILY, s.owner ? 30 : 3) - (usage?.units ?? 0)) : null;
    return cookieResponse(json({ scope: s.workspace, owner: s.owner, mode: env.PROVIDER_MODE ?? 'fixture', auth: env.AUTH_MODE === 'site' ? 'site' : 'local',
      fixtureOwner: env.AUTH_MODE !== 'site' && env.ALLOW_FIXTURE_OWNER === 'true' && fixtureMode(env), remaining, scheduled: env.AUTH_MODE !== 'site' || !!env.SCHEDULER_REPOSITORY_ID }), s);
  }
  const s = await session(env, request);
  if (route === 'session' && method === 'POST') {
    if (env.AUTH_MODE === 'site') throw new HttpError('Use the website’s sign-in link.', 403);
    const { token } = await payload<{ token?: string }>(request);
    const isFixture = env.ALLOW_FIXTURE_OWNER === 'true' && fixtureMode(env);
    const actual = Boolean(env.OWNER_ACCESS_TOKEN && typeof token === 'string' && await sameSecret(env.OWNER_ACCESS_TOKEN, token));
    if (!isFixture && !actual) throw new HttpError('Owner access was denied.', 403);
    const ownerWorkspace = actual ? 'private-owner' : s.workspace;
    const upgraded = await replaceSession(env, request, true, ownerWorkspace);
    await env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(s.id).run();
    return cookieResponse(json({ owner: true }), upgraded);
  }
  if (route === 'session' && method === 'DELETE') {
    if (env.AUTH_MODE === 'site') throw new HttpError('Use the website’s sign-out link.', 403);
    await env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(s.id).run();
    return cookieResponse(json({ owner: false }), await replaceSession(env, request, false));
  }
  if (route === 'example' && method === 'GET') return json({ notes: fixture, recap: 'Decisions\nWe agreed to launch on Friday.\n\nActions\nMira will send the checklist by Thursday.\n\nBlockers\nDev is waiting on a staging login.' });
  if (route === 'oauth' && method === 'GET') return oauth(env, request, s, id);
  if (route === 'picker' && method === 'GET') {
    requireOwner(s);
    if (!env.GOOGLE_PICKER_KEY || !env.GOOGLE_PROJECT_NUMBER) throw new HttpError('Configure the Google Picker API key and project number.');
    return json({ token: await googleToken(env, s.workspace, 'google-files'), key: env.GOOGLE_PICKER_KEY, project: env.GOOGLE_PROJECT_NUMBER });
  }
  if (route === 'google-sheets' && action === 'tabs' && method === 'GET') {
    requireOwner(s);
    return json(await sheetTabs(env, s.workspace, id));
  }
  if (route === 'connections') {
    requireOwner(s);
    if (method === 'GET') {
      const { results } = await env.DB.prepare('SELECT provider FROM connections WHERE workspace=?').bind(s.workspace).all<{ provider: string }>();
      const discord = results.some(row => row.provider === 'discord') ? await connection(env, s.workspace, 'discord') : undefined;
      const gmail = fixtureMode(env) ? await connection(env, s.workspace, 'gmail') : undefined;
      return json({ connected: results.map(row => row.provider), discordAlias: discord?.alias, gmailFixture: gmail?.fixture || 'success', googleConfigured: !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.SECRETS_KEY) });
    }
    if (!['discord', 'gmail', 'google-files'].includes(id)) throw new HttpError('Unknown connection.', 404);
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM connections WHERE workspace=? AND provider=?').bind(s.workspace, id).run();
      return json({ removed: true });
    }
    if (method === 'PUT' && id === 'discord') {
      const { webhook, alias } = await payload<{ webhook: string; alias: string }>(request);
      if (typeof webhook !== 'string' || !validWebhook(webhook) || typeof alias !== 'string' || !alias.trim() || alias.length > 80) throw new HttpError('Enter a channel alias and a valid Discord webhook URL.');
      if (!fixtureMode(env)) await checkDiscordWebhook(webhook);
      await putConnection(env, s.workspace, 'discord', { webhook, alias: alias.trim() });
      return json({ connected: true });
    }
    if (method === 'PUT' && id === 'gmail' && fixtureMode(env)) {
      const { fixture } = await payload<{ fixture: string }>(request);
      if (!['success','reject','unknown'].includes(fixture)) throw new HttpError('Choose a fixture response.');
      await putConnection(env, s.workspace, 'gmail', { fixture });
      return json({ connected: true });
    }
  }
  if (route === 'workflows' && method === 'GET' && !id) {
    requireOwner(s);
    const { results } = await env.DB.prepare(`
      WITH saved AS (
        SELECT id, graph, saved, is_template FROM workflow_drafts WHERE workspace=?
        UNION ALL
        SELECT w.id, v.graph, v.created, 0 FROM workflows w
        JOIN versions v ON v.workspace=w.workspace AND v.workflow=w.id AND v.version=w.current
        WHERE w.workspace=? AND NOT EXISTS (
          SELECT 1 FROM workflow_drafts d WHERE d.workspace=w.workspace AND d.id=w.id
        )
      )
      SELECT saved.*, w.current AS version, s.days, s.time, s.zone, s.active
      FROM saved LEFT JOIN workflows w ON w.workspace=? AND w.id=saved.id
      LEFT JOIN schedules s ON s.workspace=? AND s.workflow=saved.id
      ORDER BY saved DESC LIMIT 100
    `).bind(s.workspace, s.workspace, s.workspace, s.workspace)
      .all<{ graph: string; saved: number; is_template: number; version: number | null } & ScheduleRow>();
    return json(results.map(row => ({
      graph: JSON.parse(row.graph), saved: row.saved, version: row.version ?? undefined, template: Boolean(row.is_template),
      next: row.active ? nextSchedule(readSchedule(row), new Date()) : undefined,
    })));
  }
  if (route === 'workflows' && validId(id)) {
    requireOwner(s);
    if (action === 'draft' && method === 'PUT') {
      const { graph, template } = await payload<{ graph: Graph; template?: boolean }>(request);
      if (graph?.id !== id) throw new HttpError('Workflow identifier mismatch.');
      draftGraph(env, graph);
      const saved = Date.now();
      const result = await env.DB.prepare(`
        INSERT INTO workflow_drafts(workspace,id,graph,saved,is_template)
        SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM workflow_drafts WHERE workspace=? AND id=?)
          OR (SELECT COUNT(*) FROM workflow_drafts WHERE workspace=?) < 100
        ON CONFLICT(workspace,id) DO UPDATE SET graph=excluded.graph,saved=excluded.saved,is_template=excluded.is_template
      `).bind(s.workspace, id, JSON.stringify(graph), saved, Number(template === true), s.workspace, id, s.workspace).run();
      if (!result.meta.changes) throw new HttpError('This workspace has reached its 100-draft storage limit.', 409);
      return json({ graph, saved, template: template === true });
    }
    if (action === 'publish' && method === 'POST') {
      const { graph } = await payload<{ graph: Graph }>(request);
      if (graph?.id !== id) throw new HttpError('Workflow identifier mismatch.');
      return json(await publish(env, s.workspace, graph), 201);
    }
    if (action === 'published' && method === 'GET') {
      const p = await publication(env, s.workspace, id);
      return json(p ? { ...p, graph: JSON.parse(p.graph) } : null);
    }
    if (action === 'schedule' && method === 'PUT') return json(await saveSchedule(env, s.workspace, id, await payload<Schedule>(request)));
    if (action === 'schedule' && method === 'GET') {
      const row = await env.DB.prepare('SELECT * FROM schedules WHERE workspace=? AND workflow=?').bind(s.workspace, id).first<ScheduleRow>();
      const schedule = row && readSchedule(row);
      return json(schedule && { ...schedule, next: nextSchedule(schedule, new Date()) });
    }
  }
  if (route === 'runs') {
    if (method === 'GET' && id) return json(await getRun(env, id, s.workspace));
    if (method === 'GET') {
      const { results } = await env.DB.prepare('SELECT id,workflow,version,mode,state,created,json_extract(graph,\'$.name\') AS name FROM runs WHERE workspace=? ORDER BY created DESC LIMIT 50').bind(s.workspace).all();
      return json(results);
    }
    if (method === 'POST' && action === 'retry') {
      requireOwner(s);
      const { confirmed } = await payload<{ confirmed: boolean }>(request);
      const execute = await retryRun(env, s.workspace, id, node, confirmed === true);
      ctx.waitUntil(execute());
      return json({ id }, 202);
    }
    if (method === 'POST' && !id) {
      const { mode, graph: submitted, input, workflow, zone } = await payload<{ mode: 'preview' | 'live'; graph: Graph; input: Fields; workflow: string; zone?: string }>(request);
      if (mode !== 'preview' && mode !== 'live') throw new HttpError('Choose preview or live.');
      let version: number | null = null;
      let graph = submitted;
      let runZone = zone;
      if (mode === 'live') {
        requireOwner(s);
        if (!validId(workflow)) throw new HttpError('Choose a published workflow.');
        const p = await publication(env, s.workspace, workflow);
        if (!p) throw new HttpError('Publish a version before running it.');
        version = p.version;
        graph = JSON.parse(p.graph);
        const schedule = await env.DB.prepare('SELECT zone FROM schedules WHERE workspace=? AND workflow=?').bind(s.workspace, workflow).first<{ zone: string }>();
        runZone = schedule?.zone ?? zone;
      }
      const run = await beginRun({ env, workspace: s.workspace, owner: s.owner, graph, mode, input, version, zone: runZone && validSchedule({ days: [1], time: '09:00', zone: runZone, active: false }) ? runZone : 'UTC' });
      ctx.waitUntil(run.execute());
      return json({ id: run.id }, 202);
    }
  }
  if (route === 'notes' && method === 'GET') {
    requireOwner(s);
    if (id) {
      const note = await env.DB.prepare('SELECT id,run,title,body,created FROM notes WHERE workspace=? AND id=?').bind(s.workspace, id).first();
      if (!note) throw new HttpError('Note not found.', 404);
      return json(note);
    }
    const text = (url.searchParams.get('q') || '').slice(0, 100).toLowerCase();
    const { results } = await env.DB.prepare('SELECT id,run,title,body,created FROM notes WHERE workspace=? AND (instr(lower(title),?) OR instr(lower(body),?) OR ?=\'\') ORDER BY created DESC LIMIT 50').bind(s.workspace, text, text, text).all();
    return json(results);
  }
  throw new HttpError('This route was not found.', 404);
}
export async function scheduled(env: Env, now: Date, lookbackMinutes = 0) {
  let runsStarted = 0;
  const { results } = await env.DB.prepare('SELECT * FROM schedules WHERE active=1').all<ScheduleRow>();
  for (const row of results) {
    const schedule = readSchedule(row);
    const recent = lookbackMinutes ? nextSchedule(schedule, new Date(now.getTime() - lookbackMinutes * 60_000)) : null;
    const matched = lookbackMinutes ? (recent && Date.parse(recent) <= now.getTime() ? new Date(recent) : null) : now;
    const slot = matched && scheduleSlot(schedule, matched);
    if (!slot) continue;
    const p = await publication(env, row.workspace, row.workflow);
    if (!p) continue;
    const graph = JSON.parse(p.graph) as Graph;
    const claim = await env.DB.prepare('INSERT OR IGNORE INTO schedule_claims VALUES (?,?,?)').bind(row.workspace, row.workflow, slot).run();
    if (!claim.meta.changes || !matched) continue;
    try {
      const run = await beginRun({ env, workspace: row.workspace, owner: true, graph, mode: 'live', input: {}, version: p.version, now: matched, zone: schedule.zone });
      await run.execute();
      runsStarted++;
    } catch (error) {
      await env.DB.prepare("INSERT INTO runs(id,workspace,workflow,version,graph,input,mode,state,created,finished,error) VALUES(?,?,?,?,?,?,'live','failed',?,?,?)")
        .bind(crypto.randomUUID(), row.workspace, row.workflow, p.version, p.graph, '{}', Date.now(), Date.now(), error instanceof HttpError ? error.message : 'Scheduled run could not start.').run();
    }
  }
  const retain = Date.now() - days * bounded(env.HISTORY_DAYS, 14);
  await env.DB.batch([
    env.DB.prepare("UPDATE steps SET state='unknown', error='Run interrupted. Check the destination before retrying.' WHERE state='running' AND run IN (SELECT id FROM runs WHERE state='running' AND claimed<?)").bind(Date.now() - 240_000),
    env.DB.prepare("UPDATE runs SET state='unknown', finished=? WHERE state='running' AND claimed<?").bind(Date.now(), Date.now() - 240_000),
    env.DB.prepare("DELETE FROM runs WHERE created<? AND state!='running'").bind(retain),
    env.DB.prepare('DELETE FROM sessions WHERE expires<?').bind(Date.now()),
    env.DB.prepare('DELETE FROM ai_usage WHERE day<?').bind(new Date(Date.now() - days * 2).toISOString().slice(0,10)),
    env.DB.prepare('DELETE FROM schedule_claims WHERE slot<?').bind(new Date(Date.now() - days * 8).toISOString().slice(0,10)),
  ]);
  return runsStarted;
}
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
    try {
      return await api(request, env, ctx, url);
    } catch (error) {
      return json({ error: error instanceof HttpError || error instanceof ProviderError ? error.message : 'Relay could not complete the request.' }, error instanceof HttpError ? error.status : error instanceof ProviderError ? 400 : 500);
    }
  },
  scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) { ctx.waitUntil(scheduled(env, new Date(controller.scheduledTime))); },
};
