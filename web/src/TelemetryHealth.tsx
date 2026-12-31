import { useId, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import type { WorkspaceSummary } from "../../shared/workspaces";
import { MAX_EVENTS, type GraphState } from "../../src/reducer";
import { connectionPresentation } from "./presentation";
import { type ConnectionState, type TimelineView } from "./state";
import "./telemetry-health.css";

interface Props {
  connection: ConnectionState;
  workspace?: WorkspaceSummary;
  activeSessions?: number;
  timeline: TimelineView;
  review: boolean;
  onSelect?: (stream: string) => void;
}

const named = 6;

/** Which streams a count is about. A gap can belong to a stream that never described itself. */
function Streams({ label, keys, graph, panel, onSelect }: {
  label: string; keys: readonly string[]; graph: GraphState; panel: string; onSelect?: (stream: string) => void;
}) {
  const [all, setAll] = useState(false);
  return <div className="stream-links" role="group" aria-label={label}>
    {(all ? keys : keys.slice(0, named)).map(key => {
      const stream = graph.instances[key];
      return stream && onSelect ? <button key={key} title={key} popoverTarget={panel} popoverTargetAction="hide" onClick={() => onSelect(key)}>{stream.displayName}</button>
        : <code key={key}>{stream?.displayName ?? key}</code>;
    })}
    {!all && keys.length > named && <button onClick={() => setAll(true)}>Show {keys.length - named} more</button>}
  </div>;
}

const connectionText = {
  live: "Browser connected",
  connecting: "Browser connecting",
  offline: "Browser disconnected",
};

// The header always describes the live dashboard connection, never the health
// of a worker. Stream counts below are local to the unfiltered workspace graph.
export function TelemetryHealth({ connection, workspace, activeSessions, timeline, review, onSelect }: Props) {
  const panel = useId();
  const link = connectionPresentation(connection);
  const { graph } = timeline;
  const streams = Object.values(graph.instances);
  const silent = Object.keys(graph.instances).filter(key => graph.instances[key]!.status === "stale");
  const stale = silent.length;
  const closed = streams.filter(stream => stream.status === "stopped").length;
  const reporting = streams.length - stale - closed;
  const label = workspace?.label ?? "this workspace";
  const retained = timeline.graph.events.length;
  return <>
    <span role="status" className="sr-only">{connectionText[connection]}</span>
    <button className={`link-state ${link.className}`} aria-label={`Telemetry health: ${link.label}`}
      popoverTarget={panel} title="Telemetry health">
      <i className={link.dotClassName} /><span className="sr-only">Telemetry health: </span>{link.label}<ChevronDown size={12} />
    </button>
    <section id={panel} popover="auto" className="telemetry-health" aria-label="Telemetry health">
      <div className="health-heading"><h2>Telemetry health</h2>
        <button className="icon-button" aria-label="Close telemetry health" popoverTarget={panel} popoverTargetAction="hide"><X size={16} /></button>
      </div>
      <dl>
        <dt>Live connection</dt>
        <dd>{connectionText[connection]}{connection !== "live" && " · displayed data may be out of date"}</dd>
        <dt>Attached Pi sessions · live catalog</dt>
        <dd>{activeSessions === undefined ? "Session counts unavailable" : <>
          {activeSessions.toLocaleString()} across all workspaces
          {workspace && ` · ${workspace.activeSessions.toLocaleString()} in ${label}`}
        </>}</dd>
        <dt>{review ? "At replay cursor" : "Last observed"} · {label} · all streams</dt>
        <dd>{review ? `${streams.length} recorded` : `${reporting} reporting · ${stale} silent`} · {closed} closed
          {!review && stale > 0 && <Streams label="Silent streams" keys={silent} graph={graph} panel={panel} onSelect={onSelect} />}</dd>
        <dt>Workspace event log</dt>
        <dd>{retained.toLocaleString()} {review ? "through cursor" : "retained"} · {MAX_EVENTS.toLocaleString()} maximum</dd>
      </dl>
      {timeline.atLimit && <p className="health-warning">Window full. Earlier activity may be unavailable.</p>}
      {timeline.hasKnownGaps && <><p className="health-warning">Sequence gaps detected. The missing events are unknown.</p>
        <Streams label="Streams with sequence gaps" keys={timeline.gapStreams} graph={graph} panel={panel} onSelect={onSelect} /></>}
      {!streams.length && <p>{review ? "Step forward to check later observations." : "A Pi session can report usage without a map stream. Check Usage or attach a telemetry producer."}</p>}
      <p>Stream silence is not a worker failure. The browser link does not confirm task progress.</p>
    </section>
  </>;
}
