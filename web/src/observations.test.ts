import { describe, expect, it } from "vitest";
import { createGraphState, reduceTelemetry, type GraphState } from "../../src/reducer";
import type { TelemetryEvent } from "../../shared/protocol";
import { endpoint } from "./presentation";
import { livePresence } from "./state";
import { aggregateUsage, traceRows } from "./observations";
import { usageSamples } from "./usage/select";

function push(graph: GraphState, seq: number, type: string, payload: object, producerId = "pi-persona", sessionId = "a") {
  return reduceTelemetry(graph, { version: 2, id: `${producerId}-${sessionId}-${seq}`, producerId, producerVersion: "2", sessionId,
    workspaceId: "0123456789abcdef01234567", ts: 10000 - seq, seq, type, payload } as TelemetryEvent);
}
const start = { displayName: "North", status: "active" };
const call = { callId: "1", name: "timer", agentId: "supervisor" };

describe("recorded observations", () => {
  it("keeps independent usage samples, free and missing prices distinct without attaching to an unrelated producer", () => {
    const sample = { piSessionId: "a", source: "assistant", input: 10, output: 3, cacheRead: 90, cacheWrite: 2, costUsd: 0 };
    let graph = push(createGraphState(), 1, "instance.started", start);
    graph = push(graph, 1, "flow.usage", sample, "pi-persona-flow", "x");
    const frozen = graph;
    graph = push(graph, 2, "flow.usage", { ...sample, source: "toolResult", costUsd: undefined }, "pi-persona-flow", "x");
    graph = push(graph, 1, "flow.usage", { ...sample, piSessionId: "b", costUsd: 1.25 }, "pi-persona-flow", "y");
    expect(aggregateUsage(usageSamples(frozen))).toMatchObject({ tokens: 105, priced: 1, cost: 0 });
    expect(aggregateUsage(usageSamples(graph))).toMatchObject({ tokens: 315, cost: 1.25, priced: 2 });
    expect(aggregateUsage(usageSamples(graph, graph.instances))).toMatchObject({ tokens: 210, cost: 0, priced: 1 });
    expect(usageSamples(graph, { "other::a": { ...graph.instances["pi-persona::a"]!, producerId: "other" } })).toHaveLength(0);
    expect(usageSamples(graph, {})).toHaveLength(0);
    // Older services keep an unknown envelope but project the payload to {}.
    const old = push(createGraphState(), 1, "flow.usage", {}, "pi-persona-flow", "x");
    expect(usageSamples(old)).toHaveLength(0);
  });
  it("does not claim success for an unqualified removal or overwrite a known terminal status", () => {
    for (const [status, expected] of [["running", "removed"], ["stopped", "stopped"], ["failed", "failed"], ["done", "done"]]) {
      let graph = push(createGraphState(), 1, "agent.added", { id: "owl", kind: "subagent", label: "Owl", status });
      graph = push(graph, 2, "agent.removed", { id: "owl" });
      expect(traceRows(graph)[0]?.status).toBe(expected);
      expect(livePresence(graph).agents).toEqual({});
    }
  });
  it("can keep concluded branches and their calls on the live map without resurrecting closed sessions", () => {
    let graph = push(createGraphState(), 1, "agent.added", { id: "owl", kind: "subagent", label: "Owl", status: "running" });
    graph = push(graph, 2, "tool.finished", { ...call, agentId: "owl", status: "done" });
    graph = push(graph, 3, "agent.removed", { id: "owl", status: "done" });
    graph = push(graph, 1, "instance.stopped", { reason: "exit" }, "other");
    expect(livePresence(graph).agents).toEqual({});
    const retained = livePresence(graph, true);
    expect(Object.keys(retained.instances)).toEqual(["pi-persona::a"]);
    expect(retained.agents["pi-persona::a::owl"]?.status).toBe("done");
    expect(retained.tools["pi-persona::a::1"]?.agentId).toBe("owl");
  });
  it("orders spans by retained observations, not wall clocks, and marks missing starts", () => {
    let graph = push(createGraphState(), 1, "tool.started", { ...call, status: "running" });
    graph = push(graph, 2, "agent.added", { id: "1", label: "Owl", kind: "subagent", status: "running" });
    graph = push(graph, 3, "tool.finished", { ...call, status: "done" });
    graph = push(graph, 1, "tool.finished", { ...call, name: "script", status: "failed" }, "other");
    expect(traceRows(graph).map(row => [row.label, row.start, row.last])).toEqual([["script", undefined, 3], ["timer", 0, 2], ["Owl", 1, 1]]);
    expect(traceRows({ ...graph, tools: {} }).map(row => row.label)).toEqual(["Owl"]);
  });
  it("makes only exact endpoints navigable and keeps the observer's peer separate", () => {
    let graph = push(createGraphState(), 1, "instance.started", start);
    graph = push(graph, 2, "agent.added", { id: "r1", agent: "scout", label: "Owl", status: "running", kind: "subagent" });
    const msg = { id: "1", channel: "intercom", from: "scout", to: "supervisor", kind: "ask", expectsReply: true, size: 12, status: "delivered" };
    graph = push(graph, 3, "message.sent", msg);
    expect(endpoint(graph, graph.messages[0]!, "from")).toEqual({ label: "scout" });
    expect(endpoint(graph, graph.messages[0]!, "to").entity?.key).toBe("pi-persona::a");
    graph = push(graph, 4, "message.sent", { ...msg, from: "r1" });
    expect(endpoint(graph, graph.messages[0]!, "from").label).toBe("Owl");
    graph = push(graph, 5, "message.sent", { ...msg, from: "a", to: "supervisor", channel: "exocom" });
    expect(endpoint(graph, graph.messages[0]!, "to")).toEqual({ label: "supervisor" });
  });
});
