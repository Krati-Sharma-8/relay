import { ArrowRight, CalendarClock, ChevronRight, FileText, GitBranch, LayoutGrid, Plus, Sparkles, Waypoints } from 'lucide-react';
import { templates, type Block, type Graph } from './graph';
import { BlockIcon, Empty, RunTable, timeLabel, type RunSummary } from './ui';

export type SavedWorkflow = { graph: Graph; saved: number; version?: number; next?: string; template?: boolean };
const metrics = ['3 steps', '7 steps', '5 steps'];
const art: Block[][] = [['form','ai','result'], ['ai','discord','gmail'], ['schedule','rows','discord']];

function HeroArt() {
  return <div aria-hidden="true" className="hero-art">
    <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" /><div className="hero-orbit orbit-three" />
    <svg viewBox="0 0 420 220" className="hero-wires" fill="none">
      <path d="M108 112H161M282 108H311Q325 108 325 90V53Q325 42 345 42H354M282 108H354M282 108H311Q325 108 325 135V173Q325 184 345 184H354" />
      <circle cx="134" cy="112" r="3" /><circle cx="321" cy="108" r="4" />
    </svg>
    <div className="hero-node hn-input"><BlockIcon type="form" size={16} /><span><strong>Notes</strong><small>INPUT</small></span></div>
    <div className="hero-node hn-ai"><BlockIcon type="ai" size={23} /><span><strong>AI recap</strong><small>TRANSFORM</small></span></div>
    <div className="hero-node hn-chat"><BlockIcon type="discord" size={18} /></div>
    <div className="hero-node hn-mail"><BlockIcon type="gmail" size={18} /></div>
    <div className="hero-node hn-note"><BlockIcon type="note" size={18} /></div>
    <Sparkles className="art-sparkle sparkle-one" size={19} /><Sparkles className="art-sparkle sparkle-two" size={13} />
  </div>;
}
export function Dashboard({ mode, remaining, saved, runs, open, start, openRun, templatesOnly, showTemplates, showRuns, signIn, error }: {
  mode: string; remaining: number | null; saved: SavedWorkflow[]; runs: RunSummary[];
  open: (graph: Graph) => void; start: (key?: string) => void; openRun: (id: string) => void;
  templatesOnly?: boolean; signIn?: () => void; error?: string; showTemplates: () => void; showRuns: () => void;
}) {
  return <div className="dashboard">
    <header className="topbar"><div className="breadcrumb"><LayoutGrid size={16} /> Workspace <ChevronRight size={14} /><strong>{templatesOnly ? 'Templates' : 'My workflows'}</strong></div>
      {signIn ? <button className="button secondary account-cta" onClick={signIn}>Sign in or create account</button> : <span className="allowance"><Sparkles size={15} /> {remaining === null ? 'Built-in recap' : `${remaining} ${mode === 'fixture' ? 'fixture runs' : 'AI calls'} left today`}</span>}
    </header>
    <main className="dashboard-content">
      {error && <p className="error-box" role="alert">{error}</p>}
      <div className="page-title">
        <div><h1>{templatesOnly ? 'Workflow templates' : 'My workflows'}</h1><p>{templatesOnly ? 'Start with an editable workflow for your team.' : 'Build once, then run your team’s repeatable tasks from one workspace.'}</p></div>
        <button className="button primary" onClick={() => start()}><Plus size={18} /> New workflow</button>
      </div>
      {!templatesOnly && <section className="hero">
        <div className="hero-copy"><div className="hero-tag"><Waypoints size={14} /> GUIDED WORKFLOW</div><h2>Make the most of<br />your meeting notes.</h2><p>Get a recap, tailor it for each app, and keep a copy in Relay Notes.</p>
          <button className="button hero-button" onClick={() => start('follow-up')}>Try meeting follow-up <ArrowRight size={17} /></button>
        </div>
        <HeroArt />
      </section>}
      <section className="dashboard-section">
        <div className="section-head"><div><h2>Starter templates</h2><p>Start with a workflow and adapt it to your team.</p></div>{!templatesOnly && <button className="text-button" onClick={showTemplates}>Browse templates <ArrowRight size={16} /></button>}</div>
        <div className="template-grid">
          {templates.map((template, index) => <button className={`template-card template-${template.key}`} key={template.key} onClick={() => start(template.key)}>
            <div className="template-art">{art[index].map((type, item) => <span className="art-segment" key={type}>{item > 0 && <span className="mini-wire" />}<BlockIcon type={type} size={17} /></span>)}</div>
            <div className="template-copy"><span className="template-name">{template.name}<ArrowRight size={17} /></span><p>{template.description}</p><span className="template-count"><GitBranch size={13} />{metrics[index]}</span></div>
          </button>)}
        </div>
      </section>
      {templatesOnly && <section className="dashboard-section">
        <div className="section-head"><div><h2>My templates</h2><p>Reusable copies saved in your workspace.</p></div></div>
        {saved.some(row => row.template) ? <div className="table-card">{saved.filter(row => row.template).map(row =>
          <button className="table-row template-row" key={row.graph.id} onClick={() => open(row.graph)}><span className="table-name"><span className="row-icon"><GitBranch size={16} /></span><span><strong>{row.graph.name}</strong><small>{row.graph.nodes.length} steps</small></span></span><ArrowRight size={16} /></button>
        )}</div> : <Empty icon={GitBranch} title="No personal templates yet" text="Publish a workflow and choose Copy as template from its run form." />}
      </section>}
      {!templatesOnly && <>
        <section className="dashboard-section saved-section">
          <div className="section-head"><div><h2>Saved workflows</h2><p>Reopen your drafts and published workflows.</p></div></div>
          {saved.length === 0 ? <Empty icon={FileText} title="No saved workflows yet" text="Save a draft in the builder to find it here." /> : <div className="table-card">
            {saved.map(row => {
              const recent = runs.find(run => run.workflow === row.graph.id);
              return <button className="table-row" key={row.graph.id} onClick={() => open(row.graph)}>
                <span className="table-name"><span className="row-icon"><GitBranch size={16} /></span><span><strong>{row.graph.name}</strong><small>{row.version ? `Published v${row.version}` : 'Draft'}</small></span></span>
                <span className="table-meta">Last run {timeLabel(recent?.created)}</span>
                <span className="table-meta"><CalendarClock size={14} /> {row.next ? timeLabel(row.next) : 'Unscheduled'}</span><ArrowRight size={16} />
              </button>;
            })}
          </div>}
        </section>
        <section className="dashboard-section"><div className="section-head"><div><h2>Recent runs</h2></div><button className="text-button" onClick={showRuns}>View run history <ArrowRight size={16} /></button></div><RunTable runs={runs.slice(0, 4)} open={openRun} /></section>
      </>}
    </main>
  </div>;
}
