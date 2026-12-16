import { isKnownTelemetryEvent, type UsageObservation } from "../../shared/protocol";
import { entityKey, type GraphState } from "../../src/reducer";
import type { EntityId } from "./presentation";

// A Flow attachment is an observer, NOT another Pi instance. Unscoped usage includes
// standalone Pi. Only Persona explicitly uses the host session id as its stream id.
export function usageSamples(graph: GraphState, scope?: GraphState["instances"]): UsageObservation[] {
  const samples: UsageObservation[] = [];
  for (const event of graph.events) {
    if (!isKnownTelemetryEvent(event) || event.type !== "flow.usage") continue;
    if (!scope || scope[entityKey("pi-persona", event.payload.piSessionId)]) samples.push(event.payload);
  }
  return samples;
}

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
export function aggregateUsage(samples: readonly UsageObservation[]) {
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

type Span = { start?: number; last: number; entity: EntityId; label: string; status: string; owner: string; duration?: number };

/** The ruler is ingestion order. A bar joins observations, never a guess at wall time
 * or an extension to NOW. A terminal-only event gets a single mark. */
export function traceRows(graph: GraphState): Span[] {
  const spans = new Map<string, Span>();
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
      const owner = graph.agents[tool.agentKey]?.label ?? tool.agentId;
      row = { last, entity: { type: "tool", key: tool.key }, label: tool.name, status: tool.status,
        owner: `${session} / ${owner}`, duration: tool.durationMs };
    } else if (type === "agent.added" || type === "agent.updated" || type === "agent.removed") {
      const agent = graph.agents[entityKey(producerId, sessionId, event.payload.id)];
      if (!agent) return;
      row = { last, entity: { type: "agent", key: agent.key }, label: agent.label, status: agent.status,
        owner: `${session} / ${agent.kind}`, duration: agent.endedAt !== undefined && agent.endedAt >= agent.startedAt ? agent.endedAt - agent.startedAt : undefined };
    } else return;
    const key = `${row.entity.type}:${row.entity.key}`;
    row.start = type === "agent.added" || type === "tool.started" ? last : spans.get(key)?.start;
    spans.set(key, row);
  });
  return [...spans.values()].sort((a, b) => b.last - a.last);
}
