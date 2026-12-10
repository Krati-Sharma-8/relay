import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Background, BaseEdge, Controls, Handle, MarkerType, Position, ReactFlow, getSmoothStepPath,
  type Connection, type Edge as FlowEdge, type EdgeProps, type Node as FlowNode, type NodeProps, type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  ArrowDown, ArrowLeft, ArrowRight, ChevronDown, ChevronRight, Copy, ExternalLink, GitBranch, Maximize, Play,
  Plus, Save, Settings2, Trash2, X,
} from 'lucide-react';
import { api, type Published, type Viewer } from './api';
import {
  blocks, fieldNames, newStep, ports, recapInstruction, validation,
  type Block, type Edge, type Fields, type Graph, type Run, type Step,
} from './graph';
import { BlockIcon, Status, Upload } from './ui';

type CanvasNode = FlowNode<{ step: Step; state?: string; connected: string[] }>;
function CanvasCard({ data, selected }: NodeProps<CanvasNode>) {
  const { step, state, connected } = data;
  const { inputs, outputs } = ports(step);
  const handles = (output: boolean) => (output ? outputs : inputs).map((port, index, list) =>
    <Handle key={port.key} type={output ? 'source' : 'target'} position={output ? Position.Right : Position.Left} id={port.key}
      className={`${connected.includes(`${output ? 'out' : 'in'}:${port.key}`) ? 'port-connected' : ''} ${port.type === 'trigger' ? 'trigger-port' : ''}`}
      aria-label={`${step.label} ${output ? 'output' : 'input'} ${port.label}`} title={port.label}
      style={{ top: `${((index + 1) / (list.length + 1)) * 100}%` }} />);
  return <div className={`canvas-card family-${blocks[step.type].family}${selected ? ' selected' : ''}`}>
    {handles(false)}<BlockIcon type={step.type} /><div><strong>{step.label}</strong><small>{blocks[step.type].label}</small></div>
    {state && state !== 'pending' && <span className={`node-state node-state-${state}`} title={state} />}
    {handles(true)}
  </div>;
}
function CanvasWire(props: EdgeProps) {
  const [d] = getSmoothStepPath({ ...props, borderRadius: 16, offset: 16 });
  return <BaseEdge path={d} markerEnd={props.markerEnd} style={props.style} />;
}
const nodeTypes = { relay: CanvasCard };
const edgeTypes = { relay: CanvasWire };
const paletteGroups: { name: string; types: Block[] }[] = [
  { name: 'INPUTS', types: ['form', 'doc', 'rows', 'schedule'] },
  { name: 'TRANSFORM', types: ['ai', 'format'] },
  { name: 'DESTINATIONS', types: ['discord', 'gmail', 'note', 'append', 'result'] },
];

async function selectGoogleFile(type: Block, onPick: (file: string) => void) {
  const { token, key, project } = await api<{ token: string; key: string; project: string }>('picker');
  if (!window.gapi) await new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Google Picker could not load.'));
    document.getElementsByTagName('head')[0].appendChild(script);
  });
  return new Promise<void>((resolve, reject) => {
    window.gapi.load('picker', {
      callback: () => {
        const picker = window.google.picker;
        new picker.PickerBuilder().setAppId(project).setDeveloperKey(key).setOAuthToken(token).setOrigin(window.location.origin)
          .addView(type === 'doc' ? picker.ViewId.DOCUMENTS : picker.ViewId.SPREADSHEETS)
          .setCallback((data: { action: string; docs?: { id: string }[] }) => {
            if (data.action === picker.Action.PICKED && data.docs?.[0]) { onPick(data.docs[0].id); resolve(); }
            if (data.action === picker.Action.CANCEL) resolve();
          }).build().setVisible(true);
      },
      onerror: () => reject(new Error('Google Picker could not load.')),
    });
  });
}
declare global {
  interface Window {
    gapi: { load: (name: string, options: { callback: () => void; onerror: () => void }) => void };
    google: { picker: {
      PickerBuilder: new () => GooglePickerBuilder;
      ViewId: { DOCUMENTS: string; SPREADSHEETS: string };
      Action: { PICKED: string; CANCEL: string };
    } };
  }
}
interface GooglePickerBuilder {
  setAppId(v: string): this; setDeveloperKey(v: string): this; setOAuthToken(v: string): this;
  setOrigin(v: string): this; addView(v: string): this;
  setCallback(v: (data: { action: string; docs?: { id: string }[] }) => void): this;
  build(): { setVisible(value: boolean): void };
}
function Settings({ node, graph, edit, connect, remove, duplicate, close, onError, openConnections }: {
  node: Step; graph: Graph; edit: (node: Step) => void; connect: (edge: Edge) => void;
  remove: () => void; duplicate: () => void; close: () => void; onError: (message: string) => void; openConnections: () => void;
}) {
  const options = ports(node);
  const config = node.config;
  const [tabs, setTabs] = useState<{ resource: string; titles: string[] }>();
  const [loadingTabs, setLoadingTabs] = useState(false);
  const patch = (key: string, value: string) => edit({ ...node, config: { ...config, [key]: value } });
  const input = (label: string, key: string, placeholder = '', gutter?: string) => <label className="field"><span>{label}</span>
    <input value={config[key] ?? ''} placeholder={placeholder} onChange={e => patch(key, e.target.value)} />{gutter && <small>{gutter}</small>}</label>;
  const long = (label: string, key: string, rows = 5) => <label className="field"><span>{label}</span>
    <textarea rows={rows} value={config[key] ?? ''} onChange={e => patch(key, e.target.value)} /></label>;
  const check = (label: string, key: string) => <label className="check-field"><input type="checkbox" checked={config[key] === 'true'} onChange={e => patch(key, String(e.target.checked))} />{label}</label>;
  return <section className="settings" aria-label="Step settings">
    <div className="drawer-top"><span><Settings2 size={16} /> Step settings</span><button className="icon-button" aria-label="Close step settings" onClick={close}><X size={17} /></button></div>
    <div className="drawer-body">
      <div className="selected-heading"><BlockIcon type={node.type} /><div><h2>{node.label}</h2><p>{blocks[node.type].description}</p></div></div>
      <label className="field"><span>Step name</span><input maxLength={80} value={node.label} onChange={e => edit({ ...node, label: e.target.value })} /></label>
      {['form','format','append'].includes(node.type) && input('Field names', 'fields', 'body, title', 'Separate field names with commas.')}
      {node.type === 'form' && <>{long('Starting text', 'example')}<Upload name="starting text" update={value => patch('example', value)} onError={onError} /></>}
      {node.type === 'ai' && <><label className="field"><span>Preset</span><select value={config.preset} onChange={e => edit({ ...node, config: { ...config, preset: e.target.value, prompt: e.target.value === 'Refine' ? 'Improve clarity while preserving the facts and tone.' : recapInstruction } })}><option>Summarize</option><option>Refine</option></select></label>{long('Instructions', 'prompt', 7)}</>}
      {node.type === 'format' && <>{long('Format string', 'template')}<div className="chips">{options.inputs.map(port =>
        <button key={port.key} className="chip" title={`Insert ${port.key}`} onClick={() => patch('template', `${config.template ?? ''}{{${port.key}}}`)}><Plus size={12} />{port.label}</button>)}</div></>}
      {node.type === 'discord' && <>
        {input('Preview channel label', 'alias', 'Team updates', 'Published runs use the webhook saved in your workspace.')}
        <button className="button secondary full" onClick={openConnections}>Configure Discord webhook</button>
      </>}
      {node.type === 'gmail' && <>
        <button className="button secondary full" onClick={openConnections}>Manage Gmail connection</button>
        <label className="field"><span>Gmail action</span><select value={config.action} onChange={e => edit({ ...node, label: e.target.value === 'send' ? 'Send email' : 'Create Gmail draft', config: { ...config, action: e.target.value, allowSend: 'false' } })}><option value="draft">Create draft</option><option value="send">Send email</option></select></label>
        <label className="field"><span>Recipient</span><input type="email" value={config.to ?? ''} placeholder="stakeholders@example.com" onChange={e => edit({ ...node, config: { ...config, to: e.target.value, allowSend: 'false' } })} /></label>
        {input('Default subject', 'subject', 'Meeting follow-up')}
        {config.action === 'send' && check('Allow live sending to this recipient, including scheduled runs', 'allowSend')}
      </>}
      {node.type === 'note' && input('Default note title', 'title', 'Meeting recap')}
      {['doc','rows','append'].includes(node.type) && <>
        <button className="text-button connection-link" onClick={openConnections}>Manage Google connection</button>
        <button className="button secondary full" onClick={() => selectGoogleFile(node.type, value => patch('resource', value)).catch(error => onError(error.message))}><ExternalLink size={15} /> Choose Google file</button>
        {input('Selected Google file ID', 'resource', 'Select a file or paste its ID')}
        {node.type === 'doc' && <label className="check-field"><input type="checkbox" checked={config.transcript === 'true'} onChange={e => edit({ ...node, label: e.target.checked ? 'Read transcript document' : 'Read Google Doc', config: { ...config, transcript: String(e.target.checked) } })} />Read transcript document</label>}
        {node.type !== 'doc' && <>
          {tabs && tabs.resource === config.resource && tabs.titles.length ? <label className="field"><span>Sheet tab</span><select value={config.tab} onChange={e => patch('tab', e.target.value)}>{tabs.titles.map(title => <option key={title}>{title}</option>)}</select></label> : input('Tab name', 'tab', 'Sheet1')}
          {config.resource && <button className="text-button" disabled={loadingTabs} onClick={async () => {
            setLoadingTabs(true);
            try {
              const titles = await api<string[]>(`google-sheets/${encodeURIComponent(config.resource)}/tabs`);
              setTabs({ resource: config.resource, titles });
              if (titles.length && !titles.includes(config.tab)) patch('tab', titles[0]);
            } catch (error) { onError((error as Error).message); }
            finally { setLoadingTabs(false); }
          }}>{loadingTabs ? 'Loading tabs…' : 'Load sheet tabs'}</button>}
        </>}
        {node.type === 'rows' && input('Date column', 'dateColumn', 'Date', 'Use ISO dates (YYYY-MM-DD) in the sheet.')}
      </>}
      {node.type === 'schedule' && <p className="muted small">Set weekdays, time, and timezone in Schedule after publishing.</p>}
      {options.inputs.length > 0 && <div className="mapping">
        <h3><GitBranch size={15} /> Input mappings</h3>
        {options.inputs.map(port => {
          const current = graph.edges.find(e => e.target === node.id && e.input === port.key);
          const sources = graph.nodes.filter(n => n.id !== node.id).flatMap(n =>
            ports(n).outputs.filter(o => o.type === port.type).map(o => ({ source: n.id, output: o.key, label: `${n.label} · ${o.label}` })));
          return <label className="field" key={port.key}><span>{port.label}{port.required && <span className="required"> *</span>}</span>
            <select aria-label={`Connect to ${port.label}`} value={current ? `${current.source}:${current.output}` : ''} onChange={e => {
              const [source, output] = e.target.value.split(':');
              connect({ id: crypto.randomUUID(), source, output, target: node.id, input: port.key });
            }}><option value="">Choose upstream field</option>{sources.map(s => <option key={`${s.source}:${s.output}`} value={`${s.source}:${s.output}`}>{s.label}</option>)}</select>
          </label>;
        })}
      </div>}
      <div className="settings-actions"><button className="button secondary" onClick={duplicate}><Copy size={15} /> Duplicate</button><button className="button danger" onClick={remove}><Trash2 size={15} /> Remove</button></div>
    </div>
  </section>;
}
export function ResultPanel({ run, onRetry, onNote }: { run: Run; onRetry?: (node: string, confirmed: boolean) => void; onNote: (id: string) => void }) {
  const [confirmed, confirm] = useState<string[]>([]);
  const [copied, setCopied] = useState('');
  const destinations: Block[] = ['discord', 'gmail', 'note', 'append', 'result'];
  const graphNodes = new Map(run.graph.nodes.map(n => [n.id, n]));
  const relevant = run.steps.filter(step => destinations.includes(graphNodes.get(step.node)?.type ?? 'form') || ['failed','unknown','blocked','skipped'].includes(step.state));
  return <div className="result-panel">
    <div className="section-head result-heading"><div><h3>{run.mode === 'preview' ? 'Destination preview' : 'Run results'}</h3><p>{run.mode === 'preview' ? 'Preview makes zero external writes.' : `Published v${run.version} · ${run.graph.name}`}</p></div><Status state={run.state} /></div>
    {run.error && <div className="error-box" role="alert">{run.error}</div>}
    <div className="step-progress" aria-label="Step progress">{run.steps.map(step => <span key={step.node}>{graphNodes.get(step.node)?.label}<Status state={step.state} /></span>)}</div>
    {relevant.length > 0 && <div className="receipt-grid">{relevant.map(step => {
      const node = graphNodes.get(step.node);
      if (!node) return null;
      const receipt = step.receipt;
      return <article className="receipt" key={step.node}>
        <div className="receipt-header"><BlockIcon type={node.type} size={16} /><div><h4>{receipt?.destination || node.label}</h4><p>{receipt?.mode || blocks[node.type].label}</p></div><Status state={step.state} /></div>
        {step.error && <p className="receipt-error">{step.error}</p>}
        {receipt?.to && <p><strong>To</strong> {receipt.to}</p>}
        {receipt?.subject && <p><strong>Subject</strong> {receipt.subject}</p>}
        {receipt?.title && <p><strong>Title</strong> {receipt.title}</p>}
        {receipt?.reference && <p><strong>Reference</strong> {receipt.reference}</p>}
        {receipt?.rows && <p><strong>Rows added</strong> {receipt.rows}</p>}
        {receipt?.reason && <p>{receipt.reason}</p>}
        {(receipt?.body !== undefined || receipt?.row !== undefined) && <pre>{receipt?.body ?? receipt?.row}</pre>}
        {receipt?.body !== undefined && node.type === 'result' && <button className="text-button" onClick={async () => { await navigator.clipboard.writeText(receipt.body); setCopied(step.node); }}><Copy size={14} />{copied === step.node ? 'Copied' : 'Copy result'}</button>}
        {receipt?.note && <button className="text-button" onClick={() => onNote(receipt.note)}>Open saved note <ArrowRight size={14} /></button>}
        {step.state === 'unknown' && onRetry && <label className="check-field"><input type="checkbox" checked={confirmed.includes(step.node)} onChange={e => confirm(e.target.checked ? [...confirmed, step.node] : confirmed.filter(item => item !== step.node))} />I checked the destination and want to retry.</label>}
        {onRetry && ['failed','unknown'].includes(step.state) && <button className="button secondary" disabled={run.state === 'running' || (step.state === 'unknown' && !confirmed.includes(step.node))} onClick={() => onRetry(step.node, confirmed.includes(step.node))}>Retry step</button>}
      </article>;
    })}</div>}
  </div>;
}
export function RunForm({ graph, version, preview, values, change, start, busy, run, error, onError, onRetry, onNote }: {
  graph: Graph; version?: number; preview: boolean; values: Fields; change: (key: string, value: string) => void;
  start: () => void; busy: boolean; run: Run | null; error: string; onError: (message: string) => void;
  onRetry?: (node: string, confirmed: boolean) => void; onNote: (id: string) => void;
}) {
  const [example, setExample] = useState('');
  return <section className="run-form">
    <div className="run-form-heading"><div><h2>{preview ? 'Preview workflow' : graph.name}</h2><p>{preview ? 'Try your draft with sample sources and preview destinations.' : `Private run form · Published v${version}`}</p></div><button className="button primary" onClick={start} disabled={busy}><Play size={16} />{busy ? 'Running…' : preview ? 'Run preview' : 'Run published version'}</button></div>
    <div className="form-inputs">{graph.nodes.filter(n => n.type === 'form').flatMap(n => ports(n).outputs.map(port => {
      const key = `${n.id}.${port.key}`;
      return <div key={key} className="form-source"><label className="field"><span>{n.label} · {port.label}</span>
        <textarea rows={4} value={values[key] ?? (ports(n).outputs[0]?.key === port.key ? n.config.example ?? '' : '')} placeholder="Paste text for this run" onChange={e => change(key, e.target.value)} /></label>
        <Upload name={port.label} update={value => change(key, value)} onError={onError} />
      </div>;
    }))}</div>
    {error && <div className="error-box" role="alert">{error}</div>}
    {preview && <button className="text-button example-link" onClick={() => api<{ recap: string }>('example').then(data => setExample(example ? '' : data.recap)).catch(e => onError(e.message))}>{example ? 'Hide saved example' : 'Open saved example'} <ChevronDown size={14} /></button>}
    {example && <div className="saved-example"><strong>Saved fixture example</strong><pre>{example}</pre></div>}
    {run && <ResultPanel run={run} onRetry={onRetry} onNote={onNote} />}
  </section>;
}
export function runValues(graph: Graph, values: Fields): Fields {
  return Object.fromEntries(graph.nodes.filter(n => n.type === 'form').flatMap(n => ports(n).outputs.map((p, index) => {
    const key = `${n.id}.${p.key}`;
    return [key, values[key] ?? (index === 0 ? n.config.example ?? '' : '')];
  })));
}
export function Builder({ graph, viewer, published, update, save, publish, back, openForm, openSchedule, openConnections, values, changeValues, startRun, run, busy, error, onError, onNote, requireOwner }: {
  graph: Graph; viewer: Viewer; published: Published | null; update: (graph: Graph) => void; save: () => void;
  publish: () => void; back: () => void; openForm: () => void; openSchedule: () => void; openConnections: () => void; values: Fields;
  changeValues: (key: string, value: string) => void; startRun: () => void; run: Run | null; busy: boolean;
  error: string; onError: (message: string) => void; onNote: (id: string) => void; requireOwner: () => void;
}) {
  const [selected, select] = useState<string | null>(null);
  const [pane, setPane] = useState<'preview' | null>(null);
  const [adding, setAdding] = useState(false);
  const [flow, setFlow] = useState<ReactFlowInstance<CanvasNode, FlowEdge> | null>(null);
  const [from, setFrom] = useState<string | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const selectedNode = graph.nodes.find(n => n.id === selected);
  const limit = { nodes: 20, ai: viewer.owner ? 3 : 1 };
  const invalid = useMemo(() => validation(graph, limit), [graph, viewer.owner]);
  const nodeIds = graph.nodes.map(n => n.id).join(',');
  const stateByNode = new Map(run?.steps.map(step => [step.node, step.state]));
  const nodes: CanvasNode[] = graph.nodes.map(step => ({
    id: step.id, type: 'relay', position: positions[step.id] ?? { x: step.x, y: step.y },
    data: { step, state: stateByNode.get(step.id), connected: graph.edges.flatMap(e =>
      e.source === step.id ? [`out:${e.output}`] : e.target === step.id ? [`in:${e.input}`] : []) },
    selected: step.id === selected,
  }));
  const edges: FlowEdge[] = graph.edges.map(e => {
    const active = e.source === selected || e.target === selected;
    const color = active ? '#775071' : '#b99d95';
    return { ...e, type: 'relay', sourceHandle: e.output, targetHandle: e.input, style: { stroke: color, strokeWidth: active ? 2.6 : 1.6 }, markerEnd: { type: MarkerType.ArrowClosed, color, width: 15, height: 15 }, ariaLabel: `${e.output} to ${e.input}` };
  });
  useEffect(() => {
    if (!flow || !nodeIds) return;
    const timer = setTimeout(() => void flow.fitView({ padding: 0.15, maxZoom: 1.06, duration: 0 }), 60);
    return () => clearTimeout(timer);
  }, [flow, nodeIds, Boolean(selectedNode), pane]);
  useEffect(() => { if (pane) previewRef.current?.scrollIntoView({ block: 'nearest' }); }, [pane]);
  function add(type: Block, original?: Step) {
    if (graph.nodes.length >= limit.nodes || (type === 'ai' && graph.nodes.filter(n => n.type === 'ai').length >= limit.ai)) {
      onError(`This workflow can contain up to ${limit.nodes} steps and ${limit.ai} AI steps.`);
      return;
    }
    const number = graph.nodes.length;
    const step = newStep(type, original ? original.x + 40 : 20 + (number % 4) * 210, original ? original.y + 110 : 45 + Math.floor(number / 4) * 125);
    const copy = original ? { ...step, label: `${original.label.slice(0, 74)} copy`, config: { ...original.config } } : step;
    update({ ...graph, nodes: [...graph.nodes, copy] });
    select(copy.id);
    setAdding(false);
  }
  function edit(node: Step) {
    const before = graph.nodes.find(n => n.id === node.id)!;
    const oldFields = fieldNames(before.config.fields, '');
    const newFields = fieldNames(node.config.fields, '');
    let related = graph.edges;
    if (before.config.fields !== node.config.fields && newFields.length === oldFields.length && newFields.every(name => /^[a-zA-Z][\w-]*$/.test(name))) {
      const replacements = Object.fromEntries(oldFields.map((name, index) => [name, newFields[index]]));
      related = graph.edges.map(e => ({ ...e, output: e.source === node.id && node.type === 'form' ? replacements[e.output] ?? e.output : e.output,
        input: e.target === node.id && node.type !== 'form' ? replacements[e.input] ?? e.input : e.input }));
      if (node.type === 'format') node = { ...node, config: { ...node.config, template: (node.config.template ?? '').replace(/{{\s*([\w-]+)\s*}}/g, (token, key) => Object.hasOwn(replacements, key) ? `{{${replacements[key]}}}` : token) } };
    }
    update({ ...graph, nodes: graph.nodes.map(n => n.id === node.id ? node : n), edges: related });
  }
  function connect(e: Edge) {
    const others = graph.edges.filter(edge => edge.target !== e.target || edge.input !== e.input);
    update({ ...graph, edges: e.source ? [...others, e] : others });
  }
  function flowConnect(c: Connection) {
    if (c.sourceHandle && c.targetHandle) connect({ id: crypto.randomUUID(), source: c.source, target: c.target, output: c.sourceHandle, input: c.targetHandle });
  }
  function remove(id: string) {
    update({ ...graph, nodes: graph.nodes.filter(n => n.id !== id), edges: graph.edges.filter(e => e.source !== id && e.target !== id) });
    select(null);
  }
  return <div className="builder">
    <header className="builder-header">
      <button className="icon-button back-button" aria-label="Back to workflows" onClick={back}><ArrowLeft size={19} /></button>
      <div className="builder-title"><input aria-label="Workflow name" value={graph.name} maxLength={100} onChange={e => update({ ...graph, name: e.target.value })} /><span>{published ? `Published v${published.version}` : 'Draft workflow'}</span></div>
      <div className="builder-actions">
        <button className="button secondary" onClick={save}><Save size={15} /><span>Save draft</span></button>
        <button className="button secondary" onClick={openSchedule}><span>Schedule</span></button>
        {published && <button className="button secondary" onClick={openForm}>Run form <ArrowRight size={15} /></button>}
        <button className="button primary" onClick={viewer.owner ? publish : requireOwner}><span>Publish</span><ChevronRight size={16} /></button>
      </div>
    </header>
    <div className={`builder-layout${selectedNode ? ' has-settings' : ''}`}>
      <aside className={`palette${adding ? ' palette-open' : ''}`}>
        <div className="palette-heading"><h2>Steps</h2><p>Click or drag a step onto the canvas.</p></div>
        {paletteGroups.map(group => <div className="palette-group" key={group.name}><h3>{group.name}</h3>
          {group.types.map(type => <button key={type} className="palette-item" draggable aria-label={`Add ${blocks[type].label}`}
            onDragStart={e => e.dataTransfer.setData('text/relay-step', type)} onClick={() => add(type)}><BlockIcon type={type} size={15} /><span>{blocks[type].label}</span><Plus size={14} /></button>)}
        </div>)}
      </aside>
      <main className={`canvas-panel${pane ? ' preview-open' : ''}`}>
        <div className="canvas-toolbar"><span><GitBranch size={16} /> Workflow canvas</span><div>
          <button className="button secondary mobile-add" onClick={() => setAdding(!adding)}><Plus size={15} /> Add step</button>
          <button className="icon-button fit-button" aria-label="Fit workflow to view" onClick={() => flow?.fitView({ padding: 0.15, maxZoom: 1.06 })}><Maximize size={16} /></button>
          <button className="button preview-button" onClick={() => setPane(pane ? null : 'preview')}><Play size={15} /> Preview {pane ? <ArrowDown size={14} /> : <ChevronRight size={14} />}</button>
        </div></div>
        <div className={`flow-canvas${from ? ' connecting' : ''}`} onDragOver={e => e.preventDefault()} onDrop={e => {
          e.preventDefault();
          const type = e.dataTransfer.getData('text/relay-step') as Block;
          if (!Object.hasOwn(blocks, type) || !flow) return;
          if (graph.nodes.length >= limit.nodes || (type === 'ai' && graph.nodes.filter(n => n.type === 'ai').length >= limit.ai)) { onError('The workflow step limit was reached.'); return; }
          const point = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
          const step = newStep(type, point.x, point.y);
          update({ ...graph, nodes: [...graph.nodes, step] });
          select(step.id);
        }}>
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} onInit={setFlow}
            onNodeClick={(_, node) => select(node.id)} onPaneClick={() => select(null)}
            onNodesChange={changes => {
              const moves = changes.getByType('position').flatMap(change => change.position ? [[change.id, change.position] as const] : []);
              if (moves.length) setPositions(current => ({ ...current, ...Object.fromEntries(moves) }));
            }}
            onNodeDragStop={(_, node) => {
              update({ ...graph, nodes: graph.nodes.map(n => n.id === node.id ? { ...n, ...node.position } : n) });
            }}
            onConnect={flowConnect} onConnectStart={(_, p) => setFrom(p.nodeId ?? null)} onConnectEnd={() => setFrom(null)}
            isValidConnection={c => {
              const source = graph.nodes.find(n => n.id === c.source), target = graph.nodes.find(n => n.id === c.target);
              return !!source && !!target && source.id !== target.id &&
                ports(source).outputs.find(p => p.key === c.sourceHandle)?.type === ports(target).inputs.find(p => p.key === c.targetHandle)?.type;
            }}
            fitView minZoom={0.25} maxZoom={1.8} nodesDraggable deleteKeyCode={null} proOptions={{ hideAttribution: true }} aria-label="Workflow graph">
            <Background gap={20} size={1} color="#dccfc1" /><Controls showInteractive={false} position="bottom-left" />
          </ReactFlow>
          {!graph.nodes.length && <div className="empty-flow"><BlockIcon type="form" /><h3>Start with an input</h3><p>Add a step from the palette to build your workflow.</p></div>}
          <div className="canvas-meta">{graph.nodes.length} steps · {graph.edges.length} connections</div>
        </div>
        <ol className="mobile-steps" aria-label="Workflow steps">{graph.nodes.map(node => {
          const sources = graph.edges.filter(e => e.target === node.id).map(e => graph.nodes.find(n => n.id === e.source)?.label);
          const destinations = graph.edges.filter(e => e.source === node.id).map(e => graph.nodes.find(n => n.id === e.target)?.label);
          return <li key={node.id}><button onClick={() => select(node.id)}><BlockIcon type={node.type} size={16} /><span><strong>{node.label}</strong><small>{sources.length ? `From ${sources.join(', ')}` : blocks[node.type].label}{destinations.length > 0 && ` · To ${destinations.join(', ')}`}</small></span><ChevronRight size={15} /></button></li>;
        })}</ol>
        {pane && <div className="preview-drawer" ref={previewRef}><button className="icon-button panel-close" aria-label="Close preview" onClick={() => setPane(null)}><X size={17} /></button>
          {invalid.length > 0 && graph.nodes.length > 0 && <p className="validation-hint">{invalid[0]}</p>}
          <RunForm graph={graph} preview values={values} change={changeValues} start={startRun} busy={busy} run={run} error={error} onError={onError} onNote={onNote} />
        </div>}
      </main>
      {selectedNode && <Settings key={selectedNode.id} node={selectedNode} graph={graph} edit={edit} connect={connect} remove={() => remove(selectedNode.id)} duplicate={() => add(selectedNode.type, selectedNode)}
        close={() => select(null)} onError={onError} openConnections={openConnections} />}
    </div>
    {error && !pane && <div className="builder-alert error-box" role="alert">{error}</div>}
  </div>;
}
