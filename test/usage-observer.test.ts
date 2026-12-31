import { test } from "node:test";
import assert from "node:assert/strict";
import { createMessageObserver } from "../src/usage.ts";
import type { TelemetryEvent } from "../shared/protocol.ts";

const workspace = "0123456789abcdef01234567";
const counts = { input: 2, output: 5, cacheRead: 7, cacheWrite: 3 };
const base = { piSessionId: "a", source: "assistant", ...counts };
const assistant = { role: "assistant", provider: "openai", model: "gpt-5", usage: counts };
const forbidden = () => { throw Error("CANARY"); };

function capture() {
  const observe = createMessageObserver("a", workspace);
  const events: TelemetryEvent[] = [];
  const emit = (event: TelemetryEvent) => { events.push(event); };
  return {
    message(value: unknown) { observe(value as Parameters<typeof observe>[0], emit); },
    summary(source: "compaction" | "branchSummary", entry: unknown) { observe.summary(source, entry, emit); },
    events, payloads: () => events.map(event => event.payload),
  };
}

test("per-response model, request-only route, reasoning and explicit cost provenance stay separate on retries", () => {
  const c = capture();
  c.message({ ...assistant, stopReason: "error", get errorMessage() { return forbidden(); },
    usage: { ...counts, reasoning: 0, cost: { total: .1, totalFromProvider: false } } });
  c.message({ ...assistant, responseModel: "gpt-5-2026-01-02", responseId: "CANARY",
    get content() { return forbidden(); }, usage: { ...counts, reasoning: 4, cost: { total: .2, totalFromProvider: true } } });
  c.message({ ...assistant, stopReason: "aborted", usage: { ...counts, cost: { total: 0 } } });
  assert.deepEqual(c.payloads(), [
    { ...base, route: { provider: "openai", model: "gpt-5", basis: "request" }, outcome: "error", reasoning: 0, costSource: "catalog", costUsd: .1 },
    { ...base, route: { provider: "openai", model: "gpt-5-2026-01-02", basis: "response" }, reasoning: 4, costSource: "provider", costUsd: .2 },
    { ...base, route: { provider: "openai", model: "gpt-5", basis: "request" }, outcome: "aborted", costUsd: 0 },
  ]);
  assert.equal(JSON.stringify(c.events).includes("CANARY"), false);
});

test("optional metadata cannot drop a good sample, invoke arbitrary getters or substitute a different model", () => {
  const c = capture();
  let invoked = false;
  const fail = () => { invoked = true; return forbidden(); };
  c.message({ ...assistant, get model() { return fail(); }, get content() { return fail(); }, get stopReason() { return fail(); },
    usage: { ...counts, get reasoning() { return fail(); }, cost: { total: 0, get totalFromProvider() { return fail(); } } } });
  c.message({ ...assistant, responseModel: "C:/unsafe/model", usage: { ...counts, reasoning: 99 } });
  c.message({ ...assistant, provider: "sk-live-CANARY" });
  assert.equal(invoked, false);
  assert.deepEqual(c.payloads(), [{ ...base, costUsd: 0 }, base, base]);
});

test("a run receipt needs one settled Persona run; batches, nested calls and other tools stay unattributed", () => {
  const usage = { ...counts, cost: { total: .5, totalFromProvider: false } };
  const receipt = (toolName: string, details: unknown, extra: object = {}) => {
    const c = capture();
    c.message({ role: "toolResult", toolName, usage, details, get content() { return forbidden(); }, ...extra });
    const [payload] = c.payloads() as { receipt?: unknown; route?: unknown; costSource?: unknown; costUsd?: number }[];
    assert.equal(c.events.length, 1, toolName);
    assert.equal(payload!.costUsd, .5);
    assert.equal(payload!.route, undefined);
    assert.equal(payload!.costSource, undefined, "a combined false flag is not proof of catalog pricing");
    assert.equal(JSON.stringify(c.events).includes("CANARY"), false);
    return payload!.receipt;
  };
  const result = { action: "result", ok: true, status: "done", runId: "run-1a", target: "CANARY", modelUsed: "CANARY" };
  const run = (id: string) => ({ id, agent: "CANARY", modelUsed: "CANARY" });
  assert.deepEqual(receipt("intercom", result), { kind: "run", via: "intercom", runId: "run-1a" });
  assert.deepEqual(receipt("intercom", { ...result, status: "failed" }), { kind: "run", via: "intercom", runId: "run-1a" });
  assert.deepEqual(receipt("delegate", { settledRuns: [run("run-2")] }), { kind: "run", via: "delegate", runId: "run-2" });
  assert.deepEqual(receipt("delegate", { settledRuns: [run("run-2"), run("run-3")] }), { kind: "aggregate", via: "delegate" });
  // Pi records the script's own tool calls on the result, so a real flow receipt always has nestedCalls.
  assert.deepEqual(receipt("flow", { settledRuns: [run("run-2")] }, { nestedCalls: { calls: [], complete: true } }),
    { kind: "aggregate", via: "flow" }, "a script can list runs billed earlier");
  assert.deepEqual(receipt("council", { status: "done" }), { kind: "aggregate", via: "council" });
  for (const details of [{ ...result, status: "running" }, { ...result, ok: false }, { ...result, action: "peek" }, { ...result, runId: "Wren" }, undefined]) {
    assert.equal(receipt("intercom", details), undefined);
  }
  assert.equal(receipt("delegate", { settledRuns: [] }), undefined);
  assert.equal(receipt("codemode", { settledRuns: [run("run-2")] }), undefined);
  assert.equal(receipt("intercom", result, { nestedCalls: { calls: [], complete: true } }), undefined);
});

test("summary observations are live, native, once per entry and keep no summary or entry identifier", () => {
  const c = capture();
  const entry = { id: "0123abcd", type: "compaction", usage: counts, get summary() { return forbidden(); }, get details() { return forbidden(); } };
  c.summary("compaction", { type: "compaction", id: "11111111", usage: undefined });
  c.summary("compaction", { id: "00000000", type: "compaction", fromHook: true, usage: counts });
  c.summary("branchSummary", { id: "11111111", type: "branch_summary", fromExtension: true, usage: counts });
  c.summary("branchSummary", entry);
  c.summary("compaction", entry);
  c.summary("compaction", entry);
  c.summary("branchSummary", { id: "724fd020", type: "branch_summary", usage: { ...counts, cost: { total: .3 } } });
  assert.deepEqual(c.payloads(), [
    { ...base, source: "compaction" }, { ...base, source: "branchSummary", costUsd: .3 },
  ]);
  assert.deepEqual(c.events.map(event => event.seq), [1, 2]);
  assert.equal(JSON.stringify(c.events).includes(entry.id), false);
});
