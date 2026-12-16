import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseTelemetryEvent } from "../shared/protocol.ts";
import { jobObservation } from "../src/job.ts";

const envelope = { version: 2, producerId: "pi-persona-flow", producerVersion: "0.3.2", type: "flow.job", seq: 1,
  id: "j1", ts: 500, workspaceId: "0123456789abcdef01234567", sessionId: "40f5c2f5-93ab-495d-a088-dffdceefdb12" };
const observe = (toolName: string, details: object) => jobObservation("pi1", { role: "toolResult", isError: false, toolName,
  details: { ok: true, label: "CANARY", ...details }, content: [{ text: "CANARY" }] });

test("only explicit Persona job receipts expose the id and planned time or sampled outcome", () => {
  for (const tool of ["script", "monitor"] as const) {
    const id = `${tool}-aabbccdd-1`;
    const receipt = observe(tool, { id, expiresAtEpochMs: 2000 });
    assert.deepEqual(receipt, { piSessionId: "pi1", tool, id, deadline: 2000 });
    const result = observe(tool, { id, outcome: "exit", stdout: "CANARY" });
    assert.deepEqual(result, { piSessionId: "pi1", tool, id, outcome: "exit" });
    for (const payload of [receipt, result]) assert.deepEqual(parseTelemetryEvent({ ...envelope, payload: { ...payload, label: "CANARY" } })?.payload, payload);
    assert.equal(observe(tool, { id, outcome: "CANARY" }), undefined);
    assert.equal(observe(tool, { id, ok: false, expiresAtEpochMs: 2000 }), undefined);
    assert.equal(observe(tool, { stopped: true }), undefined);
  }
  const timer = observe("timer", { action: "arm", id: "timer-2", fireAtEpochMs: 4000 });
  assert.deepEqual(timer, { piSessionId: "pi1", tool: "timer", id: "timer-2", deadline: 4000 });
  assert.equal(observe("timer", { action: "cancel", id: "timer-2", fireAtEpochMs: 4000 }), undefined);
  assert.equal(observe("timer", { action: "arm", id: "../CANARY", fireAtEpochMs: 4000 }), undefined);
  assert.equal(jobObservation("pi1", { role: "toolResult", toolName: "bash", get details() { throw Error("unrelated details read"); } }), undefined);
  for (const bad of [{ id: "timer-CANARY" }, { tool: "script" }, { deadline: 1e30 }, { deadline: -1 }, { outcome: "exit" }, { piSessionId: "../secrets" }]) {
    assert.equal(parseTelemetryEvent({ ...envelope, payload: { ...timer, ...bad } }), undefined);
  }
});
