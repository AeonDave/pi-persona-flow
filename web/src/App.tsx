import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertTriangle, Bot, ChartGantt, ChevronDown, Coins, Folder, GitFork, Layers, MessagesSquare, Network, PanelLeft, PanelRight, Radio, Server, Terminal, X,
} from "lucide-react";
import { GraphCanvas } from "./GraphCanvas";
import { AttentionCenter, type Destination } from "./Attention";
import type { AttentionItem } from "../../src/attention";
import { TraceView, TrafficView } from "./Activity";
import { UsageSummary, UsageView } from "./Usage";
import { usageSamples } from "./observations";
import { Inspector } from "./Inspector";
import { Navigator, Overview } from "./Navigator";
import { Timeline } from "./Timeline";
import {
  connectionPresentation, distinctPeers, instanceOptionLabel, liveTool, workspaceOptionLabel, type EntityId,
} from "./presentation";
import {
  attentionGraph, attentionItems, livePresence, reconcileFilters, useDashboard, useFilteredGraph, useTimelineView, type DashboardState, type Filters,
} from "./state";
import { EMPTY_FILTERS, useWorkspaceViewState } from "./workspace";

function WorkspaceMenu({ workspaces, selectedWorkspaceId, selectWorkspace }: DashboardState) {
  const unknown = selectedWorkspaceId && !workspaces.some(item => item.id === selectedWorkspaceId);
  return <label className="workspace-menu select-wrap">
    <Folder size={16} />
    <select aria-label="Workspace" value={selectedWorkspaceId} disabled={!workspaces.length}
      onChange={event => selectWorkspace(event.target.value)}>
      {!selectedWorkspaceId && <option value="">No workspace available</option>}
      {unknown && <option value={selectedWorkspaceId}>Unavailable · {selectedWorkspaceId}</option>}
      {workspaces.map(item => <option key={item.id} value={item.id}>{workspaceOptionLabel(item, workspaces)}</option>)}
    </select>
    <ChevronDown size={14} />
  </label>;
}

const views = { Map: Network, Trace: ChartGantt, Traffic: MessagesSquare, Usage: Coins };

type AttentionState = {
  startInCenter: boolean;
  reviewed: ReadonlySet<string>;
  mark: (id: string) => void;
  openWorkspace: (id: string) => void;
};

function Workspace(props: DashboardState & AttentionState) {
  const [view, setView] = useState<keyof typeof views>("Map");
  const [focus, setFocus] = useState<AttentionItem>();
  const centerButton = useRef<HTMLButtonElement>(null);
  const { graph, connection, error, selectedWorkspaceId, workspaces } = props;
  // An empty catalog is also the initial state; don't present it as a measured zero.
  const activeSessions = workspaces.length ? workspaces.reduce((total, workspace) => total + workspace.activeSessions, 0) : undefined;
  const { filters, setFilters, selected, setSelected, playing, setPlaying, cursor, setCursor } = useWorkspaceViewState(selectedWorkspaceId, props.startInCenter);
  const center = filters.attention === "attention";
  const setCenter = (open: boolean) => setFilters(current => ({ ...current, attention: open ? "attention" : "all" }));
  const [includeFinished, setIncludeFinished] = useState(false);
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1101px)").matches);
  const seek = useCallback((position?: number) => { setFocus(undefined); setCursor(position); }, [setCursor]);
  const togglePlay = useCallback(() => setPlaying(value => !value), [setPlaying]);
  const inspectorButton = useRef<HTMLButtonElement>(null);
  const scopeButton = useRef<HTMLButtonElement>(null);
  const review = cursor !== undefined;
  const timeline = useTimelineView(useDeferredValue(graph), cursor);
  // The map follows presence; the ledgers also include completed work and closed streams.
  const presence = useMemo(() => review || view !== "Map" ? timeline.graph : livePresence(timeline.graph, includeFinished), [view, review, timeline.graph, includeFinished]);
  const instances = Object.entries(presence.instances);
  const owners = instances.map(([, owner]) => owner);
  const personas = useMemo(() => [...new Set(Object.values(presence.instances).map(owner => owner.persona).filter(Boolean))].sort(), [presence.instances]);

  useEffect(() => {
    setFilters(current => reconcileFilters(current, presence.instances, personas, review));
  }, [presence.instances, personas, review, setFilters]);

  const scope = useFilteredGraph(presence, filters);
  // One scoped, retained source for all views: a terminal failure remains inspectable
  // even when its worker has left the live map. Replay never borrows future rows.
  const history = useFilteredGraph(timeline.graph, filters);
  const items = useMemo(() => attentionItems(history), [history]);
  const active = useMemo(() => review ? items : items.filter(item => item.active && !props.reviewed.has(item.id)), [items, props.reviewed, review]);
  const others = review ? [] : workspaces.filter(w => w.id !== selectedWorkspaceId && w.attentionCount);
  const elsewhere = others.reduce((n, w) => n + (w.attentionCount ?? 0), 0);
  const visible = useMemo(() => center && view === "Map" && active.length
    ? attentionGraph(history, active) : scope, [center, view, active, history, scope]);
  const usageScope = filters.instance || filters.persona || (center && view === "Map") ? visible.instances : undefined;
  const samples = useMemo(() => usageSamples(timeline.graph, usageScope), [timeline.graph, usageScope]);
  const link = connectionPresentation(connection);
  const controlsActive = Object.keys(EMPTY_FILTERS).some(key => filters[key as keyof Filters] !== EMPTY_FILTERS[key as keyof Filters]);
  const counts = [
    { icon: Server, label: "Streams", count: Object.keys(visible.instances).length },
    { icon: Bot, label: "Agents", count: Object.keys(visible.agents).length },
    { icon: Terminal, label: "Tools running", count: Object.values(visible.tools).filter(tool => liveTool(tool.status)).length },
    { icon: Radio, label: "Peers", count: distinctPeers(visible) },
  ];
  const change = (patch: Partial<Filters>) => {
    setFocus(undefined);
    setFilters(current => ({ ...current, ...patch }));
    if (patch.instance !== undefined || patch.persona !== undefined) setSelected(undefined);
  };
  const select = (entity: EntityId) => {
    setCenter(false);
    setSelected(entity);
    setInspectorOpen(true);
    setNavigatorOpen(false);
  };
  const closeCenter = () => { setCenter(false); centerButton.current?.focus(); };
  const go = (item: AttentionItem, destination: Destination) => {
    setCenter(false);
    setNavigatorOpen(false);
    setFocus(undefined);
    if (destination === "Inspect") { select(item.entity); return; }
    setView(destination);
    if (destination === "Usage") change({ instance: item.session });
    if (destination === "Trace" || destination === "Traffic") setFocus(item);
    if (destination === "Map") setIncludeFinished(true);
    const tool = item.entity.type === "tool" && history.tools[item.entity.key];
    // Canvas chips are capped, so locate a call at its visible owning node.
    const target: EntityId = tool ? history.agents[tool.agentKey] ? { type: "agent", key: tool.agentKey }
      : { type: "instance", key: item.session } : item.entity;
    setSelected(destination === "Map" ? target : item.entity);
    setInspectorOpen(window.matchMedia("(min-width: 1101px)").matches);
    centerButton.current?.focus();
  };
  const closeInspector = () => { setInspectorOpen(false); inspectorButton.current?.focus(); };
  const closeNavigator = () => { setNavigatorOpen(false); scopeButton.current?.focus(); };

  useEffect(() => {
    const media = window.matchMedia("(min-width: 1101px)");
    const reset = () => { setNavigatorOpen(false); setInspectorOpen(media.matches); };
    media.addEventListener("change", reset);
    return () => media.removeEventListener("change", reset);
  }, []);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (navigatorOpen) closeNavigator();
      else if (center) closeCenter();
      else if (inspectorOpen) closeInspector();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [navigatorOpen, inspectorOpen, center]);

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><span className="brand-mark"><GitFork size={21} /></span><span>Pi Persona <b>Flow</b></span></div>
      <WorkspaceMenu {...props} />
      <div className={`link-state ${link.className}`} role="status" title="Local dashboard connection">
        <i className={link.dotClassName} />{link.label}
      </div>
      {activeSessions !== undefined && <div className="session-count" title="Attached Pi sessions across all workspaces">
        <span>{activeSessions.toLocaleString()} Pi {activeSessions === 1 ? "session" : "sessions"}</span>
        <span className="sr-only"> attached across all workspaces</span>
      </div>}
      <button ref={inspectorButton} className="icon-button" aria-label="Toggle inspector" title="Toggle inspector"
        aria-expanded={inspectorOpen && !center} onClick={() => { setNavigatorOpen(false); setCenter(false); setInspectorOpen(open => center || !open); }}>
        <PanelRight size={18} />
      </button>
    </header>
    <main className={`control-room ${center ? "inbox-open" : inspectorOpen ? "" : "inspector-closed"}`}>
      {navigatorOpen && <button aria-label="Dismiss filters" className="scrim" onClick={closeNavigator} />}
      <aside className={`rail ${navigatorOpen ? "open" : ""}`} aria-label="Workspace filters">
        <div className="rail-heading">
          <h2>Scope</h2>
          <button className="text-button" disabled={!controlsActive} onClick={() => change(EMPTY_FILTERS)}>Reset</button>
          <button className="icon-button mobile-button" aria-label="Close filters" onClick={closeNavigator}><X size={18} /></button>
        </div>
        <label className="select-wrap"><Server size={15} />
          <select aria-label="Instance" value={filters.instance} onChange={event => change({ instance: event.target.value })}>
            <option value="">All instances · {instances.length}</option>
            {review && filters.instance && !presence.instances[filters.instance] &&
              <option value={filters.instance}>Not present · {filters.instance}</option>}
            {instances.map(([key, item]) => <option key={key} value={key}>{instanceOptionLabel(item, owners)}</option>)}
          </select>
          <ChevronDown size={14} />
        </label>
        <label className="select-wrap"><Layers size={15} />
          <select aria-label="Persona" value={filters.persona} onChange={event => change({ persona: event.target.value })}>
            <option value="">All personas</option>
            {review && filters.persona && !personas.includes(filters.persona) &&
              <option value={filters.persona}>Not present · {filters.persona}</option>}
            {personas.map(persona => <option key={persona}>{persona}</option>)}
          </select>
          <ChevronDown size={14} />
        </label>
        <div className="channel-filter">
          <div className="eyebrow">Channel</div>
          <div className="segmented" role="group" aria-label="Message channel filter">
            {(["all", "intercom", "exocom"] as const).map(channel =>
              <button key={channel} aria-pressed={filters.channel === channel} onClick={() => change({ channel })}>{channel}</button>)}
          </div>
        </div>
        <Navigator graph={visible} selected={selected} onSelect={select} />
      </aside>

      <section className="workspace" aria-label="Session topology">
        <div className="workspace-head">
          <button ref={scopeButton} className="icon-button mobile-button" aria-expanded={navigatorOpen} aria-label="Toggle filters"
            onClick={() => { setInspectorOpen(false); setCenter(false); setNavigatorOpen(open => !open); }}><PanelLeft size={18} /></button>
          <h1 className="sr-only">{review ? "Recorded" : "Live"} {view === "Map" ? "topology" : view}</h1>
          <div className="view-tabs" role="group" aria-label="Dashboard view">
            {(Object.keys(views) as Array<keyof typeof views>).map(name => {
              const Icon = views[name];
              return <button key={name} onClick={() => { setFocus(undefined); setView(name); setCenter(false); }} aria-pressed={view === name}><Icon size={16} />{name}</button>;
            })}
          </div>
          <button ref={centerButton} className="attention-toggle" aria-expanded={center} data-quiet={!active.length && !elsewhere}
            aria-label={`${review ? "Recorded signals" : "Needs attention"}: ${active.length} here, ${elsewhere} in other workspaces`}
            onClick={() => { setNavigatorOpen(false); setCenter(!center); }}>
            <AlertTriangle size={15} /><span>{review ? "Recorded signals" : "Needs attention"}</span><b>{active.length}</b>
            {elsewhere > 0 && <em title="Live signals in other workspaces">+{elsewhere}</em>}
          </button>
        </div>
        <div className="stats">
          {counts.map(({icon: Icon, label, count}) => <div key={label}><Icon size={15} /><b>{count}</b><span>{label}</span></div>)}
        </div>
        {error && <div role="alert" className="notice"><AlertTriangle size={16} />{error}</div>}
        {timeline.incomplete && <div role="status" className="notice">
          <AlertTriangle size={16} />Partial replay. Earlier events may be missing; some nodes cannot be reconstructed.
        </div>}
        <div className="graph-frame">
          {view === "Trace" && <TraceView key={focus?.id} graph={visible} selected={selected} onSelect={select} scoped={!!usageScope} focus={focus} onClearFocus={() => setFocus(undefined)} />}
          {view === "Traffic" && <TrafficView key={focus?.id} graph={visible} onSelect={select} focus={focus} onClearFocus={() => setFocus(undefined)} />}
          {view === "Usage" && <UsageView graph={visible} samples={samples} onSelect={select} />}
          {view === "Map" && <GraphCanvas graph={visible} samples={samples} selected={selected} onSelect={select} review={review} />}
          {view === "Map" && Object.keys(visible.instances).length === 0 && !Object.keys(visible.peers).length &&
            <div className="empty-graph"><Activity size={30} />
              <b>{controlsActive ? "No matching activity" : review ? "No sessions at this position" : "Waiting for telemetry"}</b>
              {controlsActive ? <button className="text-button" onClick={() => change(EMPTY_FILTERS)}>Reset filters</button>
                : <span>{review ? "Move along the timeline to inspect recorded work." : "Open a reporting Pi session or review retained events."}</span>}
            </div>}
        </div>
        <div className="graph-legend">
          {view === "Map" ? <><span><i />Hierarchy</span>
            {(["intercom", "exocom"] as const).map(channel => {
              const total = visible.messages.filter(message => message.channel === channel).length;
              return <button key={channel} className="traffic-link" data-channel={channel}
                title={`Open retained ${channel} observations`} onClick={() => { change({ channel, attention: "all" }); setView("Traffic"); }}>
                <i />{channel}{total > 0 && <b>{total}</b>}
              </button>;
            })}
            {!review && !center && <label className="finished-filter"><input type="checkbox" checked={includeFinished}
              onChange={event => setIncludeFinished(event.target.checked)} />Finished agents</label>}</>
            : <span>{review ? "Frozen at replay cursor" : "Retained history · includes closed sessions"}</span>}
          <small>{timeline.graph.events.length.toLocaleString()} retained events</small>
        </div>
        <Timeline events={timeline.events} playing={playing} cursor={cursor} onPlay={togglePlay} onCursor={seek} />
      </section>

      {center ? <AttentionCenter graph={history} items={items} review={review} reviewed={props.reviewed} others={others}
        workspace={workspaces.find(w => w.id === selectedWorkspaceId)} onWorkspace={props.openWorkspace}
        onGo={go} onReview={props.mark} onClose={closeCenter} /> : inspectorOpen && <Inspector graph={history} live={!review} selected={selected} onClose={closeInspector} onClear={() => setSelected(undefined)}
        asOf={review ? timeline.events[cursor]?.ts : undefined} onSelect={select}
        overview={<>{view !== "Usage" && <UsageSummary samples={samples} />}<Overview graph={history} items={active} review={review} onOpen={() => setCenter(true)} onSelect={select} /></>} />}
    </main>
  </div>;
}

export default function App() {
  const dashboard = useDashboard();
  const workspace = dashboard.selectedWorkspaceId;
  const [seen, setSeen] = useState<string[]>([]);
  const [requested, setRequested] = useState<string>();
  const prefix = `${workspace}\0`;
  const reviewed = useMemo(() => new Set(seen.filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length))), [seen, prefix]);
  function mark(id: string) {
    const key = prefix + id;
    setSeen(old => old.includes(key) ? old.filter(entry => entry !== key) : [...old, key].slice(-2048));
  }
  useEffect(() => { if (workspace === requested) setRequested(undefined); }, [workspace, requested]);
  // Remount the presentation (including the frozen log and deferred value) on workspace changes.
  return <Workspace key={workspace} {...dashboard} startInCenter={workspace === requested} reviewed={reviewed} mark={mark}
    openWorkspace={id => { setRequested(id); dashboard.selectWorkspace(id); }} />;
}
