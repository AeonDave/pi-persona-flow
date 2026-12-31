import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AlertTriangle, ArrowLeft, Bot, ChartGantt, ChevronDown, Coins, Folder, GitFork, Layers, MessagesSquare, Network, PanelLeft, PanelRight, Radio, Server, Terminal, X,
} from "lucide-react";
import { GraphCanvas } from "./GraphCanvas";
import { AttentionCenter, type Destination, type SignalPosition } from "./Attention";
import type { AttentionItem } from "../../src/attention";
import { entityKey } from "../../src/reducer";
import { TraceView, TrafficView } from "./Activity";
import { UsageSummary, UsageView } from "./Usage";
import { selectUsage, usagePosition, usageSamples } from "./usage/select";
import { Inspector } from "./Inspector";
import { Navigator, Overview } from "./Navigator";
import { Timeline } from "./Timeline";
import { TelemetryHealth } from "./TelemetryHealth";
import {
  distinctPeers, instanceOptionLabel, liveTool, workspaceOptionLabel, type EntityId,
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
type View = keyof typeof views;

/** A visit to the evidence behind an alert, a node or a tool. It narrows one view and
 * remembers where it started; the reader's own filters are never rewritten. */
type Visit = {
  id: string;
  destination: Exclude<View, "Map">;
  focused: boolean;
  /** Its owning stream: the visit ends when that stream leaves the scope. */
  session?: string;
  entity?: EntityId;
  messageKey?: string;
  toolKeys?: readonly string[];
  tool?: string;
  /** Present only when it began in the signals panel, which it can restore. */
  position?: SignalPosition;
  previousView: View;
  previousSelection?: EntityId;
  inspectorWasOpen: boolean;
};

type AttentionState = {
  startInCenter: boolean;
  reviewed: ReadonlySet<string>;
  mark: (id: string) => void;
  openWorkspace: (id: string) => void;
};

function Workspace(props: DashboardState & AttentionState) {
  const [view, setView] = useState<View>("Map");
  const [visit, setVisit] = useState<Visit>();
  const visits = useRef(0);
  const [centerPosition, setCenterPosition] = useState<SignalPosition>();
  const centerButton = useRef<HTMLButtonElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const { graph, connection, error, selectedWorkspaceId, workspaces } = props;
  // An empty catalog is also the initial state; don't present it as a measured zero.
  const activeSessions = workspaces.length ? workspaces.reduce((total, workspace) => total + workspace.activeSessions, 0) : undefined;
  const { filters: baseFilters, setFilters, selected, setSelected, playing, setPlaying, cursor, setCursor } = useWorkspaceViewState(selectedWorkspaceId, props.startInCenter);
  const center = baseFilters.attention === "attention";
  const setCenter = (open: boolean) => {
    if (!open) setCenterPosition(undefined);
    setFilters(current => ({ ...current, attention: open ? "attention" : "all" }));
  };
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

  const owner = visit?.session ? timeline.graph.instances[visit.session] : undefined;
  // In review a missing owner may just come later in the frozen log: the visit waits for it,
  // showing nothing, rather than widening to every session.
  const inScope = visit && (!visit.session || (owner ? !baseFilters.persona || owner.persona === baseFilters.persona : review));
  const detail = inScope && reconcileFilters(baseFilters, presence.instances, personas, review) === baseFilters ? visit : undefined;
  useEffect(() => {
    if (visit && !detail) { setVisit(undefined); setSelected(undefined); }
  }, [visit, detail, setSelected]);

  const seek = useCallback((position?: number) => {
    // An alert belongs to its moment; a node can be followed along the timeline.
    if (visit?.position) { setVisit(undefined); setSelected(undefined); }
    setCenterPosition(undefined);
    if (position !== undefined) timeline.freeze();
    setCursor(position);
  }, [visit, setSelected, setCursor, timeline.freeze]);
  const focus = detail?.focused && detail.entity ? { ...detail, entity: detail.entity } : undefined;
  const clearFocus = () => setVisit(current => current && { ...current, focused: false });
  // Usage temporarily narrows the effective scope without overwriting the user's filters.
  const usageInstance = detail?.destination === "Usage" ? detail.session : undefined;
  const filters = useMemo(() => usageInstance ? { ...baseFilters, instance: usageInstance } : baseFilters, [baseFilters, usageInstance]);
  const scope = useFilteredGraph(presence, filters);
  // One scoped, retained source for all views: a terminal failure remains inspectable
  // even when its worker has left the live map. Replay never borrows future rows.
  const history = useFilteredGraph(timeline.graph, filters);
  const items = useMemo(() => attentionItems(history), [history]);
  const active = useMemo(() => review ? items : items.filter(item => item.active && !props.reviewed.has(item.id)), [items, props.reviewed, review]);
  const workspace = workspaces.find(w => w.id === selectedWorkspaceId);
  const others = review ? [] : workspaces.filter(w => w.id !== selectedWorkspaceId && w.attentionCount);
  const elsewhere = others.reduce((n, w) => n + (w.attentionCount ?? 0), 0);
  const visible = useMemo(() => center && view === "Map" && active.length
    ? attentionGraph(history, active) : scope, [center, view, active, history, scope]);
  const usageScope = filters.instance || filters.persona || (center && view === "Map") ? visible.instances : undefined;
  const samples = useMemo(() => view === "Usage" ? [] : usageSamples(timeline.graph, usageScope), [view, timeline.graph, usageScope]);
  const chartScope = filters.instance && !filters.persona ? filters.instance : usageScope;
  const points = useMemo(() => view === "Usage" ? selectUsage(timeline.graph, chartScope, timeline.events) : [],
    [view, timeline.graph, timeline.events, chartScope]);
  const reviewSample = (key: string) => {
    const index = usagePosition(timeline.events, key);
    if (index === undefined || !points.some(point => point.key === key)) return;
    // The visit survives this jump and keeps its scope, so the reader's filters stay untouched.
    // Its place in the signals panel does not: that panel describes another moment.
    setVisit(current => current && { ...current, position: undefined });
    setCenterPosition(undefined);
    setPlaying(false);
    timeline.freeze();
    setCursor(index);
  };
  const controlsActive = Object.keys(EMPTY_FILTERS).some(key => filters[key as keyof Filters] !== EMPTY_FILTERS[key as keyof Filters]);
  const counts = [
    { icon: Server, noun: "Stream", count: Object.keys(visible.instances).length },
    { icon: Bot, noun: "Agent", count: Object.keys(visible.agents).length },
    { icon: Terminal, noun: "Tool", state: " running", count: Object.values(visible.tools).filter(liveTool).length },
    { icon: Radio, noun: "Peer", count: distinctPeers(visible) },
  ];
  const change = (patch: Partial<Filters>) => {
    setVisit(undefined);
    setCenterPosition(undefined);
    setFilters(current => ({ ...current, ...patch }));
    if (visit?.position || patch.instance !== undefined || patch.persona !== undefined) setSelected(undefined);
  };
  const select = (entity: EntityId) => {
    setCenter(false);
    setSelected(entity);
    setInspectorOpen(true);
    setNavigatorOpen(false);
  };
  const closeCenter = () => { setCenter(false); centerButton.current?.focus(); };
  const restore = ({ previousView, previousSelection, inspectorWasOpen }: Visit) => {
    setView(previousView);
    setSelected(previousSelection);
    setInspectorOpen(inspectorWasOpen);
    setVisit(undefined);
  };
  const openCenter = () => {
    setNavigatorOpen(false);
    if (detail?.position) restore(detail);
    setVisit(undefined);
    setCenterPosition(detail?.position);
    setCenter(true);
  };
  const goBack = (from: Visit) => {
    if (from.position) { openCenter(); return; }
    restore(from);
    tabs.current?.querySelectorAll("button")[(Object.keys(views) as View[]).indexOf(from.previousView)]?.focus();
  };
  type Target = Pick<Visit, "session" | "entity" | "messageKey" | "toolKeys" | "tool">;
  const start = (target: Target, destination: Visit["destination"], position?: SignalPosition) => {
    // A further hop returns to the first starting point, not through every step.
    const origin = detail ?? { previousView: view, previousSelection: selected, inspectorWasOpen: inspectorOpen, position };
    const { previousView, previousSelection, inspectorWasOpen } = origin;
    // A new id every time: repeating the same link must reset what was changed since.
    setVisit({ ...target, id: `visit-${++visits.current}`, destination, focused: destination !== "Usage", position: origin.position, previousView, previousSelection, inspectorWasOpen });
    setView(destination);
    // Below this width the inspector covers the destination.
    setInspectorOpen(window.matchMedia("(min-width: 1101px)").matches);
  };
  const openNode = (entity: EntityId, destination: Visit["destination"]) => {
    const node = entity.type === "agent" ? history.agents[entity.key] : entity.type === "tool" ? history.tools[entity.key] : undefined;
    const session = entity.type === "instance" ? entity.key : node && entityKey(node.producerId, node.sessionId);
    start({ session, entity }, destination);
  };
  const openTool = (tool: string) => start({ tool }, "Trace");
  // Health describes the whole workspace, so its streams must open whatever the scope is.
  // Clear only what hides this one; the channel filter never hides a stream.
  const openStream = (key: string) => {
    const { instance, persona } = baseFilters;
    const hiding: Partial<Filters> = {
      ...(instance && instance !== key ? { instance: "" } : {}),
      ...(persona && persona !== timeline.graph.instances[key]?.persona ? { persona: "" } : {}),
    };
    if (Object.keys(hiding).length) change(hiding);
    else if (usageInstance && usageInstance !== key) setVisit(undefined);
    select({ type: "instance", key });
  };
  const go = (item: AttentionItem, destination: Destination, position: SignalPosition) => {
    setCenter(false);
    setNavigatorOpen(false);
    if (destination === "Inspect") { select(item.entity); return; }
    if (destination === "Map") { setView(destination); setIncludeFinished(true); }
    else start(item, destination, position);
    const tool = item.entity.type === "tool" && history.tools[item.entity.key];
    // Canvas chips are capped, so locate a call at its visible owning node.
    const target: EntityId = tool ? history.agents[tool.agentKey] ? { type: "agent", key: tool.agentKey }
      : { type: "instance", key: item.session } : item.entity;
    setSelected(destination === "Map" ? target : item.entity);
    setInspectorOpen(window.matchMedia("(min-width: 1101px)").matches);
    if (destination === "Map") centerButton.current?.focus();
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
      // Let the browser dismiss the top-layer popover without also closing a panel behind it.
      if (window.CSS?.supports("selector(:popover-open)") && document.querySelector(".telemetry-health:popover-open")) return;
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
      <TelemetryHealth connection={connection} workspace={workspace} activeSessions={activeSessions} timeline={timeline} review={review} onSelect={openStream} />
      {activeSessions !== undefined && <div className="session-count" title="Attached Pi sessions across all workspaces">
        <span>{activeSessions.toLocaleString()} Pi<span className="session-word">{activeSessions === 1 ? " session" : " sessions"}</span></span>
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
          <select aria-label="Stream" value={filters.instance} onChange={event => change({ instance: event.target.value })}>
            <option value="">All streams · {instances.length}</option>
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
          <div ref={tabs} className="view-tabs" role="group" aria-label="Dashboard view">
            {(Object.keys(views) as View[]).map(name => {
              const Icon = views[name];
              return <button key={name} onClick={() => { setVisit(undefined); setView(name); setCenter(false); }} aria-pressed={view === name}><Icon size={16} />{name}</button>;
            })}
          </div>
          <button ref={centerButton} className="attention-toggle" aria-expanded={center} data-quiet={!active.length && !elsewhere}
            aria-label={`${review ? "Recorded signals" : "Needs attention"}: ${active.length} here, ${elsewhere} in other workspaces`}
            onClick={() => { if (center) closeCenter(); else openCenter(); }}>
            <AlertTriangle size={15} /><span>{review ? "Recorded signals" : "Needs attention"}</span><b>{active.length}</b>
            {elsewhere > 0 && <em title="Live signals in other workspaces">+{elsewhere}</em>}
          </button>
        </div>
        {detail && !center && <button key={detail.id} className="attention-return" autoFocus onClick={() => goBack(detail)}>
          <ArrowLeft size={15} aria-hidden="true" />Back to {detail.position ? "signals" : detail.previousView}
        </button>}
        <div className="stats">
          {counts.map(({icon: Icon, noun, state = "", count}) =>
            <div key={noun}><Icon size={15} /><b>{count}</b><span>{`${noun}${count === 1 ? "" : "s"}${state}`}</span></div>)}
        </div>
        {error && <div role="alert" className="notice"><AlertTriangle size={16} />{error}</div>}
        {timeline.incomplete && <div role="status" className="notice">
          <AlertTriangle size={16} />Partial replay. Earlier events may be missing; some nodes cannot be reconstructed.
        </div>}
        <div className="graph-frame">
          {view === "Trace" && <TraceView key={detail?.id} tool={detail?.tool} graph={visible} selected={selected} onSelect={select} scoped={!!usageScope} focus={focus} onClearFocus={clearFocus} />}
          {view === "Traffic" && <TrafficView key={focus?.id} graph={visible} onSelect={select} focus={focus} onClearFocus={clearFocus} />}
          {view === "Usage" && <UsageView key={detail?.id} run={detail?.entity?.type === "agent" ? visible.agents[detail.entity.key] : undefined} graph={visible} points={points} onReview={reviewSample} onSelect={select} scope={{
            workspace: workspace?.label ?? "Workspace", instance: filters.instance, persona: filters.persona, channel: filters.channel,
            review, atLimit: timeline.atLimit, hasKnownGaps: timeline.hasKnownGaps,
          }} />}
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
            : <span>{review ? "Frozen at replay cursor" : filters.instance ? "Retained history" : "Retained history · includes closed sessions"}</span>}
          <small>{timeline.graph.events.length.toLocaleString()} retained {timeline.graph.events.length === 1 ? "event" : "events"}</small>
        </div>
        <Timeline events={timeline.events} playing={playing} cursor={cursor} onPlay={togglePlay} onCursor={seek} />
      </section>

      {center ? <AttentionCenter graph={history} items={items} review={review} reviewed={props.reviewed} others={others}
        workspace={workspace} onWorkspace={props.openWorkspace} position={centerPosition}
        onGo={go} onReview={props.mark} onClose={closeCenter} /> : inspectorOpen && <Inspector graph={history} live={!review} totalsShown={view === "Usage" && selected?.type === "instance" && filters.instance === selected.key} selected={selected} onClose={closeInspector} onClear={() => setSelected(undefined)}
        onOpen={destination => { if (selected) openNode(selected, destination); }}
        asOf={review ? timeline.events[cursor]?.ts : undefined} onSelect={select}
        overview={<>{view !== "Usage" && <UsageSummary samples={samples} onOpen={() => { setVisit(undefined); setView("Usage"); }} />}<Overview graph={history} items={active} review={review} onOpen={openCenter} onSelect={select} onTool={openTool} /></>} />}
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
