/** Human labels never serve as routing identities. */
import { entityKey, terminalTool, type AgentView, type GraphState, type InstanceView, type MessageView, type ToolView } from "../../src/reducer";
import type { MessageStatus } from "../../shared/protocol";
import type { WorkspaceSummary } from "../../shared/workspaces";
import { instanceKeyForPeer, type ConnectionState } from "./state";

export type EntityId = { type: "instance" | "agent" | "peer" | "tool"; key: string };
const MAX_CANVAS_TOOLS = 3;
export function connectionPresentation(connection: ConnectionState): { label: string; className: string; dotClassName: string } {
  // "LIVE" is the replay control's word: this one is about the link, which also stays up in review.
  return { label: connection === "live" ? "CONNECTED" : connection.toUpperCase(), className: `connection-${connection}`, dotClassName: `status-${connection}` };
}

/** The producer publishes `queued` for an open send and replaces that same id when the result lands.
 *  Anything else is history: animating `delivered` made every past exchange crawl forever. */
export function inFlightTraffic(status: MessageStatus | string): boolean {
  return status === "queued";
}

export function shouldAnimateTraffic(active: boolean, reducedMotion: boolean): boolean {
  return active && !reducedMotion;
}

/** Intercom endpoints are `producer::session::agentId`; the instance card is `producer::session`.
 *  Matching only the exact key left the instance inspector empty for the traffic it owns. */
export function messageBelongsToSelection(message: MessageView, selected: EntityId): boolean {
  if (selected.type === "tool") return false;
  if (selected.type === "agent" && message.channel !== "intercom") return false;
  if (selected.type === "peer" && message.channel !== "exocom") return false;
  if (message.fromKey === selected.key || message.toKey === selected.key) return true;
  if (selected.type !== "instance") return false;
  if (entityKey(message.producerId, message.sessionId) === selected.key) return true;
  const nested = `${selected.key}::`;
  return message.fromKey.startsWith(nested) || message.toKey.startsWith(nested);
}

export function messagesForSelection(messages: readonly MessageView[], selected: EntityId): MessageView[] {
  return messages.filter((message) => messageBelongsToSelection(message, selected)).reverse();
}
export function messageTraceMetadata(message: MessageView): string | undefined {
  const fields = [
    message.wireId ? `Wire ID: ${message.wireId}` : undefined,
    message.replyTo ? `Reply to: ${message.replyTo}` : undefined,
  ].filter((field): field is string => field !== undefined);
  return fields.length > 0 ? fields.join("\n") : undefined;
}

/** Navigation and labels use the same exact IDs. A bus handle is not an agent name,
 * and "supervisor" is not a special Exocom session ID. */
export function endpoint(graph: GraphState, message: MessageView, side: "from" | "to"): { label: string; entity?: EntityId } {
  const label = message[side];
  const key = side === "from" ? message.fromKey : message.toKey;
  if (message.channel === "intercom" && label !== "supervisor") {
    const agent = graph.agents[key];
    return agent ? { label: agent.label, entity: { type: "agent", key } } : { label };
  }
  if (!key || (message.channel !== "exocom" && message.channel !== "intercom")) return { label };
  const session = message.channel === "intercom" ? message.sessionId : label;
  const owner = entityKey(message.producerId, session);
  const instance = graph.instances[owner];
  if (instance) return { label: instance.displayName, entity: { type: "instance", key: owner } };
  const peer = message.channel === "exocom" && graph.peers[key];
  return peer ? { label: peer.displayName, entity: { type: "peer", key } } : { label };
}

/** Keep raw telemetry endpoints on the message; this route is only their human-readable presentation. */
export function messageRoute(message: MessageView, selected: EntityId, graph: GraphState): string {
  const { label: from } = endpoint(graph, message, "from");
  const { label: to } = endpoint(graph, message, "to");
  if (selected.type === "instance" && message.channel === "intercom") return `${from} → ${to}`;
  if (message.fromKey === selected.key && message.toKey !== selected.key) return `OUT → ${to}`;
  if (message.toKey === selected.key && message.fromKey !== selected.key) return `IN ← ${from}`;
  if (selected.type === "instance" && entityKey(message.producerId, message.sessionId) === selected.key) {
    if (message.from === message.sessionId && message.to !== message.sessionId) return `OUT → ${to}`;
    if (message.to === message.sessionId && message.from !== message.sessionId) return `IN ← ${from}`;
  }
  return `${from} → ${to}`;
}

/** Raw IDs stay available for diagnosing routes even when the inspector shows display labels. */
export function messageRouteIds(message: MessageView): string {
  return `${message.from} → ${message.to}`;
}

/** Placement only: an unresolved owner remains inspectable under its stream.
 * Never use this fallback to identify a call's actual worker or its siblings. */
export function toolOwnerKey(tool: { agentKey: string; producerId: string; sessionId: string }, agentKeys: ReadonlySet<string>): string {
  return agentKeys.has(tool.agentKey) ? tool.agentKey : entityKey(tool.producerId, tool.sessionId);
}

export function unresolvedOwner(tool: ToolView, graph: GraphState): boolean {
  return !graph.agents[tool.agentKey] && !(tool.producerId === "pi-persona" && tool.agentId === "supervisor");
}

type ToolState = Pick<ToolView, "status" | "endedAt">;

export function liveTool(tool: ToolState): boolean {
  return !terminalTool(tool);
}

/** The session closed before the call reported a result: neither a success nor a failure. */
export function withoutOutcome(tool: ToolState): boolean {
  return terminalTool(tool) && tool.status !== "done" && tool.status !== "failed";
}

function canvasTool(tool: ToolState): boolean {
  return liveTool(tool) || tool.status === "failed";
}

function byToolRank(a: ToolView, b: ToolView): number {
  const rank = (tool: ToolState): number => liveTool(tool) ? 0 : tool.status === "failed" ? 1 : 2;
  return rank(a) - rank(b) || b.startedAt - a.startedAt || a.key.localeCompare(b.key);
}

/** Canvas chips are live work and failures only. Successful history belongs in the inspector,
 *  not as a ring of anonymous dots around a finished subagent. */
export function rankCanvasTools(tools: readonly ToolView[]): { visible: ToolView[]; hidden: number } {
  const ranked = tools.filter(canvasTool).sort(byToolRank);
  const visible = ranked.slice(0, MAX_CANVAS_TOOLS);
  return { visible, hidden: Math.max(0, ranked.length - visible.length) };
}

export function toolStats(tools: readonly ToolView[]): { total: number; failed: number; running: number; noOutcome: number } {
  let failed = 0, running = 0, noOutcome = 0;
  for (const tool of tools) {
    if (tool.status === "failed") failed += 1;
    else if (liveTool(tool)) running += 1;
    else if (withoutOutcome(tool)) noOutcome += 1;
  }
  return { total: tools.length, failed, running, noOutcome };
}

/** Producer labels often already append the model (`name · glm-5.3`). The card draws the model
 *  on its own line, so repeating it in the title is what made the name look truncated. */
export function agentTitle(label: string, model?: string): string {
  const modeled = modelLabel(model);
  if (!modeled) return label;
  const suffix = ` · ${modeled}`;
  return label.endsWith(suffix) ? label.slice(0, -suffix.length).trimEnd() : label;
}

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

/** A running worker has no heartbeat of its own: its owning Pi instance heartbeat is the freshest
 *  clock available. Keep this derived from the supplied graph so replay prefixes remain frozen and
 *  never borrow timestamps from another producer/session or from the wall clock. */
export function agentElapsed(graph: GraphState, agent: AgentView): number {
  if (agent.endedAt !== undefined) return Math.max(0, agent.endedAt - agent.startedAt);
  const owner = graph.instances[entityKey(agent.producerId, agent.sessionId)];
  const latestSignal = Math.max(agent.startedAt, agent.updatedAt, owner?.updatedAt ?? agent.startedAt);
  return Math.max(0, latestSignal - agent.startedAt);
}

export function summaryLine(model: string | undefined, stats: { total: number; failed: number; running: number }, exocomEnabled = false): string {
  const parts: string[] = [];
  const named = modelLabel(model);
  if (named) parts.push(named);
  if (stats.failed) parts.push(`${stats.failed} failed`);
  if (stats.running) parts.push(`${stats.running} live`);
  else if (!stats.failed && stats.total) parts.push(`${stats.total} call${stats.total === 1 ? "" : "s"}`);
  // The producer tells us whether this instance joined the peer plane. Without it the canvas
  // only reveals Exocom once traffic happens, so an idle-but-joined instance looked isolated.
  if (exocomEnabled) parts.push("exocom");
  return parts.join(" · ");
}

/** Producer status is the last stamp, not presence. Live tools mean the run is still going. */
export function displayAgentStatus(status: string, stats: { running: number }): string {
  if (stats.running > 0 && ["failed", "done", "stopped"].includes(status)) return "running";
  return status;
}
export function toolsForSelection(graph: GraphState, selected: EntityId): ToolView[] {
  const tools = Object.values(graph.tools);
  const agentKeys = new Set(Object.keys(graph.agents));
  const ranked = (list: ToolView[]): ToolView[] => [...list].sort((a, b) => b.startedAt - a.startedAt || a.key.localeCompare(b.key));
  if (selected.type === "tool") {
    const current = graph.tools[selected.key];
    if (!current) return [];
    return ranked(tools.filter(tool => tool.agentKey === current.agentKey));
  }
  if (selected.type === "agent") return ranked(tools.filter((tool) => tool.agentKey === selected.key));
  if (selected.type === "instance") return ranked(tools.filter((tool) => toolOwnerKey(tool, agentKeys) === selected.key));
  return [];
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  return `${Math.round(ms / 60_000)}m`;
}

/** The part of a model ref that identifies the MODEL: "openrouter/poolside/laguna-s-2.1:free" is
 *  mostly routing, and clipping it left ("openrouter/pool…") hides the only half a reader wants.
 *  Drop the provider path and the billing/tier suffix, exactly as pi-persona's own tree does. */
export function modelLabel(value: string | undefined): string {
  if (!value) return "";
  return value.split("/").pop()?.split(":")[0] ?? "";
}

export function short(value: string | undefined, length = 22): string {
  if (!value) return "—";
  return value.length > length ? `${value.slice(0, length - 1)}…` : value;
}
export function formatTime(ts: number): string { return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }); }
export function relative(ts: number, asOf?: number): string {
  if (asOf !== undefined) return formatTime(ts);
  const seconds = Math.max(0, Math.round((Date.now() - ts) / 1000));
  return seconds < 60 ? `${seconds}s ago` : `${Math.round(seconds / 60)}m ago`;
}
/** How many PEERS there are, not how many observations were reported. Each instance names every other
 *  in its own peers.snapshot, so a workspace of N mutually-visible pi produces N*(N-1) entries — a
 *  count of 6 for the 3 processes on screen. Distinct observed sessions is the number a reader means. */
export function distinctPeers(graph: GraphState): number {
  return new Set(Object.keys(graph.peers).map(instanceKeyForPeer)).size;
}

/** Display aliases are not identities: disambiguate collisions using the preserved stream key parts. */
export function instanceOptionLabel(instance: InstanceView, instances: readonly InstanceView[]): string {
  const duplicated = instances.some((other) => other !== instance && other.displayName === instance.displayName);
  return duplicated ? `${instance.displayName} · ${instance.producerId}/${instance.sessionId}` : instance.displayName;
}

export function instanceCanvasCaption(instance: Pick<InstanceView, "exocomEnabled"> | undefined): string {
  return instance?.exocomEnabled ? "STREAM / EXOCOM" : "STREAM";
}

export function workspaceOptionLabel(workspace: WorkspaceSummary, workspaces: readonly WorkspaceSummary[]): string {
  const duplicated = workspaces.some((other) => other.id !== workspace.id && other.label === workspace.label);
  const identity = duplicated ? ` · ${workspace.id}` : "";
  const sessions = workspace.activeSessions;
  return `${workspace.label}${identity} · ${sessions} active session${sessions === 1 ? "" : "s"}`;
}
