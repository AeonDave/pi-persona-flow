import assert from "node:assert/strict";
import { test } from "node:test";
import { attentionItems, activeAttentionCount } from "../src/attention.ts";
import { createGraphState, reduceTelemetry, markStale } from "../src/reducer.ts";
import type { TelemetryEvent } from "../shared/protocol.ts";

function fixture() {
  let graph = createGraphState(), n = 0;
  const put = (type: string, payload: object, producerId = "pi-persona") => {
    n++;
    graph = reduceTelemetry(graph, { type, payload, version: 2, producerId, producerVersion: "2", seq: n, id: `e-${n}`,
      sessionId: "same", workspaceId: "1234567890abcdef01234567", ts: 100 } as TelemetryEvent);
    return graph;
  };
  put("instance.started", { displayName: "Pilot", status: "active" });
  return { put, items: () => attentionItems(graph), active: () => attentionItems(graph).filter(i => i.active) };
}

const worker = { id: "h1", label: "Wren", kind: "subagent", status: "waiting" };

test("episodes stay stable on heartbeat and metadata changes, but a second ask at the same timestamp has its own identity", () => {
  const f = fixture();
  f.put("agent.added", worker);
  const first = f.active()[0]!;
  f.put("agent.updated", { id: "h1", patch: { label: "Owl", status: "waiting" } });
  assert.equal(f.active()[0]?.id, first.id);
  f.put("agent.updated", { id: "h1", patch: { status: "running" } });
  assert.deepEqual(f.active(), []);
  assert.equal(f.items()[0]?.kind, "waiting");
  f.put("agent.updated", { id: "h1", patch: { status: "waiting" } });
  assert.notEqual(f.active()[0]?.id, first.id);
  f.put("instance.updated", { contextPercent: 89 });
  assert.equal(f.active().length, 1);
  f.put("instance.updated", { contextPercent: 91 });
  const context = f.active().find(i => i.kind === "context")!;
  f.put("instance.heartbeat", { contextPercent: 94 });
  assert.equal(f.active().find(i => i.kind === "context")?.id, context.id);
  f.put("instance.updated", { contextPercent: 12 });
  assert.equal(f.active().length, 1);
  assert.ok(f.items().some(i => i.kind === "context" && !i.active));
});

test("live waiting and pressure survive eviction of their source frames; clear and resume do not revive them", () => {
  const f = fixture();
  f.put("instance.updated", { contextPercent: 95 });
  const graph = f.put("agent.added", worker);
  const clipped = { ...graph, events: [] };
  assert.deepEqual(attentionItems(clipped).map(row => row.id), f.active().map(row => row.id));
  f.put("agent.cleared", {});
  f.put("instance.started", { displayName: "Pilot", status: "active" });
  assert.equal(f.active().length, 0);
});

test("isolated failures are history; repeated failures are grouped by stream, owner and name and reset on success", () => {
  const f = fixture();
  const call = (callId: string, status = "failed", agentId = "a", producer?: string) => f.put("tool.finished", { callId, agentId, name: "read", status }, producer);
  call("x"); call("z", "failed", "b"); call("x", "failed", "a", "third");
  assert.equal(f.active().length, 0);
  call("y");
  assert.deepEqual(f.active()[0]?.toolKeys, ["pi-persona::same::x", "pi-persona::same::y"]);
  const first = f.active()[0]?.id;
  call("w");
  assert.notEqual(f.active()[0]?.id, first);
  assert.equal(f.active().length, 1);
  call("done", "done");
  assert.equal(f.active().length, 0);
  assert.ok(f.items().some(i => i.toolKeys?.length === 3));
});

test("closing a stream with one error and an unfinished call does not invent a repeated failure", () => {
  const f = fixture();
  const tool = { name: "read", agentId: worker.id };
  f.put("agent.added", { ...worker, status: "running" });
  f.put("tool.finished", { ...tool, callId: "first", status: "failed" });
  f.put("tool.started", { ...tool, callId: "second", status: "running" });
  const closed = f.put("instance.stopped", { reason: "closed" });
  assert.equal(closed.tools["pi-persona::same::second"]?.status, "no outcome");
  assert.deepEqual(f.items().filter(item => item.kind === "tools").map(item => item.toolKeys),
    [["pi-persona::same::first"]]);
  assert.equal(f.active().length, 0);
});

test("reusing a worker key never joins two runs into a single active alert", () => {
  const f = fixture();
  for (const id of ["one", "two"]) {
    f.put("agent.added", { ...worker, status: "running" });
    for (const suffix of ["a", "b"]) f.put("tool.finished", { callId: id + suffix, agentId: worker.id, name: "test", status: "failed" });
    if (id === "one") f.put("agent.removed", { id: worker.id, status: "done" });
  }
  assert.equal(f.active().length, 1);
  assert.equal(f.active()[0]?.toolKeys?.length, 2);
});

test("a completed worker retires repeated errors without losing the underlying calls", () => {
  const f = fixture();
  f.put("agent.added", { ...worker, status: "running" });
  for (const callId of ["a", "b"]) f.put("tool.finished", { callId, agentId: worker.id, name: "test", status: "failed" });
  assert.equal(f.active().length, 1);
  f.put("agent.removed", { id: worker.id, status: "done" });
  assert.equal(f.active().length, 0);
  assert.equal(f.items()[0]?.toolKeys?.length, 2);
});

test("failed messages and workers are visible but stale and stopped sessions do not demand live action", () => {
  const f = fixture();
  f.put("agent.added", worker);
  const message = { id: "row", channel: "exocom", from: "same", to: "p", status: "rejected", size: 2, expectsReply: false, kind: "ask" };
  f.put("message.sent", message);
  const graph = f.put("agent.removed", { id: "h1", status: "failed" });
  assert.equal(activeAttentionCount(graph), 2);
  assert.equal(f.active()[0]?.kind, "agent");
  assert.equal(f.active()[1]?.messageKey, "pi-persona::same::row");
  const stale = markStale(graph, 100000, 500);
  assert.equal(activeAttentionCount(stale), 0);
  assert.ok(attentionItems(stale).some(i => i.kind === "offline"));
  f.put("message.sent", { ...message, status: "delivered" });
  assert.equal(f.active().length, 1);
  f.put("instance.stopped", { reason: "closed" });
  assert.equal(f.active().length, 0);
  f.put("instance.started", { displayName: "Pilot", status: "active" });
  assert.equal(f.active().length, 0, "a resumed session does not revive prior failures");
});
