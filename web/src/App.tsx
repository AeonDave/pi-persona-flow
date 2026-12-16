import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertTriangle, Bot, ChartGantt, ChevronDown, Coins, Folder, GitFork, Layers, MessagesSquare, Network, PanelLeft, PanelRight, Radio, Server, Terminal, X,
} from "lucide-react";
import { GraphCanvas } from "./GraphCanvas";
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

function Workspace(props: DashboardState) {
  const [view, setView] = useState<keyof typeof views>("Map");
  const { graph, connection, error, selectedWorkspaceId } = props;
  const { filters, setFilters, selected, setSelected, playing, setPlaying, cursor, setCursor } = useWorkspaceViewState(selectedWorkspaceId);
  const [includeFinished, setIncludeFinished] = useState(false);
  const [navigatorOpen, setNavigatorOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1101px)").matches);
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
  const items = useMemo(() => attentionItems(scope), [scope]);
  const visible = useMemo(() => filters.attention === "attention" ? attentionGraph(scope, items) : scope, [filters.attention, scope, items]);
  // Selection can inspect retained work that LIVE has retired, but never a different
  // workspace, channel or session. Reviews remain pinned to the frozen graph.
  const history = useFilteredGraph(timeline.graph, filters);
  const usageScope = filters.instance || filters.persona || filters.attention === "attention" ? visible.instances : undefined;
  const samples = useMemo(() => usageSamples(timeline.graph, usageScope), [timeline.graph, usageScope]);
  const link = connectionPresentation(connection);
  const controlsActive = Object.keys(EMPTY_FILTERS).some(key => filters[key as keyof Filters] !== EMPTY_FILTERS[key as keyof Filters]);
  const counts = [
    { icon: Server, label: "Sessions", count: Object.keys(visible.instances).length },
    { icon: Bot, label: "Agents", count: Object.keys(visible.agents).length },
    { icon: Terminal, label: "Tools running", count: Object.values(visible.tools).filter(tool => liveTool(tool.status)).length },
    { icon: Radio, label: "Peers", count: distinctPeers(visible) },
  ];
  const change = (patch: Partial<Filters>) => {
    setFilters(current => ({ ...current, ...patch }));
    if (patch.instance !== undefined || patch.persona !== undefined) setSelected(undefined);
  };
  const select = (entity: EntityId) => {
    setSelected(entity);
    setInspectorOpen(true);
    setNavigatorOpen(false);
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
      else if (inspectorOpen) closeInspector();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [navigatorOpen, inspectorOpen]);

  return <div className="app-shell">
    <header className="topbar">
      <div className="brand"><span className="brand-mark"><GitFork size={21} /></span><span>Pi Persona <b>Flow</b></span></div>
      <WorkspaceMenu {...props} />
      <div className={`link-state ${link.className}`} role="status" title="Local dashboard connection">
        <i className={link.dotClassName} />{link.label}
      </div>
      <button ref={inspectorButton} className="icon-button" aria-label="Toggle inspector" title="Toggle inspector"
        aria-expanded={inspectorOpen} onClick={() => { setNavigatorOpen(false); setInspectorOpen(open => !open); }}>
        <PanelRight size={18} />
      </button>
    </header>
    <main className={`control-room ${inspectorOpen ? "" : "inspector-closed"}`}>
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
            onClick={() => { setInspectorOpen(false); setNavigatorOpen(open => !open); }}><PanelLeft size={18} /></button>
          <h1 className="sr-only">{review ? "Recorded" : "Live"} {view === "Map" ? "topology" : view}</h1>
          <div className="view-tabs" role="group" aria-label="Dashboard view">
            {(Object.keys(views) as Array<keyof typeof views>).map(name => {
              const Icon = views[name];
              return <button key={name} onClick={() => setView(name)} aria-pressed={view === name}><Icon size={16} />{name}</button>;
            })}
          </div>
          <button className="attention-toggle" aria-pressed={filters.attention === "attention"}
            onClick={() => change({ attention: filters.attention === "all" ? "attention" : "all" })}>
            <AlertTriangle size={15} /><span>Needs attention</span><b>{items.length}</b>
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
          {view === "Trace" && <TraceView graph={visible} selected={selected} onSelect={select} scoped={!!usageScope} />}
          {view === "Traffic" && <TrafficView graph={visible} onSelect={select} />}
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
                title={`Open retained ${channel} observations`} onClick={() => { change({ channel }); setView("Traffic"); }}>
                <i />{channel}{total > 0 && <b>{total}</b>}
              </button>;
            })}
            {!review && <label className="finished-filter"><input type="checkbox" checked={includeFinished}
              onChange={event => setIncludeFinished(event.target.checked)} />Finished agents</label>}</>
            : <span>{review ? "Frozen at replay cursor" : "Retained history · includes closed sessions"}</span>}
          <small>{timeline.graph.events.length.toLocaleString()} retained events</small>
        </div>
        <Timeline events={timeline.events} playing={playing} cursor={cursor} onPlay={togglePlay} onCursor={setCursor} />
      </section>

      {inspectorOpen && <Inspector graph={history} live={!review} selected={selected} onClose={closeInspector} onClear={() => setSelected(undefined)}
        asOf={review ? timeline.events[cursor]?.ts : undefined} onSelect={select}
        overview={<>{view !== "Usage" && <UsageSummary samples={samples} />}<Overview graph={filters.attention === "attention" ? visible : history} items={items} onSelect={select} /></>} />}
    </main>
  </div>;
}

export default function App() {
  const dashboard = useDashboard();
  // Remount the presentation (including the frozen log and deferred value) on workspace changes.
  return <Workspace key={dashboard.selectedWorkspaceId} {...dashboard} />;
}
