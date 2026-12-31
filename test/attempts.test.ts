import { test } from "node:test";
import assert from "node:assert/strict";

import { parseTelemetryEvent, type TelemetryEvent } from "../shared/protocol.ts";
import { createGraphState, entityKey, markStale, MAX_AGENTS, MAX_ATTEMPTS, reduceTelemetry, type GraphState } from "../src/reducer.ts";

const session = entityKey("pi-persona", "s"), run = entityKey("pi-persona", "s", "async:run-1");
let seq = 0;
function put(graph: GraphState, type: string, payload: object): GraphState {
  const event = parseTelemetryEvent({ version: 2, producerId: "pi-persona", producerVersion: "3.3.0", id: `e-${++seq}`, seq, ts: 1000 * seq,
    sessionId: "s", workspaceId: "0123456789abcdef01234567", type, payload });
  assert.ok(event, `${type} is a valid wire event`);
  return reduceTelemetry(graph, event);
}
const counters = { input: 100, output: 10, cacheRead: 200, cacheWrite: 0 };
const attempt = (graph: GraphState, number: number, extra: object = {}) =>
  put(graph, "agent.attempt", { agentId: "async:run-1", attempt: number, status: "done", ...counters, ...extra });
function started(): GraphState {
  seq = 0;
  const graph = put(createGraphState(), "instance.started", { displayName: "S", status: "active" });
  return put(graph, "agent.added", { id: "async:run-1", label: "Wren", kind: "subagent", status: "running" });
}

test("attempts are kept on their node, in order, without deciding the node's status", () => {
  let graph = attempt(started(), 1, { status: "failed", model: "x/m", failureKind: "provider", costUsd: 0.25 });
  assert.equal(graph.agents[run]?.status, "running", "a rerouted worker is still working");
  assert.equal(graph.agents[run]?.alertSince, undefined);
  graph = attempt(graph, 2, { model: "y/m" });
  assert.deepEqual(graph.agents[run]?.attempts, [
    { attempt: 1, status: "failed", model: "x/m", failureKind: "provider", ...counters, costUsd: 0.25 },
    { attempt: 2, status: "done", model: "y/m", ...counters },
  ]);
});

test("an attempt that arrives after the run ended is recorded without reviving it", () => {
  let graph = put(started(), "agent.removed", { id: "async:run-1", status: "stopped" });
  const ended = graph.agents[run]!;
  graph = attempt(graph, 1, { status: "stopped", failureKind: "abort" });
  assert.deepEqual({ ...graph.agents[run], attempts: undefined }, { ...ended, attempts: undefined });
  assert.equal(graph.agents[run]?.attempts?.length, 1);
  graph = put(graph, "instance.stopped", { reason: "quit" });
  graph = attempt(graph, 2);
  assert.equal(graph.instances[session]?.status, "stopped");
});

test("a worker announced only to report its end keeps the attempts it already made", () => {
  // A forced stop removes the row; the engine then returns, and Persona adds the row back already ended.
  let graph = put(started(), "agent.removed", { id: "async:run-1", status: "stopped" });
  graph = attempt(graph, 1, { status: "stopped", failureKind: "abort" });
  graph = put(graph, "agent.added", { id: "async:run-1", label: "Wren", kind: "subagent", status: "failed" });
  assert.equal(graph.agents[run]?.attempts?.length, 1);
});

test("attempts of a pruned member are counted on the ancestor that survives", () => {
  seq = 0;
  let graph = put(createGraphState(), "instance.started", { displayName: "S", status: "active" });
  graph = put(graph, "agent.added", { id: "async:run-1", label: "Council", kind: "council", status: "running" });
  graph = put(graph, "agent.added", { id: "async:run-1/critic", label: "critic", kind: "subagent", status: "running", parentId: "async:run-1" });
  for (const number of [1, 2]) graph = put(graph, "agent.attempt", { agentId: "async:run-1/critic", attempt: number, status: "done", ...counters });
  graph = put(graph, "agent.removed", { id: "async:run-1/critic", status: "done" });
  for (let index = 0; index <= MAX_AGENTS; index++) graph = put(graph, "agent.added", { id: `x${index}`, label: "x", kind: "subagent", status: "done" });
  assert.equal(graph.agents[entityKey("pi-persona", "s", "async:run-1/critic")], undefined, "pruned");
  assert.equal(graph.agents[run]?.attemptsDropped, 2);
});

test("a node announced again starts its own count, and an unknown node invents nothing", () => {
  let graph = attempt(started(), 1);
  graph = put(graph, "agent.added", { id: "async:run-1", label: "Wren", kind: "subagent", status: "running" });
  assert.equal(graph.agents[run]?.attempts, undefined);
  graph = put(graph, "agent.attempt", { agentId: "async:run-9", attempt: 1, status: "done", ...counters });
  assert.deepEqual(Object.keys(graph.agents), [run]);
});

test("retained attempts are bounded and keep their ordinals", () => {
  let graph = started();
  for (let number = 1; number <= MAX_ATTEMPTS + 3; number++) graph = attempt(graph, number);
  assert.equal(graph.agents[run]?.attempts?.length, MAX_ATTEMPTS);
  assert.equal(graph.agents[run]?.attempts?.[0]?.attempt, 4, "the first ordinal says how many are missing");
});

test("an attempt is proof of life for a silent stream", () => {
  let graph = markStale(started(), 1_000_000, 1);
  assert.equal(graph.instances[session]?.status, "stale");
  graph = attempt(graph, 1);
  assert.equal(graph.instances[session]?.status, "active");
});

test("an envelope an older service stripped to {} is ignored in replay instead of breaking it", () => {
  const graph = started();
  const stripped = { version: 2, producerId: "pi-persona", producerVersion: "3.3.0", id: "old", seq: 3, ts: 3000,
    sessionId: "s", workspaceId: "0123456789abcdef01234567", type: "agent.attempt", payload: {} } as unknown as TelemetryEvent;
  assert.equal(reduceTelemetry(graph, stripped).agents[run]?.attempts, undefined);
});
