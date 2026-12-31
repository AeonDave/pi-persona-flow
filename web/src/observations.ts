import { isKnownTelemetryEvent, type UsageObservation } from "../../shared/protocol";
import { entityKey, type GraphState } from "../../src/reducer";
import type { EntityId } from "./presentation";

export function usageBySession(samples: readonly UsageObservation[]) {
  const sessions = new Map<string, UsageObservation[]>();
  for (const sample of samples) {
    const group = sessions.get(sample.piSessionId);
    if (group) group.push(sample);
    else sessions.set(sample.piSessionId, [sample]);
  }
  return sessions;
}

export const counters = ["input", "output", "cacheRead", "cacheWrite"] as const;
type Counted = Pick<UsageObservation, typeof counters[number] | "costUsd">;
export function aggregateUsage(samples: readonly Counted[]) {
  const totals = { tokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, priced: 0, samples: samples.length };
  for (const sample of samples) {
    for (const counter of counters) {
      totals[counter] += sample[counter];
      totals.tokens += sample[counter];
    }
    if (sample.costUsd !== undefined) {
      totals.cost += sample.costUsd;
      totals.priced++;
    }
  }
  return totals;
}

type Span = {
  start?: number; last: number; entity: EntityId; label: string; status: string; owner: string; duration?: number;
  ownerKey?: string;
  /** A later invocation owns the live inspector key; this row is evidence only. */
  prior?: boolean;
};

/** The ruler is ingestion order. A bar joins observations, never a guess at wall time
 * or an extension to NOW. A terminal-only event gets a single mark. */
export function traceRows(graph: GraphState): Span[] {
  const spans = new Map<string, Span>();
  const earlier: Span[] = [];
  graph.events.forEach((event, last) => {
    if (!isKnownTelemetryEvent(event)) return;
    const { producerId, sessionId, type } = event;
    const stream = graph.instances[entityKey(producerId, sessionId)];
    if (!stream) return;
    const session = stream.displayName;
    let row: Span;
    if (type === "tool.started" || type === "tool.finished") {
      const tool = graph.tools[entityKey(producerId, sessionId, event.payload.callId)];
      if (!tool) return;
      const key = `tool:${tool.key}`;
      const previous = spans.get(key);
      if (type === "tool.started" && previous && graph.events[previous.last]?.type === "tool.finished") {
        // A new start, unlike a duplicate finish, proves another invocation.
        earlier.push({ ...previous, owner: previous.ownerKey!, prior: true });
      }
      const ownerKey = event.payload.agentId === undefined ? tool.agentKey : entityKey(producerId, sessionId, event.payload.agentId);
      const owner = graph.agents[ownerKey]?.label ?? event.payload.agentId ?? tool.agentId;
      const label = event.payload.name ?? tool.name;
      const finished = type === "tool.finished";
      spans.set(key, {
        last, entity: { type: "tool", key: tool.key }, label, ownerKey, owner: `${session} / ${owner}`,
        status: finished ? event.payload.status : tool.status, duration: finished ? event.payload.durationMs : undefined,
        start: !finished ? last : previous?.ownerKey === ownerKey && previous.label === label ? previous.start : undefined,
      });
      return;
    } else if (type === "agent.added" || type === "agent.updated" || type === "agent.removed") {
      const agent = graph.agents[entityKey(producerId, sessionId, event.payload.id)];
      if (!agent) return;
      row = { last, entity: { type: "agent", key: agent.key }, label: agent.label, status: agent.status,
        owner: `${session} / ${agent.kind}`, duration: agent.endedAt !== undefined && agent.endedAt >= agent.startedAt ? agent.endedAt - agent.startedAt : undefined };
    } else return;
    const key = `${row.entity.type}:${row.entity.key}`;
    row.start = type === "agent.added" ? last : spans.get(key)?.start;
    spans.set(key, row);
  });
  return [...earlier, ...spans.values()].sort((a, b) => b.last - a.last);
}
