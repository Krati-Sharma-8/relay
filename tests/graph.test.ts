import { describe, expect, it } from 'vitest';
import { format, levels, mapping, newStep, templateCopy, templates, validation, type Graph, type StepResult } from '../src/graph';
import { localClock, nextSchedule, scheduleSlot, sheetText, validSchedule } from '../server/schedule';

describe('workflow graph', () => {
  it.each(templates)('validates $name', ({ graph }) => expect(validation(graph)).toEqual([]));
  it('puts a join after both upstream branches', () => {
    const graph = structuredClone(templates[1].graph);
    graph.nodes.push(newStep('format', 0, 0, 'join'));
    graph.nodes.at(-1)!.config = { fields: 'chat, email', template: '{{chat}} + {{email}}' };
    graph.edges.push({ id: 'j1', source: 'channel', output: 'text', target: 'join', input: 'chat' }, { id: 'j2', source: 'email', output: 'text', target: 'join', input: 'email' });
    expect(validation(graph)).toEqual([]);
    expect(levels(graph).at(-1)).toContain('join');
    const state = { channel: { node: 'channel', state: 'completed', output: { text: 'Discord update' } }, email: { node: 'email', state: 'completed', output: { text: 'Gmail update' } } } satisfies Record<string, StepResult>;
    expect(format('{{chat}} + {{email}}', mapping(graph.edges.slice(-2), state))).toBe('Discord update + Gmail update');
  });
  it('rejects cycles, missing fields, and bad types with useful labels', () => {
    const graph: Graph = structuredClone(templates[1].graph);
    graph.nodes.push(newStep('schedule', 0, 0, 'clock'));
    graph.edges = graph.edges.filter(e => e.target !== 'mail' && e.target !== 'recap');
    graph.edges.push({ id: 'wrong', source: 'clock', output: 'trigger', target: 'recap', input: 'text' },
      { id: 'cycle', source: 'channel', output: 'text', target: 'channel', input: 'body' });
    expect(validation(graph).join(' ')).toMatch(/Incompatible field AI recap.text.*Create Gmail draft.body needs.*acyclic/);
  });
  it('enforces limits and rejects unknown chips', () => {
    const graph = structuredClone(templates[1].graph);
    graph.nodes.find(n => n.id === 'channel')!.config.template = '{{missing}}';
    expect(validation(graph, { nodes: 2, ai: 0 }).join(' ')).toMatch(/at most 2 steps.*at most 0 AI steps.*unknown format field missing/);
  });
  it('clears old input and provider settings when copying a template', () => {
    const graph = structuredClone(templates[1].graph);
    graph.nodes.find(n => n.id === 'mail')!.config = { action: 'send', allowSend: 'true', to: 'test@example.com', subject: 'Contact test@example.com' };
    graph.nodes.push({ ...newStep('doc', 0, 0, 'source'), config: { resource: 'private-id' } });
    const clone = JSON.stringify(templateCopy(graph));
    expect(clone).not.toMatch(/example\.com|private-id|We agreed|allowSend/);
  });
});

describe('scheduled time and sheet dates', () => {
  const schedule = { days: [1], time: '09:00', zone: 'Asia/Kolkata', active: true };
  it('matches India local Monday after a UTC day boundary', () => {
    const late = new Date('2026-12-06T20:30:00Z');
    expect(localClock(late, schedule.zone)).toMatchObject({ weekday: 1, day: '2026-12-07' });
    expect(nextSchedule(schedule, late)).toBe('2026-12-07T03:30:00.000Z');
    expect(scheduleSlot(schedule, new Date('2026-12-07T03:30:59Z'))).toBe('2026-12-07T09:00');
  });
  it('maps both hours at a fall-back boundary to the same claim key', () => {
    const local = { days: [0], time: '01:30', zone: 'America/New_York', active: true };
    expect(scheduleSlot(local, new Date('2026-11-01T05:30:00Z'))).toBe(scheduleSlot(local, new Date('2026-11-01T06:30:00Z')));
  });
  it('handles a paused schedule and an invalid zone', () => {
    expect(scheduleSlot({ ...schedule, active: false }, new Date('2026-12-07T03:30:00Z'))).toBeUndefined();
    expect(validSchedule({ ...schedule, zone: 'Bad/Zone' })).toBe(false);
  });
  it('filters ISO dates and handles no matching rows', () => {
    const rows = [['Date','Update'], ['2026-12-07','Checklist ready'], ['2026-12-06','Older row']];
    expect(sheetText(rows, 'Date','2026-12-07')).toBe('Date: 2026-12-07 · Update: Checklist ready');
    expect(sheetText(rows, 'Date','2026-12-08')).toBe('');
    expect(() => sheetText(rows, 'Missing','2026-12-07')).toThrow(/Missing/);
  });
});
