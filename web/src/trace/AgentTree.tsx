import { useState, type CSSProperties, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { GraphState } from "../../../src/reducer";
import { StatusDot } from "../Inspector";
import { formatDuration, type EntityId } from "../presentation";
import { flattenAgentTree, TREE_PAGE, type AgentNode } from "./agent-tree";
import type { TraceRow } from "./tool-report";
import "./agent-tree.css";

/** Indentation stops here so a deep chain still fits a narrow screen; the level stays readable as text. */
const MAX_INDENT = 5;

export function AgentTree({ tree, graph, selected, onSelect, renderRow, openByDefault }: {
  tree: { roots: AgentNode[] }; graph: GraphState; selected?: EntityId; onSelect: (entity: EntityId) => void;
  renderRow: (row: TraceRow) => ReactNode; openByDefault: boolean;
}) {
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const [limits, setLimits] = useState<Record<string, number>>({});
  const toggle = (key: string) => setToggled(previous => {
    const next = new Set(previous);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const lines = flattenAgentTree(tree.roots, key => toggled.has(key) !== openByDefault, limits);
  if (!lines.length) return <p className="empty-small">No agents in this view. Calls without a known agent stay in All and Tools.</p>;
  return <div className="agent-tree" role="list" aria-label="Agent tree">
    {lines.map(line => {
      const key = line.type === "agent" ? line.node.key
        : line.type === "call" ? JSON.stringify([line.row.entity.key, graph.events[line.row.last]!.seq]) : line.id;
      const level = { "--level": Math.min(line.depth, MAX_INDENT) } as CSSProperties;
      return <div role="listitem" aria-level={line.depth + 1} className="agent-line" data-type={line.type} style={level} key={`${line.type}:${key}`}>
        {line.type === "call" ? renderRow(line.row)
          : line.type === "more" ? <button className="history-more" onClick={() => setLimits({ ...limits, [line.id]: line.shown + TREE_PAGE })}>
            Show more {line.of} · {line.shown} of {line.total}
          </button>
          : <AgentLine node={line.node} depth={line.depth} open={line.open} toggle={() => toggle(line.node.key)}
            active={selected?.type === "agent" && selected.key === line.node.key}
            select={() => onSelect({ type: "agent", key: line.node.key })} />}
      </div>;
    })}
  </div>;
}

const counted = (count: number, noun: string) => `${count} ${count === 1 ? noun : `${noun}s`}`;

function AgentLine({ node, depth, open, active, toggle, select }: {
  node: AgentNode; depth: number; open: boolean; active: boolean; toggle: () => void; select: () => void;
}) {
  const { label, name, session, kind, status, calls, failed, children, duration, key } = node;
  return <>
    {calls.length || children.length
      ? <button className="agent-toggle" aria-expanded={open} aria-label={`Show subagents and calls of ${name}`} onClick={toggle}>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      : <span className="agent-toggle" />}
    <button className="agent-row" aria-pressed={active} title={`${session} · ${key}`} onClick={select}>
      <b>{label}</b>
      <span className="agent-status"><StatusDot status={status} /> {status}</span>
      <small>
        {session} · {kind} · {counted(calls.length, "call")}
        {failed > 0 && <> · <span data-failed>{failed} failed</span></>}
        {" "}· {counted(children.length, "subagent")} · {duration === undefined ? "—" : formatDuration(duration)}
        {depth > MAX_INDENT && ` · level ${depth + 1}`}
      </small>
    </button>
  </>;
}
