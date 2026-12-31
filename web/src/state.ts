import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseTelemetryEvent, type TelemetryEvent } from "../../shared/protocol";
import type { WorkspaceCatalog, WorkspaceSummary } from "../../shared/workspaces";
import { createGraphState, entityKey, fallbackInstance, MAX_EVENTS, reduceTelemetry, terminalTool, type AgentView, type GraphState, type InstanceView } from "../../src/reducer";

import { attentionItems, type AttentionItem } from "../../src/attention";
export { attentionItems, type AttentionItem };

export type ConnectionState = "connecting" | "live" | "offline";
export type Attention = "all" | "attention";

export interface Filters {
  instance: string;
  persona: string;
  channel: "all" | "intercom" | "exocom";
  attention: Attention;
}

export interface DashboardState {
  graph: GraphState;
  cursor: number;
  connection: ConnectionState;
  workspaces: WorkspaceSummary[];
  selectedWorkspaceId: string;
  selectWorkspace: (id: string) => void;
  error?: string;
}

interface SnapshotFrame { cursor: number; state: GraphState; streamEpoch?: string }
interface DeltaFrame { cursor: number; event: TelemetryEvent }

function snapshotFrame(value: unknown): SnapshotFrame | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as { cursor?: unknown; state?: unknown; streamEpoch?: unknown };
  if (!Number.isSafeInteger(candidate.cursor) || (candidate.cursor as number) < 0 || !candidate.state || typeof candidate.state !== "object") return undefined;
  if (candidate.streamEpoch !== undefined && (typeof candidate.streamEpoch !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(candidate.streamEpoch))) return undefined;
  const state = candidate.state as Partial<GraphState>;
  if (!state.instances || !state.agents || !state.tools || !Array.isArray(state.messages) || !Array.isArray(state.events)) return undefined;
  return { cursor: candidate.cursor as number, state: candidate.state as GraphState,
    ...(typeof candidate.streamEpoch === "string" ? { streamEpoch: candidate.streamEpoch } : {}),
  };
}

/** The service outlives an update, while a page reload already loads this build. An older service
 * forwards an attempt it does not know as a bare envelope: accept its place in the sequence, or the
 * next event would report a gap that never happened. The reducer ignores the empty payload. */
function bareAttempt(value: unknown): TelemetryEvent | undefined {
  const { type, payload } = (value ?? {}) as { type?: unknown; payload?: unknown };
  if (type !== "agent.attempt" || !payload || typeof payload !== "object" || Object.keys(payload).length) return undefined;
  const envelope = parseTelemetryEvent({ ...value as object, type: "agent.attempt.bare" });
  return envelope && { ...envelope, type } as TelemetryEvent;
}

function deltaFrame(value: unknown): DeltaFrame | undefined {
  if (!value || typeof value !== "object") return undefined;
  const candidate = value as { cursor?: unknown; event?: unknown };
  const event = parseTelemetryEvent(candidate.event) ?? bareAttempt(candidate.event);
  if (!Number.isSafeInteger(candidate.cursor) || (candidate.cursor as number) < 1 || !event) return undefined;
  return { cursor: candidate.cursor as number, event };
}

function foldEvents(graph: GraphState, events: readonly TelemetryEvent[], from: number, to: number): GraphState {
  for (let index = from; index <= to; index += 1) {
    const event = events[index];
    if (event) graph = reduceTelemetry(graph, event);
  }
  return graph;
}

function timelineEnd(events: readonly TelemetryEvent[], position: number): number {
  return Math.max(-1, Math.min(events.length - 1, Math.trunc(position)));
}

function tokenFromLocation(): string {
  return new URLSearchParams(window.location.search).get("token") ?? "";
}

function workspaceFromLocation(): string {
  return typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("workspace") ?? "";
}

function setWorkspaceInLocation(workspaceId: string, replace: boolean): void {
  const url = new URL(window.location.href);
  if (workspaceId) url.searchParams.set("workspace", workspaceId);
  else url.searchParams.delete("workspace");
  const destination = `${url.pathname}${url.search}${url.hash}`;
  if (replace) window.history.replaceState(window.history.state, "", destination);
  else window.history.pushState(window.history.state, "", destination);
}

function parseWorkspaceCatalog(value: unknown): WorkspaceCatalog | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const candidate = value as { workspaces?: unknown; defaultWorkspaceId?: unknown };
  if (!Array.isArray(candidate.workspaces)) return undefined;
  const workspaces: WorkspaceSummary[] = [];
  for (const value of candidate.workspaces) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const workspace = value as Partial<WorkspaceSummary>;
    if (typeof workspace.id !== "string" || workspace.id.length === 0
      || typeof workspace.label !== "string" || typeof workspace.activeSessions !== "number"
      || !Number.isInteger(workspace.activeSessions) || workspace.activeSessions < 0
      || (workspace.attentionCount !== undefined && (!Number.isSafeInteger(workspace.attentionCount) || workspace.attentionCount < 0))
      || typeof workspace.lastSeenAt !== "number" || !Number.isFinite(workspace.lastSeenAt)) return undefined;
    workspaces.push(workspace as WorkspaceSummary);
  }
  if (candidate.defaultWorkspaceId !== undefined && typeof candidate.defaultWorkspaceId !== "string") return undefined;
  return {
    workspaces,
    ...(typeof candidate.defaultWorkspaceId === "string" ? { defaultWorkspaceId: candidate.defaultWorkspaceId } : {}),
  };
}

function endpoint(path: string, token: string, workspaceId = "", after = "", streamEpoch = ""): string {
  const params = new URLSearchParams({ token });
  if (workspaceId) params.set("workspace", workspaceId);
  if (after) params.set("after", after);
  if (streamEpoch) params.set("streamEpoch", streamEpoch);
  return `${path}?${params.toString()}`;
}

export function useDashboard(): DashboardState {
  const [stream, setStream] = useState<Omit<DashboardState, "workspaces" | "selectedWorkspaceId" | "selectWorkspace">>({ graph: createGraphState(), cursor: 0, connection: "connecting" });
  const [catalog, setCatalog] = useState<WorkspaceCatalog>({ workspaces: [] });
  const [catalogLoaded, setCatalogLoaded] = useState(false);
  const [catalogError, setCatalogError] = useState<string>();
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(workspaceFromLocation);
  const seenWorkspaceIds = useRef(new Set<string>());

  useEffect(() => {
    let disposed = false;
    let inFlight: AbortController | undefined;
    const token = tokenFromLocation();
    const refreshCatalog = async (): Promise<void> => {
      if (inFlight) return;
      const controller = new AbortController();
      inFlight = controller;
      let timedOut = false;
      const deadline = window.setTimeout(() => { timedOut = true; controller.abort(); }, 10_000);
      try {
        const response = await fetch(endpoint("/api/workspaces", token), {
          headers: { Accept: "application/json" }, signal: controller.signal,
        });
        if (response.status === 401 || response.status === 403) throw new Error("Not authorized — this dashboard needs its session token. Run /dashboard in pi, or /dashboard status to copy the link.");
        if (!response.ok) throw new Error(`workspace catalog returned ${response.status}`);
        const next = parseWorkspaceCatalog(await response.json());
        if (!next) throw new Error("workspace catalog schema is incompatible");
        if (disposed) return;
        for (const workspace of next.workspaces) seenWorkspaceIds.current.add(workspace.id);
        setCatalog(next);
        setCatalogLoaded(true);
        setCatalogError(undefined);
      } catch (error) {
        if (disposed || (controller.signal.aborted && !timedOut)) return;
        setCatalogError(timedOut ? "Workspace catalog request timed out — retrying" : error instanceof Error ? error.message : "Unable to load workspace catalog");
      } finally {
        window.clearTimeout(deadline);
        if (inFlight === controller) inFlight = undefined;
      }
    };

    void refreshCatalog();
    const timer = window.setInterval(() => { void refreshCatalog(); }, 2000);
    return () => { disposed = true; window.clearInterval(timer); inFlight?.abort(); };
  }, []);

  // Never publish the next workspace's identity beside the previous graph, even
  // for one render before the stream effect tears down the old subscription.
  const switchWorkspace = useCallback((id: string) => {
    if (id === selectedWorkspaceId) return;
    setSelectedWorkspaceId(id);
    setStream({ graph: createGraphState(), cursor: 0, connection: "connecting" });
  }, [selectedWorkspaceId]);

  useEffect(() => {
    const onPopState = (): void => switchWorkspace(workspaceFromLocation());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [switchWorkspace]);

  useEffect(() => {
    if (!catalogLoaded) return;
    const hasWorkspace = (id: string): boolean => catalog.workspaces.some((workspace) => workspace.id === id);
    const requested = workspaceFromLocation();
    const requestedWasKnown = requested !== "" && seenWorkspaceIds.current.has(requested);
    const currentWasKnown = selectedWorkspaceId !== "" && seenWorkspaceIds.current.has(selectedWorkspaceId);
    const fallback = (catalog.defaultWorkspaceId && hasWorkspace(catalog.defaultWorkspaceId)
      ? catalog.defaultWorkspaceId : catalog.workspaces[0]?.id) ?? "";
    // An explicit unknown URL remains explicit so the workspace endpoint can return 404; it must
    // never quietly show another workspace. A workspace removed from the live catalog falls back.
    const next = requested && hasWorkspace(requested) ? requested
      : requested && !requestedWasKnown ? requested
        : selectedWorkspaceId && hasWorkspace(selectedWorkspaceId) ? selectedWorkspaceId
          : selectedWorkspaceId && !currentWasKnown ? selectedWorkspaceId
            : fallback;
    switchWorkspace(next);
    if (next !== requested) setWorkspaceInLocation(next, true);
  }, [catalog, catalogLoaded, selectedWorkspaceId, switchWorkspace]);

  const selectionState = selectedWorkspaceId === "" ? "none"
    : catalog.workspaces.some((workspace) => workspace.id === selectedWorkspaceId) ? "available"
      : seenWorkspaceIds.current.has(selectedWorkspaceId) ? "removed" : "explicit-unknown";

  useEffect(() => {
    if (!catalogLoaded) return;
    if (selectionState === "none" || selectionState === "removed") {
      setStream({ graph: createGraphState(), cursor: 0, connection: "offline" });
      return;
    }

    const token = tokenFromLocation();
    const workspaceId = selectedWorkspaceId;
    let inFlight: AbortController | undefined;
    let source: EventSource | undefined;
    let retry: number | undefined;
    let retryDelay = 1_000;
    let disposed = false;
    setStream({ graph: createGraphState(), cursor: 0, connection: "connecting" });

    const scheduleRetry = (): void => {
      if (disposed || retry !== undefined) return;
      retry = window.setTimeout(() => { retry = undefined; void load(); }, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30_000);
    };
    const load = async (): Promise<void> => {
      if (disposed || inFlight || source) return;
      const controller = new AbortController();
      inFlight = controller;
      let retryable = true;
      let timedOut = false;
      const deadline = window.setTimeout(() => { timedOut = true; controller.abort(); }, 10_000);
      try {
        const response = await fetch(endpoint("/api/snapshot", token, workspaceId), {
          headers: { Accept: "application/json" }, signal: controller.signal,
        });
        retryable = [408, 425, 429].includes(response.status) || response.status >= 500
          || (response.status === 404 && selectionState === "available");
        if (response.status === 401 || response.status === 403) {
          throw new Error("Not authorized — this dashboard needs its session token. Run /dashboard in pi, or /dashboard status to copy the link.");
        }
        if (response.status === 404) throw new Error(retryable ? "Workspace is reconnecting" : "Workspace not found — choose a workspace from the refreshed list.");
        if (!response.ok) throw new Error(`snapshot returned ${response.status}`);
        const value: unknown = await response.json();
        const initial = snapshotFrame(value);
        if (!initial) throw new Error("snapshot schema is incompatible");
        if (disposed || controller.signal.aborted) return;
        setStream({ graph: initial.state, cursor: initial.cursor, connection: "connecting" });
        const nextSource = new EventSource(endpoint("/api/stream", token, workspaceId, String(initial.cursor), initial.streamEpoch));
        source = nextSource;
        const isCurrentSource = (): boolean => !disposed && source === nextSource;
        const failFrame = (): void => {
          setStream((current) => isCurrentSource() ? { ...current, error: "Received an unreadable telemetry frame" } : current);
        };
        nextSource.onopen = () => {
          if (!isCurrentSource()) return;
          retryDelay = 1_000;
          setStream((current) => isCurrentSource() ? { ...current, connection: "live", error: undefined } : current);
        };
        nextSource.addEventListener("telemetry", ((message: MessageEvent<string>) => {
          if (!isCurrentSource()) return;
          try {
            const delta = deltaFrame(JSON.parse(message.data));
            if (!delta) return failFrame();
            setStream((current) => !isCurrentSource() || delta.cursor <= current.cursor ? current : {
              graph: reduceTelemetry(current.graph, delta.event), cursor: delta.cursor, connection: "live",
            });
          } catch { failFrame(); }
        }) as EventListener);
        nextSource.addEventListener("snapshot", ((message: MessageEvent<string>) => {
          if (!isCurrentSource()) return;
          try {
            const snapshot = snapshotFrame(JSON.parse(message.data));
            if (!snapshot) return failFrame();
            setStream((current) => isCurrentSource() ? { graph: snapshot.state, cursor: snapshot.cursor, connection: "live" } : current);
          } catch { failFrame(); }
        }) as EventListener);
        nextSource.onerror = () => {
          if (!isCurrentSource()) return;
          setStream((current) => ({ ...current, connection: "offline", error: "Stream disconnected — retrying" }));
          // HTTP errors can permanently close native EventSource. Recheck the authenticated
          // snapshot before replacing it; CONNECTING sources retain their built-in reconnect.
          if (nextSource.readyState === EventSource.CLOSED) {
            nextSource.close();
            source = undefined;
            scheduleRetry();
          }
        };
      } catch (error) {
        if (disposed || (controller.signal.aborted && !timedOut)) return;
        const shouldRetry = retryable || timedOut || error instanceof TypeError;
        const detail = timedOut ? "Snapshot request timed out" : error instanceof Error ? error.message : "Unable to load snapshot";
        setStream((current) => ({ ...current, connection: "offline", error: shouldRetry ? `${detail} — retrying` : detail }));
        if (shouldRetry) scheduleRetry();
      } finally {
        window.clearTimeout(deadline);
        if (inFlight === controller) inFlight = undefined;
      }
    };

    void load();
    return () => { disposed = true; if (retry !== undefined) window.clearTimeout(retry); inFlight?.abort(); source?.close(); };
  }, [catalogLoaded, selectedWorkspaceId, selectionState]);

  const selectWorkspace = useCallback((id: string): void => {
    if (!catalog.workspaces.some((workspace) => workspace.id === id) || id === selectedWorkspaceId) return;
    setWorkspaceInLocation(id, false);
    switchWorkspace(id);
  }, [catalog.workspaces, selectedWorkspaceId, switchWorkspace]);

  const error = stream.error ?? catalogError;
  return {
    ...stream,
    ...(error !== undefined ? { error } : {}),
    workspaces: catalog.workspaces,
    selectedWorkspaceId,
    selectWorkspace,
  };
}

/** The slider addresses at most this many trailing events; a cursor is a position inside that window. */
export const TIMELINE_WINDOW = 120;

export interface TimelineView {
  /** Pin the displayed log before seeking so a concurrent delta cannot shift a chosen position. */
  freeze: () => void;
  /** Review only: older entities may not be reconstructible. */
  incomplete: boolean;
  /** Capacity of the complete retained workspace log (frozen in review), not of the slider or cursor prefix. */
  atLimit: boolean;
  /** Known sequence gaps in the workspace graph being rendered, without future events in review. */
  hasKnownGaps: boolean;
  /** The streams those gaps belong to, by exact key. A stream here may have no instance view. */
  gapStreams: readonly string[];
  /** The event window the slider addresses. REVIEW holds it completely still: its length does not grow
   *  while deltas arrive, so a slider count that stops moving mid-review is the freeze, not a stale frame. */
  events: readonly TelemetryEvent[];
  /** What to render: live state in LIVE, the reconstruction at the cursor in REVIEW. */
  graph: GraphState;
}

interface ReplayCache { log: readonly TelemetryEvent[]; end: number; graph: GraphState; checkpoints: GraphState[] }

/** Events per replay checkpoint. The retained log is capped at MAX_EVENTS (5 000), so this keeps at
 *  most ~20 snapshots — and reductions are persistent, so the snapshots share almost all their
 *  structure. It bounds the worst backwards seek to one block instead of the whole log. */
const REPLAY_CHECKPOINT = 250;

/** Fold `[from, to]` onto `base`, recording a checkpoint at every block boundary it crosses. */
function foldCheckpointed(
  graph: GraphState,
  events: readonly TelemetryEvent[],
  from: number,
  to: number,
  checkpoints: GraphState[],
): GraphState {
  let index = Math.max(0, from);
  while (index <= to) {
    const stop = Math.min(to, (Math.floor(index / REPLAY_CHECKPOINT) + 1) * REPLAY_CHECKPOINT - 1);
    graph = foldEvents(graph, events, index, stop);
    index = stop + 1;
    if (index % REPLAY_CHECKPOINT === 0) checkpoints[index / REPLAY_CHECKPOINT] = graph;
  }
  return graph;
}

/** REVIEW replays the log captured when the cursor appeared, not the live one. Reading the live log would
 *  slide the reviewed moment out from under the user, and — because every accepted delta hands us a fresh
 *  log identity — would re-fold the whole window on the main thread for each event that arrives. Holding
 *  the log still also lets a forward step resume from the last position instead of starting over.
 *  An empty log is the one thing not worth freezing: a cursor taken before the first event would otherwise
 *  hold the dashboard on nothing while the stream fills. Returning to LIVE drops both the freeze and the
 *  cached reconstruction, so a review costs one refold to re-enter rather than pinning a window for good. */
export function useTimelineView(graph: GraphState, cursor: number | undefined): TimelineView {
  const frozen = useRef<readonly TelemetryEvent[] | undefined>(undefined);
  if (cursor === undefined) frozen.current = undefined;
  else if (frozen.current === undefined && graph.events.length > 0) frozen.current = graph.events;
  const log = frozen.current ?? graph.events;
  const freeze = useCallback(() => {
    if (log.length) frozen.current = log;
  }, [log]);
  const events = useMemo(() => log.slice(-TIMELINE_WINDOW), [log]);
  const replay = useRef<ReplayCache | undefined>(undefined);
  const reviewed = useMemo(() => {
    if (cursor === undefined) { replay.current = undefined; return undefined; }
    const end = timelineEnd(log, log.length - events.length + Math.trunc(cursor));
    const cache = replay.current;
    const sameLog = cache !== undefined && cache.log === log;
    // Checkpoint 0 is the empty graph, so a backwards seek always has SOMETHING to resume from.
    const checkpoints = sameLog ? cache.checkpoints : [createGraphState()];
    // Resuming only forwards was the bug: a leftward slider drag fires one onChange per step, and each
    // one re-reduced the whole retained window synchronously during render. Seeking back now costs one
    // checkpoint block, not the entire log.
    const resumeFrom = sameLog && cache.end <= end
      ? { graph: cache.graph, from: cache.end + 1 }
      : (() => {
          const block = Math.min(Math.max(0, Math.floor(end / REPLAY_CHECKPOINT)), checkpoints.length - 1);
          return { graph: checkpoints[block]!, from: block * REPLAY_CHECKPOINT };
        })();
    const next: ReplayCache = {
      log, end, checkpoints,
      graph: foldCheckpointed(resumeFrom.graph, log, resumeFrom.from, end, checkpoints),
    };
    replay.current = next;
    return next.graph;
  }, [cursor, log, events.length]);
  const visible = reviewed ?? graph;
  const atLimit = log.length >= MAX_EVENTS;
  // Replaying a full window from an empty graph can manufacture a gap starting
  // at 1 for each stream whose first event aged out. Only interior jumps prove
  // a discontinuity in that replay. The capacity warning still covers its start.
  const gapStreams = Object.keys(visible.gaps)
    .filter(key => !(reviewed && atLimit) || visible.gaps[key]!.some(gap => gap.from > 1));
  const hasKnownGaps = gapStreams.length > 0;
  return { events, freeze, graph: visible, atLimit, hasKnownGaps, gapStreams, incomplete: !!reviewed && (atLimit || hasKnownGaps) };
}

/** Explicit stop closes outstanding work; a stale notice does not. Neither stream is live. */
export function liveStream(status: string): boolean {
  return status !== "stopped" && status !== "stale";
}

/** Concluded subagents stay in the JSONL (REVIEW still has them). LIVE is presence: done/stopped/
 *  failed runs are history. A failed stamp is not a reason to keep a finished card on the canvas —
 *  the operator still sees those errors on the tools of any run that is actually still going. */
export function liveAgent(status: string): boolean {
  return status !== "done" && status !== "stopped" && status !== "failed" && status !== "removed";
}

/** A peer row is keyed `producer::observer::observed`. The observer stream is every prefix that
 *  already exists as a filtered instance key — the same walk the reducer uses when pruning. */
function peerObservedBy(peerKey: string, sessions: Set<string>): boolean {
  for (let cut = peerKey.lastIndexOf("::"); cut > 0; cut = peerKey.lastIndexOf("::", cut - 1)) {
    if (sessions.has(peerKey.slice(0, cut))) return true;
  }
  return false;
}

/** The stream whose snapshot reported this peer row. Segments escape ":", so the cut is exact. */
export function peerObserver(peerKey: string): string {
  return peerKey.slice(0, peerKey.lastIndexOf("::"));
}

/** The instance card a peer/exocom endpoint key refers to. Both are `producer::observer::observed`
 *  (or `producer::observer` for a self-reference); the pi being named is the LAST segment. */
export function instanceKeyForPeer(peerKey: string): string {
  const producer = peerKey.slice(0, Math.max(0, peerKey.indexOf("::")));
  const observed = peerKey.slice(peerKey.lastIndexOf("::") + 2);
  return producer && observed ? `${producer}::${observed}` : peerKey;
}

/** Preserve the hierarchy needed to render an alerting node while excluding unrelated branches. */
export function attentionGraph(graph: GraphState, items = attentionItems(graph)): GraphState {
  const visibleAgentKeys = new Set<string>();
  const sessions = new Set<string>();
  for (const { entity, session } of items) {
    sessions.add(session);
    if (entity.type === "agent") visibleAgentKeys.add(entity.key);
    if (entity.type === "tool") {
      const owner = graph.tools[entity.key]?.agentKey;
      if (owner && graph.agents[owner]) visibleAgentKeys.add(owner);
    }
  }
  const pending = [...visibleAgentKeys];
  while (pending.length > 0) {
    const parentKey = graph.agents[pending.pop()!]?.parentKey;
    if (parentKey && graph.agents[parentKey] && !visibleAgentKeys.has(parentKey)) {
      visibleAgentKeys.add(parentKey);
      pending.push(parentKey);
    }
  }

  const instances = Object.fromEntries(Object.entries(graph.instances).filter(([key]) => sessions.has(key)));
  const agents = Object.fromEntries(Object.entries(graph.agents).filter(([key]) => visibleAgentKeys.has(key)));
  const knownAgentKeys = new Set(Object.keys(graph.agents));
  const tools = Object.fromEntries(Object.entries(graph.tools).filter(([, tool]) => {
    const session = entityKey(tool.producerId, tool.sessionId);
    return sessions.has(session) && (visibleAgentKeys.has(tool.agentKey) || !knownAgentKeys.has(tool.agentKey));
  }));
  const peers = Object.fromEntries(Object.entries(graph.peers).filter(([key]) => peerObservedBy(key, sessions)));
  const messages = graph.messages.filter((message) => sessions.has(entityKey(message.producerId, message.sessionId)));
  return { ...graph, instances, agents, tools, peers, messages };
}

/**
 * Re-root survivors whose parent did not survive.
 *
 * `computeLayout` reaches agents only by walking DOWN from the roots, so an agent whose `parentKey`
 * no longer resolves is never visited: it, its whole subtree and its tool chips vanish from the
 * canvas while the rail still counts them, and REVIEW — which does not filter — disagrees with LIVE
 * about the same graph. The reducer calls a dangling `parentKey` "the actual defect" and repairs it
 * (`reroot` in src/reducer.ts); every view that prunes agents owes the same repair. One pass is
 * enough: a survivor's parent either survived, or it is re-rooted here and its own children still
 * point at a key that is present.
 */
function rerootOrphans(agents: Record<string, AgentView>): Record<string, AgentView> {
  let repaired: Record<string, AgentView> | undefined;
  for (const [key, agent] of Object.entries(agents)) {
    if (agent.parentKey === undefined || agents[agent.parentKey]) continue;
    repaired ??= { ...agents };
    const { parentKey: _orphaned, ...rest } = agent;
    repaired[key] = rest as AgentView;
  }
  return repaired ?? agents;
}

/**
 * LIVE canvas: a closed Pi stays in the JSONL log (REVIEW can still scrub it) but it is not
 * presence. Without this, every prior `--exocom` session in the workspace reappears as a card.
 */
export function livePresence(graph: GraphState, includeFinished = false): GraphState {
  const described = Object.entries(graph.instances).filter(([, instance]) => liveStream(instance.status));
  // Nothing in the contract obliges a producer to emit instance.*. The reducer mints a minimal stream
  // card on the first event, so its stale clock and this LIVE filter apply equally to every producer.
  const instanceEntries = [...described, ...undescribedStreams(graph)];
  const sessions = new Set(instanceEntries.map(([sessionId]) => sessionId));
  const roster = Object.fromEntries(Object.entries(graph.agents).filter(([, agent]) => sessions.has(entityKey(agent.producerId, agent.sessionId))));
  const liveToolOwners = new Set<string>();
  for (const tool of Object.values(graph.tools)) {
    if (sessions.has(entityKey(tool.producerId, tool.sessionId)) && !terminalTool(tool)) liveToolOwners.add(tool.agentKey);
  }
  const agents = includeFinished ? roster : Object.fromEntries(Object.entries(roster).filter(([, agent]) => liveAgent(agent.status) || liveToolOwners.has(agent.key)));
  const liveAgentKeys = new Set(Object.keys(agents));
  const rosterKeys = new Set(Object.keys(roster));
  const tools = Object.fromEntries(Object.entries(graph.tools).filter(([, tool]) => {
    if (!sessions.has(entityKey(tool.producerId, tool.sessionId))) return false;
    if (liveAgentKeys.has(tool.agentKey)) return true;
    return !rosterKeys.has(tool.agentKey);
  }));
  const peers = Object.fromEntries(Object.entries(graph.peers).filter(([key]) => {
    if (!peerObservedBy(key, sessions)) return false;
    const known = graph.instances[instanceKeyForPeer(key)];
    return !known || liveStream(known.status);
  }));
  const messages = graph.messages.filter((message) => sessions.has(entityKey(message.producerId, message.sessionId)));
  return { ...graph, instances: Object.fromEntries(instanceEntries), agents: rerootOrphans(agents), tools, peers, messages };
}

/** Compatibility fallback for graphs restored from older snapshots without a stream card. */
function undescribedStreams(graph: GraphState): Array<[string, InstanceView]> {
  const minted = new Map<string, InstanceView>();
  const consider = (producerId: string, sessionId: string, ts: number): void => {
    const key = entityKey(producerId, sessionId);
    if (graph.instances[key] || minted.has(key)) return;
    minted.set(key, fallbackInstance(producerId, sessionId, ts));
  };
  for (const agent of Object.values(graph.agents)) consider(agent.producerId, agent.sessionId, agent.startedAt);
  for (const tool of Object.values(graph.tools)) consider(tool.producerId, tool.sessionId, tool.startedAt);
  return [...minted];
}

/** Instance/persona/channel scope for the canvas. Exocom is not a workspace-wide leak: a message
 *  belongs to the stream that published it, same as intercom. Peers follow their observer. */
export function filterGraph(graph: GraphState, filters: Filters): GraphState {
  const instanceEntries = Object.entries(graph.instances).filter(([sessionId, instance]) =>
    (!filters.instance || sessionId === filters.instance) && (!filters.persona || instance.persona === filters.persona));
  const sessions = new Set(instanceEntries.map(([sessionId]) => sessionId));
  const agents = Object.fromEntries(Object.entries(graph.agents).filter(([, agent]) => sessions.has(entityKey(agent.producerId, agent.sessionId))));
  const tools = Object.fromEntries(Object.entries(graph.tools).filter(([, tool]) => sessions.has(entityKey(tool.producerId, tool.sessionId))));
  const peers = Object.fromEntries(Object.entries(graph.peers).filter(([key]) => peerObservedBy(key, sessions)));
  const messages = graph.messages.filter((message) => {
    if (filters.channel !== "all" && message.channel !== filters.channel) return false;
    return sessions.has(entityKey(message.producerId, message.sessionId));
  });
  return { ...graph, instances: Object.fromEntries(instanceEntries), agents: rerootOrphans(agents), tools, peers, messages };
}

/**
 * Drop a scope selection whose option is no longer on offer.
 *
 * A controlled `<select>` with no matching option displays row 0 — "All streams" — while the filter
 * still holds the key of the instance that went away. `filterGraph` then matches nothing: an empty
 * canvas the user cannot clear, because re-picking the row the browser already shows fires no change
 * event. Reconciling the state with the list is what the user is already looking at.
 */
export function reconcileFilters(filters: Filters, instances: Record<string, unknown>, personas: readonly string[], review = false): Filters {
  if (review) return filters; // A missing option may just be later in this frozen log.
  const staleInstance = filters.instance !== "" && instances[filters.instance] === undefined;
  const stalePersona = filters.persona !== "" && !personas.includes(filters.persona);
  if (!staleInstance && !stalePersona) return filters;
  return { ...filters, instance: staleInstance ? "" : filters.instance, persona: stalePersona ? "" : filters.persona };
}

export function useFilteredGraph(graph: GraphState, filters: Filters): GraphState {
  return useMemo(() => filterGraph(graph, filters), [graph, filters]);
}

export function eventLabel(type: string): string {
  return type.replace(".", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
