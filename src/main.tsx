import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft, ArrowRight, Check, Copy, LockKeyhole, NotebookPen, Search, X,
} from 'lucide-react';
import { api, type Published, type Viewer } from './api';
import { Builder, ResultPanel, RunForm, runValues } from './builder';
import { Dashboard, type SavedWorkflow } from './dashboard';
import { templateCopy, templates, type Fields, type Graph, type Run, type Schedule } from './graph';
import { BlockIcon, Brand, Empty, Modal, RunTable, Sidebar, timeLabel, type RunSummary, type View } from './ui';
import './style.css';

interface ConnectionStatus { connected: string[]; googleConfigured: boolean; discordAlias?: string; gmailFixture: string }
interface Note { id: string; run: string; title: string; body: string; created: number }
const defaultSchedule: Schedule = { days: [1, 2, 3, 4, 5], time: '09:00', zone: 'Asia/Kolkata', active: false };
const readLocal = <T,>(key: string, otherwise: T): T => {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? otherwise; } catch { return otherwise; }
};

function Connections({ mode, notice, back }: { mode: string; notice: (message: string) => void; back?: () => void }) {
  const [status, setStatus] = useState<ConnectionStatus>();
  const [alias, setAlias] = useState('');
  const [webhook, setWebhook] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function load() { setStatus(await api('connections')); }
  useEffect(() => { void load().catch(e => setError(e.message)); }, []);
  async function mutate(path: string, method: string, data?: unknown) {
    setError(''); setSaving(true);
    try {
      await api(path, method, data);
      await load();
      notice(path.endsWith('discord') && method === 'PUT' ? mode === 'fixture' ? 'Webhook saved for fixture testing' : 'Discord webhook verified and saved' : 'Connection updated');
      setWebhook('');
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }
  return <>
    {back && <button className="text-button back-link" onClick={back}><ArrowLeft size={16} /> Back to workflow</button>}
    <header className="feature-heading"><h1>Connections</h1><p>Connect your own apps to deliver from published workflows. Preview uses sample destinations.</p></header>
    {error && <div className="error-box" role="alert">{error}</div>}
    <div className="feature-grid">
      <section className="feature-card"><div className="feature-card-title"><BlockIcon type="doc" /><div><h2>Google files</h2><p>Choose individual Docs and Sheets in the builder.</p></div></div>
        {status?.connected.includes('google-files') && <span className="connected"><Check size={14} /> Connected</span>}
        <div className="connection-actions">{status?.googleConfigured ? <a className="button secondary" href="/api/oauth/start?provider=google-files">{status.connected.includes('google-files') ? 'Reconnect Google files' : 'Connect Google files'}</a> : <p className="muted small">{mode === 'fixture' ? 'Uses sample documents and sheets in fixture mode.' : 'Google OAuth is awaiting server setup.'}</p>}
          {status?.connected.includes('google-files') && <button className="text-button" onClick={() => mutate('connections/google-files', 'DELETE')}>Disconnect</button>}</div>
      </section>
      <section className="feature-card"><div className="feature-card-title"><BlockIcon type="gmail" /><div><h2>Gmail</h2><p>Create drafts or send to an opted-in recipient.</p></div></div>
        {status?.connected.includes('gmail') && <span className="connected"><Check size={14} /> {mode === 'fixture' ? 'Fixture configured' : 'Connected'}</span>}
        {mode === 'fixture' ? <><label className="field"><span>Gmail fixture response</span><select value={status?.gmailFixture ?? 'success'} onChange={e => mutate('connections/gmail', 'PUT', { fixture: e.target.value })}><option value="success">Accept draft</option><option value="reject">Reject draft</option><option value="unknown">Delivery unknown</option></select></label><p className="muted small">Fixture actions simulate provider receipts.</p></> :
          <div className="connection-actions">{status?.googleConfigured ? <a className="button secondary" href="/api/oauth/start?provider=gmail">{status.connected.includes('gmail') ? 'Reconnect Gmail' : 'Connect Gmail'}</a> : <p className="muted small">Google OAuth is awaiting server setup.</p>}
            {status?.connected.includes('gmail') && <button className="text-button" onClick={() => mutate('connections/gmail', 'DELETE')}>Disconnect</button>}</div>}
      </section>
      <section className="feature-card discord-setup"><div className="feature-card-title"><BlockIcon type="discord" /><div><h2>Discord</h2><p>Send published workflow updates to a channel you manage.</p></div></div>
        <ol className="connection-steps">
          <li>In Discord, open the channel settings and choose <strong>Integrations → Webhooks → New Webhook</strong>.</li>
          <li>Select your channel, choose <strong>Copy Webhook URL</strong>, then paste it below and save.</li>
          <li>In Relay, publish the workflow and run its form. Check Discord for the message and Relay for the receipt.</li>
        </ol>
        {mode === 'fixture' && <p className="muted small">Local fixture runs simulate Discord delivery.</p>}
        {status?.connected.includes('discord') && <span className="connected"><Check size={14} /> {status.discordAlias}</span>}
        <form onSubmit={e => { e.preventDefault(); void mutate('connections/discord', 'PUT', { alias, webhook }); }}>
          <label className="field"><span>Channel alias</span><input required value={alias} placeholder="Team updates" onChange={e => setAlias(e.target.value)} /></label>
          <label className="field"><span>Discord webhook URL</span><input required type="password" autoComplete="off" value={webhook} placeholder="https://discord.com/api/webhooks/…" onChange={e => setWebhook(e.target.value)} /></label>
          <div className="connection-actions"><button className="button secondary" type="submit" disabled={saving}>{saving ? 'Saving…' : status?.connected.includes('discord') ? 'Replace webhook' : 'Save webhook'}</button>{status?.connected.includes('discord') && <button type="button" className="text-button" onClick={() => mutate('connections/discord', 'DELETE')}>Disconnect</button>}</div>
        </form>
      </section>
    </div>
  </>;
}
function ScheduleView({ graph, owner, available, published, back, onSaved, onLogin }: {
  graph: Graph; owner: boolean; available: boolean; published: Published | null; back: () => void; onSaved: (result: Schedule) => void; onLogin: () => void;
}) {
  const [schedule, setSchedule] = useState(defaultSchedule);
  const [error, setError] = useState('');
  useEffect(() => {
    if (owner) void api<Schedule | null>(`workflows/${graph.id}/schedule`).then(value => value && setSchedule(value)).catch(e => setError(e.message));
  }, [graph.id, owner]);
  async function save(active: boolean) {
    setError('');
    try {
      const result = await api<Schedule>(`workflows/${graph.id}/schedule`, 'PUT', { ...schedule, active });
      setSchedule(result);
      onSaved(result);
    } catch (e) { setError((e as Error).message); }
  }
  return <>
    <button className="text-button back-link" onClick={back}><ArrowLeft size={16} /> Back to builder</button>
    <header className="feature-heading"><h1>Schedule</h1><p>{graph.name}{published ? ` · Published v${published.version}` : ' · Draft'}</p></header>
    {!available ? <Empty title="Scheduled runs are unavailable here" text="You can publish this workflow and run it manually from its run form." /> : !owner ? <Empty icon={LockKeyhole} title="Sign in to manage schedules" text="Schedules are saved in your private workspace." button="Sign in" onClick={onLogin} /> :
      <section className="feature-card schedule-card">
        <div className="feature-card-title"><BlockIcon type="schedule" /><div><h2>Weekday schedule</h2><p>{schedule.active ? `Next run ${timeLabel(schedule.next)}` : 'Paused · no scheduled runs'}</p></div></div>
        <fieldset className="day-picker"><legend>Weekdays</legend>{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((day, i) => <label key={day} className={schedule.days.includes(i) ? 'picked' : ''}><input type="checkbox" checked={schedule.days.includes(i)} onChange={e => setSchedule({ ...schedule, days: e.target.checked ? [...schedule.days, i] : schedule.days.filter(x => x !== i) })} />{day}</label>)}</fieldset>
        <label className="field"><span>Local time</span><input type="time" value={schedule.time} onChange={e => setSchedule({ ...schedule, time: e.target.value })} /></label>
        <label className="field"><span>Timezone</span><input value={schedule.zone} list="timezones" onChange={e => setSchedule({ ...schedule, zone: e.target.value })} /><datalist id="timezones">{['Asia/Kolkata','UTC','America/New_York','America/Los_Angeles','Europe/London','Europe/Paris','Asia/Tokyo','Australia/Sydney'].map(zone => <option key={zone} value={zone} />)}</datalist></label>
        {error && <p className="error-box" role="alert">{error}</p>}
        <div className="connection-actions">{schedule.active ? <><button className="button secondary" onClick={() => save(false)}>Pause schedule</button><button className="button primary" onClick={() => save(true)}>Save schedule</button></> : <><button className="button secondary" onClick={() => save(false)}>Save paused</button><button className="button primary" onClick={() => save(true)}>Activate schedule</button></>}</div>
      </section>}
  </>;
}
function Notes({ filter, selected, open, openRun }: { filter: string; selected?: string; open: (id?: string) => void; openRun: (id: string) => void }) {
  const [query, setQuery] = useState(filter);
  const [notes, setNotes] = useState<Note[]>([]);
  const [note, setNote] = useState<Note>();
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    api<Note[]>(`notes?q=${encodeURIComponent(query)}`).then(result => { if (current) setNotes(result); }).catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [query]);
  useEffect(() => {
    let current = true;
    setNote(undefined);
    if (selected) api<Note>(`notes/${selected}`).then(result => { if (current) setNote(result); }).catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [selected]);
  return <>
    <header className="feature-heading"><h1>Relay Notes</h1><p>Search the notes saved by your published workflows.</p></header>
    <label className="search"><Search size={17} /><input aria-label="Search notes" placeholder="Search title or text" value={query} onChange={e => setQuery(e.target.value)} /></label>
    {error && <p className="error-box" role="alert">{error}</p>}
    {note && <article className="feature-card note-detail"><div className="section-head"><h2>{note.title}</h2><button className="icon-button" aria-label="Close note" onClick={() => open()}><X size={18} /></button></div><p>{timeLabel(note.created)}</p><pre>{note.body}</pre><button className="text-button" onClick={() => openRun(note.run)}>Open source run <ArrowRight size={15} /></button></article>}
    {notes.length ? <div className="table-card">{notes.map(item => <button className="table-row note-row" key={item.id} onClick={() => open(item.id)}><span className="table-name"><span className="row-icon"><NotebookPen size={16} /></span><span><strong>{item.title}</strong><small>{item.body.slice(0, 95)}</small></span></span><time>{timeLabel(item.created)}</time><ArrowRight size={16} /></button>)}</div> :
      <Empty icon={NotebookPen} title={query ? 'No matching notes' : 'No saved notes yet'} text={query ? 'Try a different title or phrase.' : 'Run a published workflow with a Save note step.'} />}
  </>;
}
function App() {
  const [viewer, setViewer] = useState<Viewer>();
  const [view, setView] = useState<View>((new URLSearchParams(location.search).get('view') === 'connections' ? 'connections' : 'workflows'));
  const [graph, setGraph] = useState<Graph>();
  const [published, setPublished] = useState<Published | null>(null);
  const [saved, setSaved] = useState<SavedWorkflow[]>([]);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [activeRun, setActiveRun] = useState<Run | null>(null);
  const [runId, setRunId] = useState('');
  const [watched, setWatched] = useState<Run['mode']>('preview');
  const [detail, setDetail] = useState<Run>();
  const [selectedNote, setSelectedNote] = useState<string>();
  const [inputs, setInputs] = useState<Fields>({});
  const [runInputs, setRunInputs] = useState<Fields>({});
  const [busy, setBusy] = useState(false);
  const [login, setLogin] = useState(false);
  const [returnToWorkflow, setReturnToWorkflow] = useState<'builder' | 'form'>();
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [errorLogin, setErrorLogin] = useState('');
  const [notice, setNotice] = useState('');
  const storage = `relay.workflows.${viewer?.scope ?? ''}`;
  async function refreshViewer() { const result = await api<Viewer>('session'); setViewer(result); return result; }
  async function refreshRuns() { setRuns(await api<RunSummary[]>('runs')); }
  useEffect(() => {
    void refreshViewer().then(next => {
      void refreshRuns().catch(e => setError(e.message));
      if (!next.owner || !new URLSearchParams(location.search).has('restore')) return;
      try {
        const pending = JSON.parse(sessionStorage.getItem('relay.pending') ?? 'null') as { graph?: Graph; view?: View } | null;
        sessionStorage.removeItem('relay.pending');
        history.replaceState(null, '', '/');
        if (pending?.graph) open(pending.graph);
        if (pending?.view === 'connections') setView('connections');
      } catch { /* A lost browser draft does not prevent sign-in. */ }
    }).catch(e => setError(e.message));
  }, []);
  useEffect(() => {
    if (!viewer) return;
    let current = true;
    const local = readLocal<SavedWorkflow[]>(storage, []);
    setSaved(viewer.owner && viewer.auth === 'site' ? [] : local);
    if (viewer.owner) api<SavedWorkflow[]>('workflows').then(records => {
      if (current) setSaved(known => [...records, ...known.filter(item => !records.some(record => record.graph.id === item.graph.id))]);
    }).catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [storage, viewer?.owner]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 2400);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!runId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const current = await api<Run>(`runs/${runId}`);
        if (!alive) return;
        setActiveRun(current);
        setDetail(d => d?.id === current.id ? current : d);
        if (current.state === 'running') timer = setTimeout(poll, 300);
        else {
          setBusy(false);
          void Promise.allSettled([refreshRuns(), refreshViewer()]);
        }
      } catch (e) { if (alive) { setBusy(false); setError((e as Error).message); } }
    };
    void poll();
    return () => { alive = false; clearTimeout(timer); };
  }, [runId, watched]);
  useEffect(() => {
    if (!viewer?.owner || !graph) { setPublished(null); return; }
    let current = true;
    void api<Published | null>(`workflows/${graph.id}/published`).then(value => { if (current) setPublished(value); }).catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [graph?.id, viewer?.owner]);
  function go(next: View) {
    setError('');
    setSelectedNote(undefined);
    setView(next);
    if (next === 'runs' || next === 'workflows') void refreshRuns().catch(e => setError(e.message));
  }
  function open(next: Graph) {
    setGraph(structuredClone(next));
    setInputs({});
    setRunInputs({});
    setBusy(false);
    setRunId('');
    setActiveRun(null);
    go('builder');
  }
  function start(key?: string) {
    const template = templates.find(t => t.key === key);
    open(template ? { ...structuredClone(template.graph), id: crypto.randomUUID() } : { id: crypto.randomUUID(), name: 'Untitled workflow', nodes: [], edges: [] });
  }
  async function persist(draft: Graph, options: { version?: number; template?: boolean } = {}) {
    const existing = saved.find(row => row.graph.id === draft.id);
    const template = options.template ?? existing?.template ?? false;
    const record = viewer?.owner
      ? await api<SavedWorkflow>(`workflows/${draft.id}/draft`, 'PUT', { graph: draft, template })
      : { graph: structuredClone(draft), saved: Date.now(), template };
    const item = { ...record, version: options.version ?? existing?.version, next: existing?.next };
    if (!viewer?.owner) localStorage.setItem(storage, JSON.stringify([item, ...saved.filter(row => row.graph.id !== draft.id)]));
    setSaved(rows => [item, ...rows.filter(row => row.graph.id !== draft.id)]);
  }
  async function saveGraph() {
    if (!graph) return;
    try { await persist(graph, { version: published?.version }); setError(''); setNotice('Draft saved'); }
    catch (e) { setError((e as Error).message); }
  }
  async function saveTemplate() {
    if (!published) return;
    const copy = templateCopy(published.graph);
    try {
      await persist(copy, { template: true });
      open(copy);
      setNotice('Saved in My templates');
    } catch (e) { setError((e as Error).message); }
  }
  async function publishGraph() {
    if (!graph) return;
    try {
      const pending = graph;
      const result = await api<Published>(`workflows/${pending.id}/publish`, 'POST', { graph: pending });
      setPublished(result);
      setNotice(`Published version ${result.version}`);
      setError('');
      await persist(pending, { version: result.version });
    } catch (e) { setError((e as Error).message); }
  }
  async function startRun(mode: Run['mode']) {
    if (!graph || (mode === 'live' && !published)) return;
    setError(''); setActiveRun(null); setBusy(true); setRunId(''); setWatched(mode);
    try {
      const current = mode === 'live' ? published!.graph : graph;
      const result = await api<{ id: string }>('runs', 'POST', { mode, graph: mode === 'preview' ? current : undefined, workflow: current.id, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, input: runValues(current, mode === 'live' ? runInputs : inputs) });
      setRunId(result.id);
    } catch (e) { setBusy(false); setError((e as Error).message); }
  }
  async function openRun(id: string) {
    try { setDetail(await api(`runs/${id}`)); } catch (e) { setError((e as Error).message); }
  }
  async function retry(run: Run, node: string, confirmed: boolean) {
    setError('');
    try {
      await api(`runs/${run.id}/retry/${node}`, 'POST', { confirmed });
      const running = { ...run, state: 'running' };
      setActiveRun(running);
      setDetail(d => d?.id === run.id ? running : d);
      setRunId('');
      setWatched('live');
      setTimeout(() => setRunId(run.id), 20);
    } catch (e) { setError((e as Error).message); }
  }
  function openNote(id?: string) { setDetail(undefined); setSelectedNote(id); setView('notes'); }
  async function loginOwner() {
    try {
      setErrorLogin('');
      await api('session', 'POST', { token });
      const next = await refreshViewer();
      if (viewer && next.scope !== viewer.scope) {
        setGraph(undefined); setPublished(null); go('workflows');
      }
      await refreshRuns();
      setToken(''); setLogin(false); setNotice('Owner workspace opened');
    } catch (e) { setErrorLogin((e as Error).message); }
  }
  function requestLogin(target: View = view) {
    if (viewer?.auth !== 'site') { setLogin(true); return; }
    sessionStorage.setItem('relay.pending', JSON.stringify({ graph, view: target }));
    window.open('/signin-with-chatgpt?return_to=%2F%3Frestore%3D1', '_top');
  }
  function openConnections(from: 'builder' | 'form') {
    if (!viewer?.owner) { requestLogin('connections'); return; }
    setReturnToWorkflow(from);
    go('connections');
  }
  async function logout() {
    if (viewer?.auth === 'site') { window.open('/signout-with-chatgpt?return_to=%2F', '_top'); return; }
    try {
      await api('session', 'DELETE');
      await refreshViewer();
      setGraph(undefined); setPublished(null); go('workflows');
    } catch (e) { setError((e as Error).message); }
  }
  const locked = (title: string, text: string) => <><header className="feature-heading"><h1>{title}</h1></header><Empty icon={LockKeyhole} title="Sign in to your workspace" text={text} button="Sign in" onClick={() => requestLogin()} /></>;
  const canvas = view === 'builder' && graph && viewer;
  return <div className={`app${canvas ? ' app-builder' : ''}`}>
    {!canvas && viewer && <Sidebar view={view} go={go} owner={viewer.owner} fixtureOwner={viewer.fixtureOwner} siteAuth={viewer.auth === 'site'} onLogin={() => requestLogin()} onLogout={logout} />}
    {!canvas && viewer && <div className="mobile-nav"><Brand onClick={() => go('workflows')} /><select aria-label="Workspace navigation" value={['builder','form','schedule'].includes(view) ? 'workflows' : view} onChange={e => go(e.target.value as View)}><option value="workflows">My workflows</option><option value="templates">Templates</option><option value="runs">Run history</option><option value="notes">Relay Notes</option><option value="connections">Connections</option></select><button className="icon-button" aria-label={viewer.owner ? 'Sign out' : 'Sign in'} onClick={viewer.owner ? logout : () => requestLogin()}><LockKeyhole size={17} /></button></div>}
    {!viewer && <main className="loading"><Brand onClick={() => location.reload()} /><p>{error || 'Opening your workspace…'}</p></main>}
    {viewer && (view === 'workflows' || view === 'templates') && <Dashboard mode={viewer.mode} remaining={viewer.remaining} saved={saved} runs={runs} open={open} start={start} openRun={openRun} templatesOnly={view === 'templates'} showTemplates={() => go('templates')} showRuns={() => go('runs')} signIn={viewer.auth === 'site' && !viewer.owner ? () => requestLogin() : undefined} error={error} />}
    {canvas && <Builder key={graph.id} graph={graph} viewer={viewer} published={published} update={setGraph} save={saveGraph} publish={publishGraph} back={() => go('workflows')}
      openForm={() => go('form')} openConnections={() => openConnections('builder')} openSchedule={() => go('schedule')} values={inputs} changeValues={(name, value) => setInputs({ ...inputs, [name]: value })}
      startRun={() => void startRun('preview')} run={activeRun?.mode === 'preview' ? activeRun : null} busy={busy && watched === 'preview'} error={error} onError={setError} onNote={openNote} requireOwner={() => requestLogin()} />}
    {viewer && !['workflows','templates','builder'].includes(view) && <main className="feature-page">
      {view === 'runs' && <><header className="feature-heading"><h1>Run history</h1><p>Explore previews, published runs, and per-step receipts.</p></header><RunTable runs={runs} open={openRun} /></>}
      {view === 'connections' && (viewer.owner ? <Connections mode={viewer.mode} notice={setNotice} back={returnToWorkflow && graph ? () => go(returnToWorkflow) : undefined} /> : locked('Connections', 'Connect Google and Discord from a private workspace.'))}
      {view === 'notes' && (viewer.owner ? <Notes filter="" selected={selectedNote} open={openNote} openRun={openRun} /> : locked('Relay Notes', 'Open your private workspace to view notes.'))}
      {view === 'schedule' && graph && <ScheduleView graph={graph} owner={viewer.owner} available={viewer.scheduled} published={published} back={() => go('builder')} onSaved={schedule => { setSaved(rows => rows.map(row => row.graph.id === graph.id ? { ...row, next: schedule.next } : row)); setNotice(schedule.active ? 'Schedule active' : 'Schedule paused'); }} onLogin={() => requestLogin()} />}
      {view === 'form' && viewer.owner && graph && published && <>
        <button className="text-button back-link" onClick={() => go('builder')}><ArrowLeft size={16} /> Back to builder</button>
        <div className="form-page-toolbar"><button className="button secondary" onClick={() => openConnections('form')}>Manage connections</button><button className="button secondary" onClick={() => void saveTemplate()}><Copy size={16} /> Copy as template</button></div>
        <div className="feature-card"><RunForm graph={published.graph} version={published.version} preview={false} values={runInputs} change={(key, value) => setRunInputs({ ...runInputs, [key]: value })}
          start={() => void startRun('live')} busy={busy && watched === 'live'} run={activeRun?.mode === 'live' ? activeRun : null} error={error} onError={setError}
          onRetry={activeRun ? (node, confirmed) => void retry(activeRun, node, confirmed) : undefined} onNote={openNote} /></div>
      </>}
      {view === 'runs' && error && <p className="error-box" role="alert">{error}</p>}
    </main>}
    {login && viewer && <Modal title="Open owner workspace" close={() => setLogin(false)}><form onSubmit={e => { e.preventDefault(); void loginOwner(); }}>
      <p className="muted">{viewer.fixtureOwner ? 'Use the fixture workspace to test publishing, delivery, and schedules with synthetic data.' : 'Enter the owner access token for this Relay installation.'}</p>
      {!viewer.fixtureOwner && <label className="field"><span>Owner access token</span><input type="password" autoFocus autoComplete="current-password" value={token} onChange={e => setToken(e.target.value)} required /></label>}
      {errorLogin && <p className="error-box" role="alert">{errorLogin}</p>}
      <button className="button primary" type="submit"><LockKeyhole size={16} />{viewer.fixtureOwner ? 'Open test workspace' : 'Sign in'}</button>
    </form></Modal>}
    {detail && <Modal title={detail.graph.name} close={() => setDetail(undefined)}><ResultPanel run={detail} onRetry={detail.mode === 'live' && viewer?.owner ? (node, confirmed) => void retry(detail, node, confirmed) : undefined} onNote={openNote} />{error && <p className="error-box" role="alert">{error}</p>}</Modal>}
    {notice && <div className="toast" role="status"><Check size={16} />{notice}</div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
