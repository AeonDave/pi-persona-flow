import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Users } from "lucide-react";
import type { GraphState } from "../../../src/reducer";
import { formatDuration } from "../presentation";
import { ToolComparison } from "./ToolComparison";
import { buildToolReport, knownOutcomes, type TraceRow as Row } from "./tool-report";
import "./tools.css";

type RenderRow = (row: Row) => ReactNode;
const pageSize = 30;

function ToolGroup({ rows, renderRow }: { rows: Row[]; renderRow: RenderRow }) {
  const [limit, setLimit] = useState(0);
  const first = rows[0]!;
  const failed = rows.filter(row => row.status === "failed").length;
  return <div className="tool-group">
    <button className="tool-group-toggle" aria-expanded={limit > 0} onClick={() => setLimit(limit ? 0 : pageSize)}>
      <ChevronRight size={16} aria-hidden="true" />
      <span><b>{first.label}</b><small>{first.owner}</small></span>
      <span>{rows.length} calls{failed > 0 && <small>{failed} failed</small>}</span>
    </button>
    {limit > 0 && <>
      {rows.slice(0, limit).map(renderRow)}
      {rows.length > limit && <button className="history-more" onClick={() => setLimit(limit + pageSize)}>Show more calls · {limit} of {rows.length}</button>}
    </>}
  </div>;
}

export function ToolDiagnostics({ graph, rows, renderRow, initialTool = "" }: { graph: GraphState; rows: Row[]; renderRow: RenderRow; initialTool?: string }) {
  const [owner, setOwner] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [tool, setTool] = useState(initialTool);
  const owners = new Map<string, string>();
  for (const row of rows) {
    if (row.ownerKey && !owners.has(row.ownerKey)) owners.set(row.ownerKey, row.owner);
  }
  const owned = owner ? rows.filter(row => row.ownerKey === owner) : rows;
  const scope = buildToolReport(graph, owned);
  // Only a row that is on screen may filter: the comparison needs two tools and must list the pressed one.
  const selected = scope.tools.length > 1 && scope.tools.some(entry => entry.name === tool) ? tool : "";
  const { groups, stats } = selected ? buildToolReport(graph, owned.filter(row => row.label === selected)) : scope;
  const outcomes = knownOutcomes(stats);
  return <section className="tool-diagnostics" aria-label="Tool diagnostics">
    <label className="select-wrap"><Users size={15} />
      <select aria-label="Tool owner" value={owner} onChange={event => { setOwner(event.target.value); setLimit(pageSize); }}>
        <option value="">All owners</option>
        {owner && !owners.has(owner) && <option value={owner}>Not in scope · {owner}</option>}
        {[...owners].map(([key, name]) => <option value={key} key={key}>{name === key ? key : `${name} · ${key}`}</option>)}
      </select>
      <ChevronDown size={14} />
    </label>
    {!stats.total ? <p className="empty-small">No calls for this selection. Check the owner and session filters.</p> : <>
      <dl className="tool-statistics" aria-label="Tool statistics">
        <div><dt>Calls</dt><dd>{stats.total}</dd><small>{stats.running} running · {stats.unknown} no outcome</small></div>
        <div><dt>Failures / known outcomes</dt><dd data-failed={stats.failed > 0}>{outcomes ? `${stats.failed} / ${outcomes}` : "No known outcomes"}</dd>
          <small>{stats.done} succeeded</small></div>
        <div><dt>Mean duration</dt><dd>{stats.averageMs === undefined ? "—" : formatDuration(stats.averageMs)}</dd>
          <small>{stats.measured ? `${stats.measured} measured` : "No measurements"}</small></div>
      </dl>
      {scope.tools.length > 1 && <ToolComparison tools={scope.tools} selected={selected}
        onSelect={name => { setTool(name); setLimit(pageSize); }} />}
      <details className="trace-guide">
        <summary>How to read these results</summary>
        <p>Latest observations first. Bars join recorded events, not elapsed time.</p>
        <p>Only reported results and durations count. Expand repeated calls from the same run to inspect them.</p>
      </details>
      <div className="trace-row eyebrow"><span>Activity</span><span>First → latest</span><span>Status</span></div>
      {groups.slice(0, limit).map(group => group.rows.length === 1 ? renderRow(group.rows[0]!)
        : <ToolGroup key={group.key} rows={group.rows} renderRow={renderRow} />)}
      {groups.length > limit && <button className="history-more" onClick={() => setLimit(limit + pageSize)}>Show more · {limit} of {groups.length} entries</button>}
    </>}
  </section>;
}
