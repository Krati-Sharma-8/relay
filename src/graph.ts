export type Block = 'form' | 'doc' | 'rows' | 'ai' | 'format' | 'discord' | 'gmail' | 'note' | 'result' | 'append' | 'schedule';
export type FieldType = 'text' | 'trigger';
export type Config = Record<string, string>;
export type Step = { id: string; type: Block; label: string; x: number; y: number; config: Config };
export type Edge = { id: string; source: string; output: string; target: string; input: string };
export type Graph = { id: string; name: string; nodes: Step[]; edges: Edge[] };
export type Port = { key: string; label: string; type: FieldType; required?: boolean };
export type Fields = Record<string, string>;
export type Status = 'pending' | 'running' | 'completed' | 'failed' | 'unknown' | 'blocked' | 'skipped';
export type StepResult = { node: string; state: Status; output?: Fields; receipt?: Record<string, string>; error?: string };
export type Run = { id: string; workflow: string; version: number | null; graph: Graph; mode: 'preview' | 'live'; state: string; created: number; steps: StepResult[]; error?: string };
export type Schedule = { days: number[]; time: string; zone: string; active: boolean; next?: string };
export const fixture = 'We agreed to launch on Friday. Mira will send the checklist by Thursday. Dev is waiting on a staging login.';
export const digestInstruction = 'Summarize the standup rows as updates and blockers. Keep missing details unknown.';
export const recapInstruction = 'List decisions, actions and blockers. Keep missing owners or deadlines as unknown. Use only the supplied notes.';
const field = (key: string, label: string, required = false, type: FieldType = 'text'): Port => ({ key, label, required, type });
const text = field('text', 'Text');
const trigger = field('trigger', 'Schedule signal', false, 'trigger');
export const blocks: Record<Block, { label: string; description: string; family: string; config: Config }> = {
  form: { label: 'Form input', description: 'Collect text from a run form', family: 'input', config: { fields: 'notes', example: '' } },
  doc: { label: 'Read Google Doc', description: 'Read a document or transcript', family: 'input', config: { resource: '', transcript: 'false' } },
  rows: { label: 'Read Google Sheet', description: 'Read rows from a selected tab', family: 'input', config: { resource: '', tab: 'Sheet1', dateColumn: '' } },
  ai: { label: 'AI text', description: 'Summarize or refine with AI', family: 'ai', config: { preset: 'Summarize', prompt: recapInstruction } },
  format: { label: 'Format text', description: 'Combine fields and fixed text', family: 'format', config: { fields: 'body', template: '{{body}}' } },
  discord: { label: 'Post to Discord', description: 'Deliver to a channel webhook', family: 'discord', config: { alias: 'Team updates' } },
  gmail: { label: 'Gmail action', description: 'Create a draft or send email', family: 'gmail', config: { action: 'draft', to: '', subject: 'Meeting follow-up', allowSend: 'false' } },
  note: { label: 'Save note', description: 'Save a copy in Relay Notes', family: 'note', config: { title: 'Meeting recap' } },
  result: { label: 'Show result', description: 'Display a copyable form result', family: 'result', config: {} },
  append: { label: 'Append sheet row', description: 'Write one literal spreadsheet row', family: 'sheets', config: { resource: '', tab: 'Sheet1', fields: 'summary' } },
  schedule: { label: 'Schedule trigger', description: 'Start on selected weekdays', family: 'input', config: {} },
};
export function fieldNames(value: string | undefined, fallback: string) {
  return (value ?? fallback).split(',').map(x => x.trim()).filter(Boolean);
}
export function ports(node: Step): { inputs: Port[]; outputs: Port[] } {
  const custom = (fallback: string) => fieldNames(node.config.fields, fallback).map(key => field(key, key, true));
  const body = field('body', 'Body', true);
  switch (node.type) {
    case 'form': return { inputs: [], outputs: custom('notes') };
    case 'schedule': return { inputs: [], outputs: [trigger] };
    case 'doc': case 'rows': return { inputs: [trigger], outputs: [text] };
    case 'ai': return { inputs: [field('text', 'Source text', true)], outputs: [text] };
    case 'format': return { inputs: custom('body'), outputs: [text] };
    case 'discord': case 'result': return { inputs: [body], outputs: [text] };
    case 'gmail': return { inputs: [body, field('subject', 'Subject')], outputs: [text] };
    case 'note': return { inputs: [body, field('title', 'Title')], outputs: [text] };
    case 'append': return { inputs: custom('summary'), outputs: [text] };
  }
}
export function validation(graph: Graph, limits = { nodes: 20, ai: 3 }): string[] {
  const errors: string[] = [];
  if (!graph.nodes.length) errors.push('Add a step before running.');
  if (graph.nodes.length > limits.nodes) errors.push(`Use at most ${limits.nodes} steps.`);
  if (graph.nodes.filter(n => n.type === 'ai').length > limits.ai) errors.push(`Use at most ${limits.ai} AI steps.`);
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const ids = new Set<string>();
  if (nodes.size !== graph.nodes.length) errors.push('Step identifiers must be unique.');
  const mapped = new Set<string>();
  for (const e of graph.edges) {
    const source = nodes.get(e.source), target = nodes.get(e.target);
    const output = source && ports(source).outputs.find(p => p.key === e.output);
    const input = target && ports(target).inputs.find(p => p.key === e.input);
    const key = `${e.target}:${e.input}`;
    if (ids.has(e.id)) errors.push('Connection identifiers must be unique.');
    ids.add(e.id);
    if (!output || !input) errors.push(`Unknown field ${source?.label ?? e.source}.${e.output} → ${target?.label ?? e.target}.${e.input}.`);
    else if (output.type !== input.type) errors.push(`Incompatible field ${target?.label}.${e.input} expects ${input.type}.`);
    if (mapped.has(key)) errors.push(`${target?.label ?? e.target}.${e.input} has more than one mapping.`);
    mapped.add(key);
  }
  for (const n of graph.nodes) {
    const p = ports(n);
    if (['form', 'format', 'append'].includes(n.type)) {
      const names = fieldNames(n.config.fields, '');
      if (!names.length || names.length > 8 || new Set(names).size !== names.length || names.some(x => !/^[a-zA-Z][\w-]{0,29}$/.test(x) || ['constructor', 'prototype'].includes(x))) errors.push(`${n.label} needs 1–8 distinct field names beginning with a letter.`);
    }
    for (const input of p.inputs) {
      if (input.required && !mapped.has(`${n.id}:${input.key}`)) errors.push(`${n.label}.${input.key} needs an upstream value.`);
    }
    if (n.type === 'format') {
      for (const token of (n.config.template ?? '').matchAll(/{{\s*([\w-]+)\s*}}/g)) {
        if (!p.inputs.some(input => input.key === token[1])) errors.push(`${n.label} uses unknown format field ${token[1]}.`);
      }
    }
  }
  if (levels(graph).flat().length !== graph.nodes.length) errors.push('Connections must be acyclic. Remove the edge that loops back.');
  return errors;
}
export function levels(graph: Graph) {
  const remaining = new Set(graph.nodes.map(n => n.id));
  const order: string[][] = [];
  while (remaining.size) {
    const level = [...remaining].filter(id => !graph.edges.some(e => e.target === id && remaining.has(e.source)));
    if (!level.length) break;
    order.push(level);
    level.forEach(id => remaining.delete(id));
  }
  return order;
}
export function mapping(edges: Edge[], steps: Record<string, StepResult>): Fields {
  return Object.fromEntries(edges.flatMap(e => {
    const value = steps[e.source]?.output?.[e.output];
    return typeof value === 'string' ? [[e.input, value]] : [];
  }));
}
export function format(template: string, values: Fields) {
  return template.replace(/{{\s*([\w-]+)\s*}}/g, (_, key: string) => Object.hasOwn(values, key) ? values[key] : '');
}
export function newStep(type: Block, x: number, y: number, id: string = crypto.randomUUID()): Step {
  return { id, type, label: blocks[type].label, x, y, config: { ...blocks[type].config } };
}
const edge = (source: string, output: string, target: string, input: string): Edge => ({ id: `${source}.${output}-${target}.${input}`, source, output, target, input });
const step = (type: Block, id: string, label: string, x: number, y: number, config: Config = {}) => {
  const n = newStep(type, x, y, id);
  return { ...n, label, config: { ...n.config, ...config } };
};
export const templates: { key: string; name: string; description: string; graph: Graph }[] = [
  { key: 'recap', name: 'Meeting recap', description: 'Turn rough meeting notes into clear decisions, actions, and blockers.', graph: { id: '', name: 'Meeting recap', nodes: [
    step('form', 'notes', 'Meeting notes', 30, 135, { example: fixture }),
    step('ai', 'recap', 'AI recap', 270, 135),
    step('result', 'show', 'Show recap', 510, 135),
  ], edges: [edge('notes', 'notes', 'recap', 'text'), edge('recap', 'text', 'show', 'body')] } },
  { key: 'follow-up', name: 'Meeting follow-up', description: 'Write one recap, then tailor it for Discord, Gmail, and your team notes.', graph: { id: '', name: 'Meeting follow-up', nodes: [
    step('form', 'notes', 'Meeting notes', 20, 170, { example: fixture }),
    step('ai', 'recap', 'AI recap', 230, 170),
    step('format', 'channel', 'Format channel post', 455, 45, { template: 'Team update\n\n{{body}}' }),
    step('format', 'email', 'Format email', 455, 170, { template: 'Hi team,\n\nHere is our meeting follow-up.\n\n{{body}}\n\nThanks!' }),
    step('note', 'note', 'Save note', 455, 295),
    step('discord', 'discord', 'Post to Discord', 690, 45),
    step('gmail', 'mail', 'Create Gmail draft', 690, 170),
  ], edges: [
    edge('notes', 'notes', 'recap', 'text'), edge('recap', 'text', 'channel', 'body'), edge('recap', 'text', 'email', 'body'),
    edge('recap', 'text', 'note', 'body'), edge('channel', 'text', 'discord', 'body'), edge('email', 'text', 'mail', 'body'),
  ] } },
  { key: 'standup', name: 'Weekday standup', description: 'Read today’s sheet rows and share a digest each weekday.', graph: { id: '', name: 'Weekday standup', nodes: [
    step('schedule', 'schedule', 'Weekday trigger', 20, 165),
    step('rows', 'sheet', 'Read standup rows', 240, 165, { dateColumn: 'Date' }),
    step('ai', 'digest', 'AI standup digest', 460, 165, { prompt: digestInstruction }),
    step('discord', 'discord', 'Post to Discord', 680, 95),
    step('note', 'note', 'Save digest', 680, 235, { title: 'Standup digest' }),
  ], edges: [edge('schedule', 'trigger', 'sheet', 'trigger'), edge('sheet', 'text', 'digest', 'text'), edge('digest', 'text', 'discord', 'body'), edge('digest', 'text', 'note', 'body')] } },
];
export function templateCopy(graph: Graph): Graph {
  return {
    ...structuredClone(graph), id: crypto.randomUUID(), name: `${graph.name} copy`,
    nodes: graph.nodes.map(node => {
      const config = { ...node.config };
      for (const key of ['example', 'resource', 'to', 'alias', 'tab', 'allowSend']) delete config[key];
      for (const key of ['template', 'subject', 'title', 'prompt']) {
        if (config[key]) config[key] = config[key]
          .replace(/https?:\/\/\S+/gi, '[link removed]')
          .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[address removed]');
      }
      return { ...node, config };
    }),
  };
}
