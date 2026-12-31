import { useMemo, useRef, useState } from "react";
import { ArrowUpRight, Bot, ChevronRight, CircleCheck, Radio, Search, Server, Terminal, X } from "lucide-react";
import { entityKey, type GraphState } from "../../src/reducer";
import { peerObserver, type AttentionItem } from "./state";
import { signalTitle } from "./Attention";
import type { EntityId } from "./presentation";
import { StatusDot } from "./Inspector";

type Row = { entity: EntityId; title: string; detail: string; status: string };
const step = 30;

export function findNodes(graph: GraphState, query: string): Row[] {
  const match = query.trim().toLowerCase();
  const rows: Row[] = [];
  function add(row: Row, ...metadata: (string | undefined)[]) {
    if ([row.title, row.detail, row.entity.key, ...metadata].some(value => value?.toLowerCase().includes(match))) rows.push(row);
  }
  for (const [key, owner] of Object.entries(graph.instances)) {
    add({ entity: { type: "instance", key }, title: owner.displayName, status: owner.status, detail: owner.sessionId },
      owner.persona, owner.model, owner.producerId);
  }
  if (!match) return rows;
  for (const agent of Object.values(graph.agents)) {
    add({ entity: { type: "agent", key: agent.key }, title: agent.label, status: agent.status,
      detail: graph.instances[entityKey(agent.producerId, agent.sessionId)]?.displayName ?? agent.sessionId },
      agent.id, agent.model, agent.kind, agent.persona, agent.agent, agent.review?.status);
  }
  for (const tool of Object.values(graph.tools)) {
    add({ entity: { type: "tool", key: tool.key }, title: tool.name, status: tool.status,
      detail: graph.agents[tool.agentKey]?.label ?? tool.sessionId }, tool.callId);
  }
  for (const [key, peer] of Object.entries(graph.peers)) {
    add({ entity: { type: "peer", key }, title: peer.displayName, status: peer.status, detail: `Peer · seen by ${graph.instances[peerObserver(key)]?.displayName ?? peerObserver(key)}` }, peer.sessionId, peer.persona, peer.model);
  }
  return rows;
}

type Select = (entity: EntityId) => void;

export function Navigator({ graph, selected, onSelect }: { graph: GraphState; selected?: EntityId; onSelect: Select }) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const items = useMemo(() => findNodes(graph, query), [graph, query]);
  const [limit, setLimit] = useState(step);
  return <section className="navigator">
    <label className="search-box">
      <Search size={16} />
      <input type="search" aria-label="Find a session, agent or tool" ref={input} placeholder="Find a node…"
        value={query} onChange={event => { setQuery(event.target.value); setLimit(step); }}
        onKeyDown={event => {
          if (event.key === "Escape" && query) { setQuery(""); event.stopPropagation(); }
          if (event.key === "Enter" && items[0]) onSelect(items[0].entity);
        }} />
      {query && <button aria-label="Clear search" onClick={() => { setQuery(""); input.current?.focus(); }}><X size={14} /></button>}
    </label>
    <div className="nav-heading eyebrow">{query.trim() ? "Matches" : "Streams"} <span>{items.length}</span></div>
    <div className="nav-list">
      {items.slice(0, limit).map(({ entity, title, detail, status }) => {
        const Icon = entity.type === "agent" ? Bot : entity.type === "tool" ? Terminal : entity.type === "peer" ? Radio : Server;
        return <button key={entity.type + entity.key} className="nav-row" onClick={() => onSelect(entity)}
          aria-pressed={selected?.type === entity.type && selected.key === entity.key} title={entity.key}>
          <Icon size={16} />
          <span><b>{title}</b><small>{detail}</small></span>
          <span className="nav-state" title={status}><StatusDot status={status} /><span className="sr-only">{status}</span></span>
        </button>;
      })}
      {!items.length && <p className="empty-small">{query ? "No matching nodes." : "No streams in this view."}</p>}
      {items.length > limit && <button className="history-more" onClick={() => setLimit(limit + step)}>Show more · {limit} of {items.length}</button>}
    </div>
  </section>;
}

function ToolMix({ graph, onTool }: { graph: GraphState; onTool: (name: string) => void }) {
  const groups = new Map<string, { count: number; failed: number }>();
  const tools = Object.values(graph.tools);
  for (const tool of tools) {
    const group = groups.get(tool.name) ?? { count: 0, failed: 0 };
    group.count++;
    if (tool.status === "failed") group.failed++;
    groups.set(tool.name, group);
  }
  if (!tools.length) return null;
  const top = [...groups].sort((a, b) => b[1].count - a[1].count).slice(0, 5);
  return <section className="inspector-section tool-mix">
    <span className="eyebrow">Top tools · {tools.length} retained {tools.length === 1 ? "call" : "calls"}</span>
    {top.map(([name, { count, failed }]) => <button key={name} onClick={() => onTool(name)}
      title={`${name}: ${count} ${count === 1 ? "call" : "calls"} · ${failed} failed · Compare in Trace`}>
      <span>{name}</span><i><i style={{ width: `${count / top[0]![1].count * 100}%` }} /></i>
      <b>{count}</b>{failed > 0 && <em>{failed} failed</em>}
    </button>)}
  </section>;
}

/** Shortcuts use exact keys. Do not mix other workspaces or later replay events. */
export function Overview({ graph, items, onSelect, onTool, review, onOpen }: {
  graph: GraphState; items: AttentionItem[]; onSelect: Select; onTool: (name: string) => void; review: boolean; onOpen: () => void;
}) {
  const recent = Object.values(graph.agents).filter(agent => agent.review)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  return <div className="overview">
    {!Object.keys(graph.instances).length && <p>Select a session, agent or tool to inspect its activity.</p>}
    <section className="inspector-section">
      <button className="inbox-preview" onClick={onOpen}>{review ? "Recorded signals" : "Needs attention"} · {items.length}<ChevronRight size={15} /></button>
      {!items.length && <p className="quiet-state"><CircleCheck size={16} />{review ? "No recorded signals" : "No active alerts"}</p>}
      {items.slice(0, 3).map(item =>
        <button className="jump-row" key={item.id} onClick={() => onSelect(item.entity)} title={item.entity.key}>
          <StatusDot status={item.reason} />
          <span><b>{signalTitle(item)}</b><small>{item.kind === "context" ? item.reason : item.label} · {graph.instances[item.session]?.displayName}</small></span>
          <ChevronRight size={14} />
        </button>)}
      {items.length > 3 && <button className="history-more" onClick={onOpen}>See all {items.length} signals</button>}
    </section>
    <ToolMix graph={graph} onTool={onTool} />
    {recent.length > 0 && <section className="inspector-section">
      <span className="eyebrow">Recent reviews · {recent.length > 5 ? "5 of " : ""}{recent.length}</span>
      {recent.slice(0, 5).map(agent => <button key={agent.key} className="jump-row"
        onClick={() => onSelect({ type: "agent", key: agent.key })} title={agent.key}>
        <StatusDot status={agent.review!.status} />
        <span><b className="verdict">{agent.review!.status}</b><small>{graph.instances[entityKey(agent.producerId, agent.sessionId)]?.displayName} · {agent.review!.rounds} {agent.review!.rounds === 1 ? "round" : "rounds"}</small></span>
        <ArrowUpRight size={15} />
      </button>)}
    </section>}
  </div>;
}
