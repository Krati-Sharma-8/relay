import { levels, mapping, ports, validation, type Fields, type Graph, type Run, type StepResult } from '../src/graph';
import { bounded, executeStep, fixtureMode, inputLimit, modelEnabled, ProviderError, type Env } from './providers';

type RunRow = { id: string; workspace: string; workflow: string; version: number | null; graph: string; mode: Run['mode']; input: string; state: string; created: number; error?: string };
type StepRow = { node: string; state: StepResult['state']; output: string | null; receipt: string | null; error: string | null };
export class HttpError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
export const graphLimits = (env: Env, owner: boolean) => ({ nodes: bounded(env.MAX_NODES, 20), ai: owner ? bounded(env.MAX_AI_NODES, 3) : Math.min(1, bounded(env.MAX_AI_NODES, 3)) });
export function draftGraph(env: Env, graph: Graph) {
  if (!graph || !validId(graph.id) || typeof graph.name !== 'string' || graph.name.length > 100 || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) throw new HttpError('The workflow data is incomplete.');
  const types = new Set(['form', 'doc', 'rows', 'ai', 'format', 'discord', 'gmail', 'note', 'result', 'append', 'schedule']);
  if (graph.nodes.length > 20 || graph.edges.length > 160 || graph.nodes.some(n =>
    !n || !validId(n.id) || !types.has(n.type) || typeof n.label !== 'string' || n.label.length > 80 ||
    !Number.isFinite(n.x) || !Number.isFinite(n.y) || !n.config || typeof n.config !== 'object' ||
    Object.keys(n.config).length > 14 || Object.entries(n.config).some(([key, value]) =>
      !['fields', 'example', 'resource', 'transcript', 'tab', 'dateColumn', 'preset', 'prompt', 'template', 'alias', 'action', 'to', 'subject', 'allowSend', 'title', 'fixture'].includes(key) ||
      typeof value !== 'string' || value.length > (key === 'example' ? inputLimit(env) : 3_000),
    )) || graph.edges.some(e => !e || !['id','source','target','input','output'].every(key => typeof e[key as keyof typeof e] === 'string'))) throw new HttpError('The workflow contains an invalid step or connection.');
  return graph;
}
export function checkedGraph(env: Env, graph: Graph, owner: boolean) {
  draftGraph(env, graph);
  if (!graph.name.trim() || graph.nodes.some(node => !node.label.trim())) throw new HttpError('Give the workflow and every step a name.');
  const errors = validation(graph, graphLimits(env, owner));
  if (errors.length) throw new HttpError(errors.join(' '));
  return graph;
}
export function validId(value: unknown): value is string { return typeof value === 'string' && /^[\w-]{1,90}$/.test(value); }
function validateInputs(env: Env, graph: Graph, inputs: Fields) {
  const limit = inputLimit(env);
  const fields = graph.nodes.filter(node => node.type === 'form').flatMap(node => ports(node).outputs.map(port => [node, port] as const));
  const output: Fields = {};
  let total = 0;
  for (const [node, port] of fields) {
    const key = `${node.id}.${port.key}`;
    const value = inputs?.[key];
    if (typeof value !== 'string' || !value.trim()) throw new HttpError(`Enter text for ${node.label}.${port.label}.`);
    total += value.length;
    if (total > limit) throw new HttpError(`Keep all form input under ${limit.toLocaleString()} characters.`);
    output[key] = value;
  }
  return output;
}
export async function reserveAI(env: Env, workspace: string, owner: boolean, units: number, now: Date) {
  if (!units || (!fixtureMode(env) && !modelEnabled(env))) return true;
  const day = now.toISOString().slice(0, 10);
  const shared = bounded(env.AI_SHARED_DAILY, 30);
  const reserve = bounded(env.AI_OWNER_RESERVE, 8, shared);
  const visitor = bounded(env.AI_VISITOR_DAILY, 3);
  const result = await env.DB.prepare(`
    INSERT INTO ai_usage(day,workspace,units)
    SELECT ?,?,?
    WHERE (SELECT COALESCE(SUM(units),0) FROM ai_usage WHERE day=?) + ? <= ?
    AND (SELECT COALESCE(SUM(units),0) FROM ai_usage WHERE day=? AND workspace=?) + ? <= ?
    ON CONFLICT(day,workspace) DO UPDATE SET units=units+excluded.units
  `).bind(day, workspace, units, day, units, owner ? shared : shared - reserve, day, workspace, units, owner ? shared : visitor).run();
  return result.meta.changes === 1;
}
function mapStep(row: StepRow): StepResult {
  return { node: row.node, state: row.state, output: row.output ? JSON.parse(row.output) : undefined, receipt: row.receipt ? JSON.parse(row.receipt) : undefined, error: row.error ?? undefined };
}
async function stepStates(env: Env, id: string) {
  const { results } = await env.DB.prepare('SELECT node,state,output,receipt,error FROM steps WHERE run=?').bind(id).all<StepRow>();
  return Object.fromEntries(results.map(row => [row.node, mapStep(row)]));
}
async function updateStep(env: Env, id: string, result: StepResult) {
  await env.DB.prepare('UPDATE steps SET state=?, output=?, receipt=?, error=? WHERE run=? AND node=?')
    .bind(result.state, result.output ? JSON.stringify(result.output) : null, result.receipt ? JSON.stringify(result.receipt) : null, result.error ?? null, id, result.node).run();
}
export async function getRun(env: Env, id: string, workspace: string): Promise<Run> {
  const row = await env.DB.prepare('SELECT * FROM runs WHERE id=? AND workspace=?').bind(id, workspace).first<RunRow>();
  if (!row) throw new HttpError('Run not found.', 404);
  const { id: runId, workflow, version, mode, state, created, error } = row;
  const graph = JSON.parse(row.graph) as Graph;
  const states = await stepStates(env, id);
  return { id: runId, workflow, version, mode, state, created, error, graph, steps: graph.nodes.map(node => states[node.id] ?? { node: node.id, state: 'pending' }) };
}
export async function beginRun(options: {
  env: Env; workspace: string; owner: boolean; graph: Graph; mode: Run['mode']; input: Fields;
  version: number | null; now?: Date; zone?: string; id?: string;
}) {
  const { env, workspace, owner, graph, mode, version, now = new Date(), zone = 'UTC', id = crypto.randomUUID() } = options;
  checkedGraph(env, graph, owner);
  const input = validateInputs(env, graph, options.input);
  const inserted = await env.DB.prepare(`
    INSERT INTO runs(id, workspace, workflow, version, graph, input, mode, state, created, claimed)
    SELECT ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?
    WHERE (SELECT COUNT(*) FROM runs WHERE state='running' AND claimed>?) < ?
    ON CONFLICT(id) DO NOTHING
  `).bind(id, workspace, graph.id, version, JSON.stringify(graph), JSON.stringify({ input, zone, now: now.toISOString() }), mode, Date.now(), Date.now(), Date.now() - 240_000, bounded(env.MAX_CONCURRENT_RUNS, 3)).run();
  if (!inserted.meta.changes) throw new HttpError('All run slots are busy. Try again shortly.', 429);
  try {
    const allowed = await reserveAI(env, workspace, owner, graph.nodes.filter(node => node.type === 'ai').length, now);
    if (!allowed) {
      const reset = new Date(now);
      reset.setUTCHours(24, 0, 0, 0);
      throw new HttpError(`Daily AI allowance reached. Resets ${reset.toISOString().replace('T', ' ').slice(0, 16)} UTC. Open the saved example from Preview to see sample output.`, 429);
    }
    await env.DB.batch(graph.nodes.map(node => env.DB.prepare("INSERT INTO steps(run,node,state) VALUES (?,?,'pending')").bind(id, node.id)));
  } catch (error) {
    await env.DB.prepare('DELETE FROM runs WHERE id=?').bind(id).run();
    throw error;
  }
  return { id, execute: () => executeRun(env, id, workspace) };
}
export async function executeRun(env: Env, id: string, workspace: string) {
  const row = await env.DB.prepare('SELECT * FROM runs WHERE id=? AND workspace=?').bind(id, workspace).first<RunRow>();
  if (!row) return;
  const graph = JSON.parse(row.graph) as Graph;
  const { input, zone, now } = JSON.parse(row.input) as { input: Fields; zone: string; now: string };
  const states = await stepStates(env, id);
  try {
    for (const level of levels(graph)) {
      await Promise.all(level.map(async nodeId => {
        const current = states[nodeId];
        if (current?.state !== 'pending') return;
        const node = graph.nodes.find(step => step.id === nodeId)!;
        const edges = graph.edges.filter(e => e.target === nodeId);
        const sources = edges.map(e => states[e.source]?.state);
        if (sources.some(s => s === 'skipped')) {
          const skipped: StepResult = { node: nodeId, state: 'skipped', error: 'Upstream step had no matching data.' };
          await updateStep(env, id, skipped);
          states[nodeId] = skipped;
          return;
        }
        if (sources.some(s => s !== 'completed')) {
          const blocked: StepResult = { node: nodeId, state: 'blocked', error: 'Waiting on a successful upstream step.' };
          await updateStep(env, id, blocked);
          states[nodeId] = blocked;
          return;
        }
        const claimed = await env.DB.prepare("UPDATE steps SET state='running' WHERE run=? AND node=? AND state='pending'").bind(id, nodeId).run();
        if (!claimed.meta.changes) return;
        try {
          const values = mapping(edges, states);
          for (const port of ports(node).inputs) {
            if (port.required && !Object.hasOwn(values, port.key)) throw new ProviderError(`${node.label}.${port.key} did not receive a value.`);
          }
          states[nodeId] = await executeStep({ env, workspace, run: id, node, values, input, mode: row.mode, now: new Date(now), zone });
        } catch (error) {
          states[nodeId] = {
            node: nodeId, state: error instanceof ProviderError && error.unknown ? 'unknown' : 'failed',
            error: error instanceof ProviderError ? error.message : 'The step could not complete. Check its settings and retry.',
          };
        }
        await updateStep(env, id, states[nodeId]);
      }));
    }
    const statesNow = Object.values(await stepStates(env, id)).map(step => step.state);
    const state = statesNow.includes('unknown') ? 'unknown' : statesNow.includes('failed') ? 'partial' : statesNow.includes('skipped') ? 'skipped' : 'completed';
    await env.DB.prepare('UPDATE runs SET state=?, finished=? WHERE id=?').bind(state, Date.now(), id).run();
  } catch {
    await env.DB.prepare("UPDATE runs SET state='unknown', finished=?, error='Run interrupted. Check the destination before retrying any in-flight write.' WHERE id=?").bind(Date.now(), id).run();
  }
}
export async function retryRun(env: Env, workspace: string, id: string, nodeId: string, confirmed: boolean) {
  const run = await getRun(env, id, workspace);
  const target = run.steps.find(step => step.node === nodeId);
  if (run.mode !== 'live' || !target || !['failed','unknown'].includes(target.state)) throw new HttpError('Only failed or unknown live steps can be retried.');
  if (target.state === 'unknown' && !confirmed) throw new HttpError('Check the destination and confirm before retrying.');
  const claim = await env.DB.prepare("UPDATE runs SET state='running', claimed=?, finished=NULL, error=NULL WHERE id=? AND state!='running' AND (SELECT COUNT(*) FROM runs WHERE state='running' AND claimed>?) < ?")
    .bind(Date.now(), id, Date.now() - 240_000, bounded(env.MAX_CONCURRENT_RUNS, 3)).run();
  if (!claim.meta.changes) throw new HttpError('Another attempt is running or all run slots are busy.', 409);
  const descendants = new Set([nodeId]);
  for (const level of levels(run.graph)) for (const node of level) if (run.graph.edges.some(e => e.target === node && descendants.has(e.source))) descendants.add(node);
  try {
    if (run.graph.nodes.find(node => node.id === nodeId)?.type === 'ai' && !await reserveAI(env, workspace, true, 1, new Date())) throw new HttpError('Daily AI allowance reached.', 429);
    await env.DB.batch([...descendants].map(node => env.DB.prepare("UPDATE steps SET state='pending',error=NULL,output=NULL,receipt=NULL WHERE run=? AND node=? AND state IN ('blocked','failed','unknown')").bind(id, node)));
  } catch (error) {
    await env.DB.prepare('UPDATE runs SET state=?, finished=? WHERE id=?').bind(run.state, Date.now(), id).run();
    throw error;
  }
  return () => executeRun(env, id, workspace);
}
