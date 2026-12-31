import { expect, it } from "vitest";
import { createGraphState, entityKey, fallbackInstance } from "../../../src/reducer";
import type { TelemetryEvent } from "../../../shared/protocol";
import { selectUsage, usagePosition, usageSamples } from "./select";

function observed(sessionId: string, seq: number, piSessionId = "a"): TelemetryEvent<"flow.usage"> {
  return { version: 2, workspaceId: "0123456789abcdef01234567", producerId: "pi-persona-flow", producerVersion: "1",
    type: "flow.usage", sessionId, seq, ts: 1000 - seq, id: "repeat",
    payload: { piSessionId, source: "assistant", input: seq, output: 1, cacheRead: 2, cacheWrite: 3 } };
}

it("selects points in ingestion order and uses the exact observer and sequence in the frozen slider, not timestamps or sample offsets", () => {
  const graph = createGraphState();
  const older = observed("first", 1), a = observed("second", 1), b = observed("second", 2);
  const unrelated = { ...a, type: "third.event", producerId: "other", payload: {} };
  graph.events = [older, a, unrelated, b];
  const slider = [a, unrelated, b, observed("second", 3)];
  const points = selectUsage(graph, undefined, slider);
  expect(points.map(point => point.sample)).toEqual(usageSamples(graph));
  expect(points.map(point => point.ts)).toEqual([999, 999, 998]);
  expect(points.map(point => point.replayable)).toEqual([false, true, true]);
  expect(new Set(points.map(point => point.key)).size).toBe(3);
  expect(usagePosition(slider, points[0].key)).toBeUndefined();
  expect(usagePosition(slider, points[1].key)).toBe(0);
  expect(usagePosition(slider, points[2].key)).toBe(2);
  expect(usagePosition(slider.slice(1), points[2].key)).toBe(1);
  expect(usagePosition(slider.slice(1), points[1].key)).toBeUndefined();
  expect(usagePosition([{ ...a, workspaceId: "different" }], points[1].key)).toBeUndefined();
});

it("shares the ledger's producer-aware rules, including standalone usage and older projected envelopes", () => {
  const graph = createGraphState();
  const a = observed("a", 1), b = observed("b", 1, "standalone");
  graph.events = [a, b, { ...a, seq: 2, payload: {} }, { ...a, seq: 3, producerId: "other" }];
  const scoped = { [entityKey("pi-persona", "a")]: fallbackInstance("pi-persona", "a", 1),
    [entityKey("other", "standalone")]: fallbackInstance("other", "standalone", 1) };
  expect(selectUsage(graph, undefined, graph.events).map(p => p.sample)).toEqual([a.payload, b.payload]);
  expect(selectUsage(graph, scoped, graph.events).map(p => p.sample)).toEqual([a.payload]);
  expect(selectUsage(graph, {}, graph.events)).toHaveLength(0);
});
