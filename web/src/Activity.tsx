import { useMemo, useState } from "react";
import { ArrowRight, Bot, Clock3, Radar, Search, SquareTerminal, Terminal, X } from "lucide-react";
import { entityKey, type GraphState, type MessageView } from "../../src/reducer";
import { isKnownTelemetryEvent } from "../../shared/protocol";
import { traceRows } from "./observations";
import { endpoint, formatDuration, formatTime, type EntityId } from "./presentation";
import { StatusDot } from "./Inspector";

type ActivityFocus = { entity: EntityId; messageKey?: string; toolKeys?: readonly string[] };
type Props = { graph: GraphState; selected?: EntityId; onSelect: (entity: EntityId) => void; focus?: ActivityFocus; onClearFocus?: () => void };

function FocusChip({ focus, onClearFocus }: { focus?: ActivityFocus; onClearFocus?: () => void }) {
  return focus ? <div className="activity-focus">Focused: {focus.entity.type} · {focus.entity.key}
    {onClearFocus && <button aria-label="Clear activity focus" onClick={onClearFocus}><X size={14} /></button>}
  </div> : null;
}
const wakeTools = new Map([["monitor", Radar], ["script", SquareTerminal], ["timer", Clock3]]);
const step = 60;

function More({ count, limit, expand }: { count: number; limit: number; expand: () => void }) {
  return count > limit ? <button className="history-more" onClick={expand}>Show more · {limit} of {count}</button> : null;
}

/** Results describe the job when sampled. Never assume a deadline was met or group
 * timer IDs across attachments (a fresh scheduler can reuse the same number). */
function JobReceipts({ graph, scoped }: { graph: GraphState; scoped: boolean }) {
  const [limit, setLimit] = useState(8);
  const rows = graph.events.flatMap(event => {
    if (!isKnownTelemetryEvent(event) || event.type !== "flow.job") return [];
    const owner = graph.instances[entityKey("pi-persona", event.payload.piSessionId)];
    return scoped && !owner ? [] : [{ event, owner }];
  }).reverse();
  if (!rows.length) return null;
  return <section className="job-receipts" aria-label="Background observations">
    <div className="eyebrow">Job observations · {rows.length}</div>
    {rows.slice(0, limit).map(({ event, owner }) => {
      const { id, piSessionId, deadline, tool, outcome } = event.payload;
      const Icon = wakeTools.get(tool)!;
      return <div key={`${event.sessionId}:${event.seq}`} title={`${piSessionId} / ${event.sessionId}`}>
        <Icon size={15} /><span>{id}<small>{owner?.displayName ?? piSessionId} · {formatTime(event.ts)}</small></span>
        {deadline === undefined ? <span>Result: {outcome}</span> : <span>{tool === "timer" ? "Scheduled" : "Deadline"}<small>{new Date(deadline).toLocaleString()}</small></span>}
      </div>;
    })}
    <More count={rows.length} limit={limit} expand={() => setLimit(limit + 8)} />
  </section>;
}

export function TraceView({ graph, selected, onSelect, scoped, focus, onClearFocus }: Props & { scoped: boolean }) {
  const [filter, setFilter] = useState("All");
  const [limit, setLimit] = useState(step);
  const rows = useMemo(() => traceRows(graph), [graph]);
  const focusedTools = useMemo(() => focus?.entity.type === "tool" ? new Set(focus.toolKeys ?? [focus.entity.key]) : undefined, [focus]);
  const filtered = rows.filter(({ entity, label }) => {
    if (focus) {
      const target = focus.entity;
      if (target.type === "agent") {
        if (!(entity.type === "agent" && entity.key === target.key) &&
            !(entity.type === "tool" && graph.tools[entity.key]?.agentKey === target.key)) return false;
      } else if (target.type === "tool") {
        const selectedTool = graph.tools[target.key];
        if (!selectedTool || entity.type !== "tool" || !focusedTools?.has(entity.key)
          || graph.tools[entity.key]?.agentKey !== selectedTool.agentKey) return false;
      } else if (target.type === "instance") {
        const item = entity.type === "agent" ? graph.agents[entity.key] : graph.tools[entity.key];
        if (!item || entityKey(item.producerId, item.sessionId) !== target.key) return false;
      } else return false;
    }
    return filter === "All" || (filter === "Agents" ? entity.type === "agent"
      : entity.type === "tool" && (filter === "Tools" || wakeTools.has(label)));
  });
  const length = Math.max(1, graph.events.length - 1);
  return <div className="ledger" aria-label="Execution trace">
    <div className="ledger-title"><h2>Execution trace</h2><span>{filtered.length} {filtered.length === 1 ? "row" : "rows"}</span></div>
    <FocusChip focus={focus} onClearFocus={onClearFocus} />
    <div className="segmented" role="group" aria-label="Trace type">
      {["All", "Agents", "Tools", "Background"].map(name => <button key={name} aria-pressed={name === filter}
        onClick={() => { setFilter(name); setLimit(step); }}>{name}</button>)}
    </div>
    <p className="empty-small">{filter === "Background" ? "Monitor, script and timer calls. A finished call does not mean the job ended." : "Latest observations first. Bars join recorded events, not elapsed time."}</p>
    {filter === "Background" && !focus && <JobReceipts graph={graph} scoped={scoped} />}
    <div className="trace-row eyebrow"><span>Activity</span><span>First → latest</span><span>Status</span></div>
    {filtered.slice(0, limit).map(({ label, owner, entity, status, last, start, duration }) => {
      const Icon = entity.type === "agent" ? Bot : wakeTools.get(label) ?? Terminal;
      const active = selected?.type === entity.type && selected.key === entity.key;
      return <button key={entity.type + entity.key} className="trace-row" aria-pressed={active} onClick={() => onSelect(entity)}
        title={`${owner} · ${entity.key} · ${start === undefined ? "Start not retained" : `#${start + 1}`} → #${last + 1}`}>
        <span className="trace-label"><Icon size={15} /><span><b>{label}</b><small>{owner}</small></span></span>
        <span className="span-track" aria-hidden="true"><i data-type={entity.type} data-status={status}
          style={{ left: `${100 * (start ?? last) / length}%`, width: `${100 * (last - (start ?? last)) / length}%` }} /></span>
        <span><StatusDot status={status} /> {status}<small>{duration === undefined ? "—" : formatDuration(duration)}</small></span>
      </button>;
    })}
    {!filtered.length && <p className="empty-small">No recorded calls or agents match this view.</p>}
    <More count={filtered.length} limit={limit} expand={() => setLimit(limit + step)} />
  </div>;
}

function Endpoint({ side, message, graph, onSelect }: Props & { side: "from" | "to"; message: MessageView }) {
  const { entity, label } = endpoint(graph, message, side);
  return entity ? <button title={message[side]} onClick={() => onSelect(entity)}>{label}</button>
    : <code title={`Unresolved endpoint: ${label}`}>{label}</code>;
}

export function TrafficView({ graph, onSelect, focus, onClearFocus }: Props) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(step);
  const match = query.trim().toLowerCase();
  const rows = graph.messages.filter(m => {
    if (focus) {
      const target = focus.entity;
      if (focus.messageKey !== undefined && m.key !== focus.messageKey) return false;
      if (target.type === "agent") {
        if (m.channel !== "intercom" || (m.fromKey !== target.key && m.toKey !== target.key)) return false;
      } else if (target.type === "instance") {
        if (entityKey(m.producerId, m.sessionId) !== target.key) return false;
      } else return false;
    }
    return !match || [m.id, m.kind, m.channel, m.status, m.from, m.to, m.wireId, m.replyTo,
      m.sessionId, endpoint(graph, m, "from").label, endpoint(graph, m, "to").label].some(value => value?.toLowerCase().includes(match));
  }).reverse();
  return <div className="ledger" aria-label="Message routes">
    <div className="ledger-title"><h2>Message routes</h2><span>{rows.length} {rows.length === 1 ? "observation" : "observations"}</span></div>
    <FocusChip focus={focus} onClearFocus={onClearFocus} />
    <label className="search-box"><Search size={16} /><input type="search" value={query} aria-label="Search traffic"
      placeholder="Endpoint, status, wire or reply ID…" onKeyDown={event => {
        if (event.key === "Escape" && query) { setQuery(""); event.stopPropagation(); }
      }} onChange={event => { setQuery(event.target.value); setLimit(step); }} />
      {query && <button aria-label="Clear traffic search" onClick={() => setQuery("")}><X size={14} /></button>}
    </label>
    <p className="empty-small">Latest update first. Each stream reports its own observations. Select a name to inspect it, or expand a row for IDs.</p>
    {rows.slice(0, limit).map(message => {
      const { channel, id, key, kind, status, ts, size, wireId, replyTo, expectsReply, producerId, sessionId } = message;
      const observer = entityKey(producerId, sessionId);
      return <article className="route" key={key} data-channel={channel}>
        <div className="route-head"><b>{channel}</b><span>{kind}</span><time>{formatTime(ts)}</time></div>
        <div className="route-path">
          <Endpoint graph={graph} message={message} side="from" onSelect={onSelect} /><ArrowRight size={16} aria-label="to" />
          <Endpoint graph={graph} message={message} side="to" onSelect={onSelect} />
          <span data-state={status}>{status}</span>
        </div>
        <details>
          <summary>{graph.instances[observer]?.displayName ?? sessionId} · {size} B · {replyTo ? "reply" : expectsReply ? "reply expected" : "one-way"}</summary>
          <dl className="detail-list">
            <div><dt>Observer</dt><dd>{observer}</dd></div>
            <div><dt>Endpoints</dt><dd>{message.from} → {message.to}</dd></div>
            <div><dt>Row</dt><dd>{id}</dd></div>
            {wireId && <div><dt>Wire</dt><dd>{wireId}</dd></div>}
            {replyTo && <div><dt>Reply to</dt><dd><button className="text-button" onClick={() => { setQuery(replyTo); setLimit(step); }}>{replyTo}</button></dd></div>}
          </dl>
        </details>
      </article>;
    })}
    {!rows.length && <p className="empty-small">{focus?.entity.type === "agent" && !match
      ? "No Intercom route matches this exact worker ID in the current scope. Check the owning session in Pi."
      : "No message observations match this view."}</p>}
    <More count={rows.length} limit={limit} expand={() => setLimit(limit + step)} />
  </div>;
}
