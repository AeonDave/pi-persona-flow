import { FLOW_PRODUCER_ID, isKnownTelemetryEvent, type TelemetryEvent, type UsageObservation } from "../../../shared/protocol";
import { projectUsageObservation } from "../../../shared/usage";
import { entityKey, type GraphState } from "../../../src/reducer";

export interface UsagePoint {
  key: string;
  sample: UsageObservation;
  ts: number;
  replayable: boolean;
}

// The observer's stream is not the observed Pi session. Only Persona explicitly
// uses Pi's session ID as its stream ID. Unfiltered views include standalone Pi.
// A directly selected Persona stream remains an exact ID even if its first
// instance event comes after a usage sample. A persona filter needs evidence
// from the prefix and may never fall back to a later persona assignment.
type Scope = GraphState["instances"] | string;
function* observations(graph: GraphState, scope?: Scope) {
  for (const event of graph.events) {
    if (event.type !== "flow.usage" || event.producerId !== FLOW_PRODUCER_ID) continue;
    // Snapshots may precede this consumer. Use the actual projection, not
    // the untrusted envelope after a truthiness check on the projection.
    const sample = projectUsageObservation(event.payload);
    if (!sample) continue;
    const key = entityKey("pi-persona", sample.piSessionId);
    if (typeof scope === "string" ? scope === key : !scope || scope[key]) yield { event, sample };
  }
}

export function usageSamples(graph: GraphState, scope?: GraphState["instances"]) {
  return Array.from(observations(graph, scope), point => point.sample);
}

function keyOf(event: TelemetryEvent) {
  return JSON.stringify([event.workspaceId, event.producerId, event.sessionId, event.seq, event.id]);
}

// Positions belong exclusively to the current (possibly frozen) slider, not
// to the retained history or a filtered series. Do not retain a numeric index.
export function usagePosition(window: readonly TelemetryEvent[], key: string) {
  const position = window.findIndex(event => event.type === "flow.usage" && isKnownTelemetryEvent(event) && keyOf(event) === key);
  return position < 0 ? undefined : position;
}

export function selectUsage(graph: GraphState, scope: Scope | undefined, window: readonly TelemetryEvent[]): UsagePoint[] {
  const playable = new Set(window.filter(event => event.type === "flow.usage" && isKnownTelemetryEvent(event)).map(keyOf));
  return Array.from(observations(graph, scope), ({ event, sample }) => {
    const key = keyOf(event);
    return { key, sample, ts: event.ts, replayable: playable.has(key) };
  });
}
