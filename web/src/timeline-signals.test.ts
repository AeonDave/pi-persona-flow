import { describe, expect, it } from "vitest";
import type { TelemetryEvent } from "../../shared/protocol";
import { CONTEXT_ALERT_PERCENT } from "../../src/reducer";
import { adjacentSignal, timelineSignals } from "./timeline-signals";

let seq = 0;
const event = (type: string, payload: Record<string, unknown>, extra: Record<string, unknown> = {}): TelemetryEvent => {
  seq += 1;
  return {
    version: 2, producerId: "pi-persona", producerVersion: "1.10.5", id: `sig-${seq}`, seq, ts: seq * 1000,
    sessionId: "alpha", workspaceId: "0123456789abcdef01234567", type, payload, ...extra,
  } as unknown as TelemetryEvent;
};
const tool = (status: string, callId = "c1") => event("tool.finished", { callId, agentId: "a1", name: "bash", status });
const added = (status: string, id = "a1") => event("agent.added", { id, label: "Worker", kind: "subagent", status });
const updated = (patch: Record<string, unknown>, id = "a1") => event("agent.updated", { id, patch });
const removed = (status?: string, id = "a1") => event("agent.removed", { id, ...(status ? { status } : {}) });
const message = (status: string, id = "m1", type = "message.sent") => event(type, {
  id, channel: "exocom", from: "alpha", to: "beta", kind: "send", status, expectsReply: false, size: 1,
});
const context = (contextPercent: number, sessionId = "alpha", type = "instance.heartbeat") => event(type, {
  ...(type === "instance.started" ? { displayName: "Pi", status: "active" } : {}), contextPercent,
}, { sessionId });
const seen = (events: readonly TelemetryEvent[]) => timelineSignals(events).map(({ index, reason }) => [index, reason]);

describe("recorded timeline signals", () => {
  it("marks each explicit frame at its own position with its reason", () => {
    expect(timelineSignals([
      added("running"), tool("failed"), updated({ status: "waiting" }), message("failed"), message("rejected", "m2", "message.received"),
      context(CONTEXT_ALERT_PERCENT), removed("failed"),
    ])).toEqual([
      { index: 1, kind: "tool", reason: "Tool failed" },
      { index: 2, kind: "waiting", reason: "Agent waiting" },
      { index: 3, kind: "message", reason: "Message failed" },
      { index: 4, kind: "message", reason: "Message rejected" },
      { index: 5, kind: "context", reason: "Context 90%" },
      { index: 6, kind: "agent", reason: "Agent failed" },
    ]);
  });

  it("never infers a problem from a stop, a missing outcome or words in labels", () => {
    expect(seen([
      added("running"), event("tool.started", { callId: "c1", agentId: "a1", name: "failed", status: "running" }),
      tool("done", "c2"), updated({ label: "failed" }), updated({ status: "stopped" }), removed(), message("queued"), message("delivered"),
      context(CONTEXT_ALERT_PERCENT - 0.1), event("agent.cleared", {}), event("instance.stopped", { reason: "error failed" }),
      event("vendor.failed", { status: "failed" }),
      event("flow.job", { piSessionId: "alpha", tool: "script", id: "script-0123abcd-1", outcome: "error" }, { producerId: "pi-persona-flow" }),
      event("peers.snapshot", { peers: [{ sessionId: "beta", displayName: "B", persona: "", model: "", contextPercent: 99, status: "online", sent: 0, received: 0 }] }),
    ])).toEqual([]);
  });

  it("rejects frames the shared contract would not accept", () => {
    // Snapshot rows are not re-parsed by the page, so an older service can hand over bare envelopes.
    expect(seen([
      event("tool.finished", {}), event("tool.finished", { status: "failed" }), event("agent.updated", { id: "a1" }),
      context(150), event("instance.heartbeat", { contextPercent: "95" }), { ...tool("failed"), workspaceId: "bad" } as TelemetryEvent,
    ])).toEqual([]);
  });

  it("marks sustained context pressure once per stream and episode", () => {
    expect(seen([
      context(92), context(93), context(95, "beta"), event("instance.heartbeat", { status: "active" }), context(94), context(96, "beta"),
      context(40), context(91), context(91),
      context(97, "alpha", "instance.started"), context(97),
    ])).toEqual([[0, "Context 92%"], [2, "Context 95%"], [7, "Context 91%"], [9, "Context 97%"]]);
  });

  it("marks a repeated state once, and a new run or a new occurrence again", () => {
    expect(seen([updated({ status: "failed" }), updated({ status: "failed" }), removed("failed"), added("failed")]))
      .toEqual([[0, "Agent failed"], [3, "Agent failed"]]);
    expect(seen([updated({ status: "waiting" }), updated({ label: "Same" }), updated({ status: "waiting" }), updated({ status: "running" }), updated({ status: "waiting" })]))
      .toEqual([[0, "Agent waiting"], [4, "Agent waiting"]]);
    expect(seen([message("queued"), message("failed"), message("failed", "m1", "message.received"), message("failed", "m2")]))
      .toEqual([[1, "Message failed"], [3, "Message failed"]]);
    expect(seen([tool("failed"), tool("failed"), tool("failed", "c2")])).toEqual([[0, "Tool failed"], [2, "Tool failed"]]);
  });

  it("keeps equal ids from different streams and entity kinds apart", () => {
    expect(seen([
      tool("failed", "same"), { ...tool("failed", "same"), sessionId: "beta" } as TelemetryEvent,
      { ...tool("failed", "same"), producerId: "other" } as TelemetryEvent, message("failed", "same"), updated({ status: "failed" }, "same"),
    ]).map(([index]) => index)).toEqual([0, 1, 2, 3, 4]);
  });

  it("addresses recorded positions, never source clocks or sequence numbers", () => {
    const late = { ...tool("failed", "c1"), ts: 9_000_000, seq: 900 } as TelemetryEvent;
    const early = { ...tool("failed", "c2"), ts: 1, seq: 1, sessionId: "beta" } as TelemetryEvent;
    expect(seen([context(1), late, context(2), early]).map(([index]) => index)).toEqual([1, 3]);
  });
});

describe("adjacent signal", () => {
  const signals = timelineSignals([tool("failed", "c1"), context(1), tool("failed", "c2"), context(2), tool("failed", "c3")]);

  it("skips the current position in both directions", () => {
    expect(adjacentSignal(signals, 2, -1)?.index).toBe(0);
    expect(adjacentSignal(signals, 2, 1)?.index).toBe(4);
    expect(adjacentSignal(signals, 3, -1)?.index).toBe(2);
    expect(adjacentSignal(signals, 1, 1)?.index).toBe(2);
  });

  it("stops at the extremes without wrapping", () => {
    expect(adjacentSignal(signals, 0, -1)).toBeUndefined();
    expect(adjacentSignal(signals, 4, 1)).toBeUndefined();
    expect(adjacentSignal([], 0, -1)).toBeUndefined();
    expect(adjacentSignal([], 0, 1)).toBeUndefined();
  });
});
