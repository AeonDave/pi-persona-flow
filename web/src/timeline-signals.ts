import { isKnownTelemetryEvent, parseTelemetryEvent, type KnownTelemetryEvent, type TelemetryEvent } from "../../shared/protocol";
import { CONTEXT_ALERT_PERCENT, entityKey } from "../../src/reducer";

type SignalKind = "tool" | "agent" | "waiting" | "message" | "context";
export interface TimelineSignal {
  /** Position in the supplied window. Source clocks and sequence numbers never order signals. */
  index: number;
  kind: SignalKind;
  reason: string;
}
interface Observation { entity: string; state: string; fresh?: boolean; kind?: SignalKind; reason?: string }

/** What one frame states outright. A stop, a missing outcome or silence reports no problem. */
function observe(event: KnownTelemetryEvent): Observation | undefined {
  switch (event.type) {
    case "instance.started":
    case "instance.updated":
    case "instance.heartbeat": {
      const percent = event.payload.contextPercent;
      const fresh = event.type === "instance.started";
      if (percent === undefined) return fresh ? { entity: "context", state: "unreported" } : undefined;
      return percent >= CONTEXT_ALERT_PERCENT
        ? { entity: "context", state: "high", fresh, kind: "context", reason: `Context ${Math.round(percent * 10) / 10}%` }
        : { entity: "context", state: "normal" };
    }
    case "agent.added":
    case "agent.updated":
    case "agent.removed": {
      const status = event.type === "agent.updated" ? event.payload.patch.status : event.payload.status;
      if (status === undefined && event.type === "agent.updated") return undefined;
      const seen = { entity: `agent:${event.payload.id}`, state: status ?? "removed", fresh: event.type === "agent.added" };
      if (status === "failed") return { ...seen, kind: "agent", reason: "Agent failed" };
      return status === "waiting" ? { ...seen, kind: "waiting", reason: "Agent waiting" } : seen;
    }
    case "tool.started":
    case "tool.finished": {
      const { callId, status } = event.payload;
      const seen = { entity: `tool:${callId}`, state: status };
      return event.type === "tool.finished" && status === "failed" ? { ...seen, kind: "tool", reason: "Tool failed" } : seen;
    }
    case "message.sent":
    case "message.received":
    case "message.replied": {
      const { id, status } = event.payload;
      const seen = { entity: `message:${id}`, state: status };
      return status === "failed" || status === "rejected" ? { ...seen, kind: "message", reason: `Message ${status}` } : seen;
    }
    default: return undefined;
  }
}

/**
 * Recorded points worth visiting in the window the slider addresses; not alerts, so nothing here is
 * active, acknowledged or grouped. A state repeated by later frames (heartbeats, a failed update then
 * its removal) is marked once, at its first frame in this window. That frame need not be the original
 * onset: an earlier one may have left the window, and the reason therefore claims only what it reports.
 */
export function timelineSignals(events: readonly TelemetryEvent[]): TimelineSignal[] {
  const signals: TimelineSignal[] = [];
  const states = new Map<string, string>();
  for (const [index, row] of events.entries()) {
    if (!/^(?:instance|agent|tool|message)\./.test(row.type)) continue;
    // Snapshot rows reach the page unparsed; the shared contract decides what counts as explicit.
    const event = parseTelemetryEvent(row);
    const seen = event && isKnownTelemetryEvent(event) ? observe(event) : undefined;
    if (!event || !seen) continue;
    const key = entityKey(event.producerId, event.sessionId, seen.entity);
    const repeated = !seen.fresh && states.get(key) === seen.state;
    states.set(key, seen.state);
    if (seen.kind && seen.reason && !repeated) signals.push({ index, kind: seen.kind, reason: seen.reason });
  }
  return signals;
}

/** Strictly before or after `position`, so the selected signal is skipped and the ends never wrap. */
export function adjacentSignal(signals: readonly TimelineSignal[], position: number, step: -1 | 1): TimelineSignal | undefined {
  return step < 0 ? signals.filter(signal => signal.index < position).at(-1) : signals.find(signal => signal.index > position);
}
