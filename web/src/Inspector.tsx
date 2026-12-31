import { useMemo, useState, type ReactNode } from "react";
import { ArrowUpLeft, ArrowUpRight, ChevronRight, PanelRight, X } from "lucide-react";
import { CONTEXT_ALERT_PERCENT, entityKey, type AgentView, type GraphState, type InstanceView, type MessageView, type ToolView } from "../../src/reducer";
import {
  agentElapsed, displayAgentStatus, endpoint, formatDuration, formatElapsed, messageRoute, messageRouteIds,
  messagesForSelection, messageTraceMetadata, relative, short, toolsForSelection, toolStats, unresolvedOwner, withoutOutcome, type EntityId,
} from "./presentation";
import { CriticReview, ReviewHistory } from "./ReviewHistory";
import type { UsageObservation } from "../../shared/protocol";
import { instanceKeyForPeer, peerObserver } from "./state";
import { AttemptList } from "./usage/AttemptList";
import { attemptsByNode } from "./usage/attempts";
import { receiptsOf, runIdOf } from "./usage/receipts";
import { usageSamples } from "./usage/select";
import { UsageSummary } from "./Usage";

type Destination = "Trace" | "Traffic" | "Usage";
interface Selection {
  selected?: EntityId;
  onSelect: (entity: EntityId) => void;
  asOf?: number;
}

export function StatusDot({ status }: { status: string }) {
  return <i className="status-dot" data-status={status} aria-hidden="true" />;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children || "—"}</dd></div>;
}

function ContextMeter({ percent }: { percent: number }) {
  return <div className="context-meter" data-high={percent >= CONTEXT_ALERT_PERCENT}>
    <div><span>Context window</span><b>{percent}%</b></div>
    <div className="meter"><i style={{width: `${Math.min(100, percent)}%`}} /></div>
    {percent >= CONTEXT_ALERT_PERCENT && <p>Nearly full. Consider compaction or a handoff in Pi.</p>}
  </div>;
}

function History<T>({ label, rows, step, noun, empty, children }: {
  label: string; rows: T[]; step: number; noun: string; empty: string; children: (row: T) => ReactNode;
}) {
  const [limit, setLimit] = useState(step);
  const shown = rows.slice(0, limit);
  const remaining = rows.length - shown.length;
  return <section className="inspector-section">
    <span className="eyebrow">{label} · {remaining ? `${shown.length} of ${rows.length}` : rows.length}</span>
    {!rows.length && <p className="empty-small">{empty}</p>}
    {shown.map(children)}
    {remaining > 0 && <button className="history-more" onClick={() => setLimit(limit + step)}>
      Show {Math.min(step, remaining)} more {noun}
    </button>}
  </section>;
}

function ToolCalls({ tools, selected, onSelect, asOf, graph }: Selection & { tools: ToolView[]; graph: GraphState }) {
  return <History label="TOOL CALLS" rows={tools} step={12} noun="tools" empty="No tool calls for this node.">
    {tool => <button key={tool.key} className="tool-row"
      aria-pressed={selected?.type === "tool" && selected.key === tool.key}
      onClick={() => onSelect({ type: "tool", key: tool.key })}>
      <StatusDot status={tool.status} /><span title={tool.name}>{tool.name}{unresolvedOwner(tool, graph) && <small>Unresolved · {tool.agentId}</small>}</span><b>{tool.status}</b>
      <em>{tool.durationMs !== undefined ? formatDuration(tool.durationMs) : relative(tool.startedAt, asOf)}</em>
    </button>}
  </History>;
}

/** The other end of a message, when telemetry identifies it exactly. */
function counterpart(graph: GraphState, message: MessageView, selected: EntityId) {
  return [endpoint(graph, message, "from"), endpoint(graph, message, "to")]
    .find(({ entity }) => entity && entity.key !== selected.key)?.entity;
}

function Traffic({ rows, graph, selected, onSelect, asOf }: {
  rows: MessageView[]; graph: GraphState; selected: EntityId; onSelect: (entity: EntityId) => void; asOf?: number;
}) {
  return <History label="RECENT TRAFFIC" rows={rows} step={5} noun="traffic" empty="No message frames for this node.">
    {message => {
      const other = counterpart(graph, message, selected);
      const route = messageRoute(message, selected, graph);
      return <div className="traffic-row" key={message.key}>
      <span className="channel-mark" data-channel={message.channel} />
      <span className="traffic-copy">
        <strong>{message.channel.toUpperCase()} · {message.kind}</strong>
        {other ? <button className="route-link" title={messageRouteIds(message)} onClick={() => onSelect(other)}>{route}</button>
          : <span title={messageRouteIds(message)}>{route}</span>}
        <em title={messageTraceMetadata(message)}>
          {message.size} B · {message.wireId ? `wire ${short(message.wireId, 12)} · ` : ""}
          {message.replyTo ? `reply to ${short(message.replyTo, 12)}` : message.expectsReply ? "reply expected" : "one-way"}
        </em>
      </span>
      <span className="traffic-state"><b>{message.status}</b>
        <time title={new Date(message.ts).toISOString()}>{relative(message.ts, asOf)}</time>
      </span>
    </div>; }}
  </History>;
}

/** What one delegated run cost, from the results that name it. Absence is not zero. */
function RunUsage({ agent, samples, explained }: { agent: AgentView; samples: UsageObservation[]; explained: boolean }) {
  if (samples.length) return <>
    <UsageSummary samples={samples} />
    {samples.length > 1 && <p className="empty-small">{samples.length} results share this ID and may be different runs.</p>}
  </>;
  return agent.endedAt === undefined || explained ? null
    : <p className="empty-small">No usage receipt for this run. Its spend may be missing, or already inside a batch total.</p>;
}

/** From the latest retained event: a producer can be upgraded between two sessions. */
function lastVersion({ events }: GraphState, { producerId, sessionId }: InstanceView) {
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]!;
    if (event.producerId === producerId && event.sessionId === sessionId) return event.producerVersion;
  }
  return undefined;
}

function Details({ graph, selected, onSelect, asOf, onOpen, totalsShown }: Selection & {
  graph: GraphState; selected: EntityId; onOpen?: (destination: Destination) => void; totalsShown?: boolean;
}) {
  const instance = selected.type === "instance" ? graph.instances[selected.key] : undefined;
  const agent = selected.type === "agent" ? graph.agents[selected.key] : undefined;
  const tool = selected.type === "tool" ? graph.tools[selected.key] : undefined;
  const peer = selected.type === "peer" ? graph.peers[selected.key] : undefined;
  const current = instance ?? agent ?? tool;
  const context = instance?.contextPercent ?? peer?.contextPercent;
  const tools = peer ? [] : toolsForSelection(graph, selected);
  const stats = toolStats(tools);
  const status = instance?.status ?? (agent && asOf === undefined ? displayAgentStatus(agent.status, stats) : agent?.status) ?? tool?.status ?? peer?.status;
  const last = instance?.updatedAt ?? agent?.updatedAt ?? tool?.endedAt ?? tool?.startedAt;
  const ownerKey = current ? entityKey(current.producerId, current.sessionId) : undefined;
  const owner = ownerKey ? graph.instances[ownerKey] : undefined;
  const parentKey = tool?.agentKey ?? agent?.parentKey;
  const parent = parentKey ? graph.agents[parentKey] : undefined;
  const messages = messagesForSelection(graph.messages, selected);
  const session = instance ?? (agent && runIdOf(agent) ? owner : undefined);
  const observed = session ? usageSamples(graph, { [ownerKey!]: session }) : [];
  const samples = agent ? receiptsOf(agent, observed) : observed;
  const calls = useMemo(() => selected.type === "agent" ? attemptsByNode(graph.agents).get(selected.key) : undefined, [graph.agents, selected]);
  const observer = peer && peerObserver(selected.key), itself = peer && instanceKeyForPeer(selected.key);
  const version = instance && lastVersion(graph, instance);
  const works = agent || tools.length > 0 || (instance && Object.values(graph.agents).some(item => entityKey(item.producerId, item.sessionId) === ownerKey));
  const destinations: Destination[] = [...(works ? ["Trace"] as const : []), ...(messages.length ? ["Traffic"] as const : []), ...(samples.length && !totalsShown ? ["Usage"] as const : [])];
  return <>
    <div className="inspector-status">
      <StatusDot status={status ?? "idle"} /><b>{status}</b>
      {last !== undefined && <time title={new Date(last).toISOString()}>{relative(last, asOf)}</time>}
    </div>
    {(agent || tool) && (parent || owner) && <button className="parent-link"
      onClick={() => onSelect(parent ? { type: "agent", key: parent.key } : { type: "instance", key: ownerKey! })}>
      <ArrowUpLeft size={15} />{parent?.label ?? owner?.displayName}
    </button>}
    {onOpen && destinations.length > 0 && <div className="inspector-links" role="group" aria-label="Open this node in">
      {destinations.map(name => <button key={name} onClick={() => onOpen(name)}>{name}<ArrowUpRight size={13} aria-hidden="true" /></button>)}
    </div>}
    {(instance ?? owner)?.status === "stale" && <p className="stream-silent">This producer is no longer reporting. The last recorded state is preserved; silence is not a failure.</p>}
    {agent?.review && <CriticReview review={agent.review} />}
    {context !== undefined && <ContextMeter percent={context} />}
    {instance && !totalsShown && <UsageSummary samples={samples} />}
    {agent && runIdOf(agent) && <RunUsage agent={agent} samples={samples} explained={!!calls} />}
    {agent && calls && <AttemptList calls={calls} node={agent} receipts={runIdOf(agent) ? samples : undefined} onSelect={onSelect} />}
    <dl className="detail-list">
      {current && <>
        <Field label="Producer">{current.producerId}{version && ` ${version}`}</Field>
        <Field label="Session">{current.sessionId}</Field>
      </>}
      {agent && <>
        <Field label="Kind">{agent.kind}</Field>
        <Field label="Agent">{agent.agent}</Field>
        <Field label="Run">{agent.id}</Field>
      </>}
      {!tool && <>
        <Field label="Persona">{instance?.persona || agent?.persona || peer?.persona}</Field>
        <Field label="Model">{instance?.model || agent?.model || peer?.model}</Field>
      </>}
      {instance && <>
        <Field label="Duration">{formatElapsed(instance.updatedAt - instance.startedAt)}</Field>
        {instance.pid > 0 && <Field label="PID">{instance.pid}</Field>}
        {instance.exocomEnabled && <Field label="Exocom">enabled</Field>}
        {instance.status === "stale" && instance.reportedStatus && <Field label="Last reported">{instance.reportedStatus}</Field>}
        {instance.status === "stopped" && instance.stoppedReason && <Field label="Closed">{instance.stoppedReason}</Field>}
      </>}
      {agent && <>
        <Field label="Duration">{formatElapsed(agentElapsed(graph, agent))}</Field>
        <Field label="Tools">{stats.total} · {stats.running} live · {stats.failed} failed{stats.noOutcome > 0 && ` · ${stats.noOutcome} no outcome`}</Field>
      </>}
      {peer && <>
        <Field label="Peer ID">{itself && graph.instances[itself]
          ? <button className="text-button" onClick={() => onSelect({ type: "instance", key: itself })}>{peer.sessionId}</button> : peer.sessionId}</Field>
        <Field label="Seen by">{observer && graph.instances[observer]
          ? <button className="text-button" onClick={() => onSelect({ type: "instance", key: observer })}>{graph.instances[observer].displayName}</button> : observer}</Field>
        <Field label="Sent / Received">{peer.sent} / {peer.received}</Field>
      </>}
      {tool && <>
        <Field label="Call">{tool.callId}</Field>
        <Field label="Agent">{unresolvedOwner(tool, graph) ? `Unresolved · ${tool.agentId}` : parent?.label ?? tool.agentId}</Field>
        <Field label="Duration">{tool.durationMs !== undefined ? formatDuration(tool.durationMs) : tool.status === "running" ? "running" : "—"}</Field>
        {withoutOutcome(tool) && <Field label="Outcome">Not recorded. The session closed before this call reported a result.</Field>}
      </>}
    </dl>
    {instance && <ReviewHistory graph={graph} instance={instance} onOpen={key => onSelect({ type: "agent", key })} />}
    {!peer && <ToolCalls graph={graph} tools={tools} selected={selected} onSelect={onSelect} asOf={asOf} />}
    {!tool && <Traffic rows={messages} graph={graph} selected={selected} onSelect={onSelect} asOf={asOf} />}
  </>;
}

export function Inspector({ graph, selected, onClose, onSelect, asOf, overview, onClear, live, onOpen, totalsShown }: Selection & {
  graph: GraphState; onClose: () => void; overview?: ReactNode; onClear?: () => void; live?: boolean;
  onOpen?: (destination: Destination) => void;
  /** The open view already states this stream's totals. */
  totalsShown?: boolean;
}) {
  const title = selected?.type === "instance" ? graph.instances[selected.key]?.displayName
    : selected?.type === "agent" ? graph.agents[selected.key]?.label
    : selected?.type === "tool" ? graph.tools[selected.key]?.name
    : selected?.type === "peer" ? graph.peers[selected.key]?.displayName : undefined;
  return <aside className="inspector" aria-label="Selected node inspector">
    <div className="inspector-head">
      <div>
        <div className="eyebrow"><PanelRight size={14} /> Inspector {selected && <><ChevronRight size={13} /> {selected.type === "instance" ? "stream" : selected.type}</>}</div>
        <h2>{selected ? title ?? (live ? "Node unavailable" : "Not present at this replay position") : "Overview"}</h2>
      </div>
      <button className="icon-button" onClick={onClose} aria-label="Close inspector"><X size={17} /></button>
    </div>
    {selected && onClear && <button className="history-more" onClick={onClear}>Back to overview</button>}
    {selected ? title !== undefined
      ? <Details key={`${selected.type}:${selected.key}`} graph={graph} selected={selected} onSelect={onSelect} asOf={asOf} onOpen={onOpen} totalsShown={totalsShown} />
      : <div className="empty-inspector"><p>This {selected.type === "instance" ? "stream" : selected.type} is {live ? "no longer available in this view." : "not present at this replay position."}</p><code>{short(selected.key, 32)}</code></div>
      : overview}
  </aside>;
}
