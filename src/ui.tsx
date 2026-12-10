import {
  ArrowDownToLine, ArrowRight, CalendarClock, Check, ChevronRight, CircleAlert, ClipboardList,
  Clock3, FileText, GitBranch, LayoutGrid, ListChecks, Mail, MessageSquare, Monitor, NotebookPen,
  Plug, Plus, Send, Sparkles, Table, TextCursorInput, Workflow, X,
} from 'lucide-react';
import type { Block, Run } from './graph';
import { blocks } from './graph';

export const icons = {
  form: ClipboardList, doc: FileText, rows: Table, ai: Sparkles, format: TextCursorInput, discord: MessageSquare,
  gmail: Mail, note: NotebookPen, result: Monitor, append: Table, schedule: CalendarClock,
};
export const navItems = [
  { key: 'workflows', name: 'My workflows', Icon: LayoutGrid },
  { key: 'templates', name: 'Templates', Icon: Workflow },
  { key: 'runs', name: 'Run history', Icon: Clock3 },
  { key: 'notes', name: 'Relay Notes', Icon: NotebookPen },
  { key: 'connections', name: 'Connections', Icon: Plug },
] as const;
export type View = typeof navItems[number]['key'] | 'builder' | 'schedule' | 'form';
export const statusText: Record<string, string> = {
  running: 'Running', completed: 'Completed', partial: 'Partial failure', failed: 'Failed', pending: 'Queued',
  unknown: 'Delivery unknown', skipped: 'Skipped', blocked: 'Blocked',
};
export function BlockIcon({ type, size = 19 }: { type: Block; size?: number }) {
  const Icon = icons[type];
  return <span className={`block-icon family-${blocks[type].family}`}><Icon size={size} strokeWidth={1.9} /></span>;
}
export function Status({ state }: { state: string }) {
  const Icon = state === 'completed' ? Check : state === 'running' || state === 'pending' ? Clock3 : state === 'skipped' ? ArrowRight : CircleAlert;
  return <span className={`status status-${state}`}><Icon size={13} />{statusText[state] ?? state}</span>;
}
export function Brand({ onClick }: { onClick: () => void }) {
  return <button className="brand" onClick={onClick} aria-label="Relay home"><img src="/relay.svg" alt="" /><span>Relay<span className="brand-dot">.</span></span></button>;
}
export function Empty({ icon: Icon = GitBranch, title, text, button, onClick }: { icon?: typeof GitBranch; title: string; text: string; button?: string; onClick?: () => void }) {
  return <div className="empty"><span className="empty-icon"><Icon size={22} /></span><div><h3>{title}</h3><p>{text}</p></div>{button && <button className="button secondary" onClick={onClick}><Plus size={16} />{button}</button>}</div>;
}
export const timeLabel = (time?: number | string) => time ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(time)) : '—';
export function Sidebar({ view, go, owner, fixtureOwner, siteAuth, onLogin, onLogout }: {
  view: View; go: (view: View) => void; owner: boolean; fixtureOwner: boolean; siteAuth: boolean; onLogin: () => void; onLogout: () => void;
}) {
  return <aside className="sidebar">
    <Brand onClick={() => go('workflows')} />
    <div className="sidebar-workspace"><span className="workspace-mark">R</span><div><strong>Relay Studio</strong><small>{owner ? 'Private workspace' : 'Guest workspace'}</small></div><ChevronRight size={15} /></div>
    <div className="nav-section">WORKSPACE</div>
    <nav aria-label="Workspace">{navItems.map(({ key, name, Icon }) => <button key={key} className={view === key ? 'nav-item active' : 'nav-item'} onClick={() => go(key)}><Icon size={18} /><span>{name}</span></button>)}</nav>
    <div className="sidebar-bottom">
      <button className="workspace-user" onClick={owner ? onLogout : onLogin}>
        <span className="avatar">{owner ? 'O' : 'G'}</span><span><strong>{owner ? 'My account' : 'Guest'}</strong><small>{owner ? 'Sign out' : fixtureOwner ? 'Open test workspace' : siteAuth ? 'Sign in or create account' : 'Owner sign in'}</small></span><ChevronRight size={15} />
      </button>
    </div>
  </aside>;
}
export type RunSummary = Pick<Run, 'id' | 'workflow' | 'version' | 'state' | 'created' | 'mode'> & { name: string };
export function RunTable({ runs, open }: { runs: RunSummary[]; open: (id: string) => void }) {
  return !runs.length ? <Empty icon={ListChecks} title="No runs yet" text="Run a workflow preview to see its activity here." /> :
    <div className="table-card">{runs.map(run => <button className="table-row" key={run.id} onClick={() => open(run.id)}>
      <span className="table-name"><span className="row-icon"><Send size={16} /></span><span><strong>{run.name}</strong><small>{run.mode === 'preview' ? 'Preview' : `Published v${run.version}`}</small></span></span>
      <Status state={run.state} /><time>{timeLabel(run.created)}</time><ArrowRight size={16} />
    </button>)}</div>;
}
export function Modal({ children, title, close }: { children: React.ReactNode; title: string; close: () => void }) {
  return <div className="modal-backdrop" onClick={close}><section className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}>
    <div className="section-head"><h2>{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={close}><X size={19} /></button></div>{children}
  </section></div>;
}
export function Upload({ name, update, max = 12000, onError }: { name: string; update: (value: string) => void; max?: number; onError: (error: string) => void }) {
  return <label className="upload"><ArrowDownToLine size={15} /> Upload .txt<input type="file" accept=".txt,text/plain" aria-label={`Upload ${name}`} onChange={async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.txt') || file.size > max * 4) { onError(`Choose a UTF-8 .txt file under ${max.toLocaleString()} characters.`); return; }
    try {
      const value = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (!value.trim() || value.length > max) throw new Error();
      update(value);
    } catch { onError(`Use a non-empty UTF-8 .txt file under ${max.toLocaleString()} characters.`); }
  }} /></label>;
}
