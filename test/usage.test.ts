import assert from "node:assert/strict";
import { test } from "node:test";
import { isKnownTelemetryEvent, parseTelemetryEvent, type UsageObservation } from "../shared/protocol.ts";
import { EventStore } from "../src/event-store.ts";

const sample = { piSessionId: "pi-session", source: "assistant", input: 20, output: 5, cacheRead: 2, cacheWrite: 0 } satisfies UsageObservation;
const envelope = {
  version: 2, producerId: "pi-persona-flow", producerVersion: "1", type: "flow.usage",
  id: "pi-persona-flow:33221872-c591-483d-8675-0d1ffc35de0b:1", seq: 1, ts: 1_700_000_000_000,
  sessionId: "33221872-c591-483d-8675-0d1ffc35de0b", workspaceId: "0123456789abcdef01234567",
};

test("Flow-only v2 usage is known and projected independently of generic sanitization", () => {
  const payload = { ...sample, costUsd: 0, content: "SECRET", model: "private", details: { usage: { output: 999 } }, badExtra: Infinity };
  const parsed = parseTelemetryEvent({ ...envelope, payload, prompt: "PRIVATE" });
  assert.ok(parsed && isKnownTelemetryEvent(parsed) && parsed.type === "flow.usage");
  const narrowed: UsageObservation = parsed.payload;
  assert.deepEqual(narrowed, { ...sample, costUsd: 0 });
  assert.deepEqual(parsed, { ...envelope, payload: narrowed });
  const foreign = parseTelemetryEvent({ ...envelope, producerId: "other.plugin", payload });
  assert.ok(foreign);
  assert.equal(isKnownTelemetryEvent(foreign), false);
  assert.deepEqual(foreign.payload, {});
  assert.equal(parseTelemetryEvent({ ...envelope, version: 1, payload }), undefined);
});

test("usage requires bounded integer counts; an absent cost is not zero", () => {
  assert.deepEqual(parseTelemetryEvent({ ...envelope, payload: sample })?.payload, sample);
  for (const field of ["input", "output", "cacheRead", "cacheWrite"]) {
    for (const value of [undefined, -1, 0.1, "1", NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      assert.equal(parseTelemetryEvent({ ...envelope, payload: { ...sample, [field]: value } }), undefined, `${field}: ${value}`);
    }
  }
  for (const costUsd of [-1, "0", null, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.equal(parseTelemetryEvent({ ...envelope, payload: { ...sample, costUsd } }), undefined, `costUsd: ${costUsd}`);
  }
  for (const payload of [{ ...sample, source: "user" }, { ...sample, piSessionId: "" }, { ...sample, piSessionId: "C:/private/session.jsonl" }]) {
    assert.equal(parseTelemetryEvent({ ...envelope, payload }), undefined);
  }
});

test("assistant dimensions survive the private boundary as a closed projection, never as new token addends", () => {
  const route = { provider: "openai", model: "gpt-6.2-sol", basis: "response" };
  const expected = { ...sample, route, reasoning: 3, costUsd: 0, costSource: "catalog", outcome: "error" };
  const parsed = parseTelemetryEvent({ ...envelope, payload: { ...expected,
    route: { ...route, apiKey: "CANARY", extra: "CANARY" }, totalTokens: 9999, attempt: "CANARY" } });
  assert.deepEqual(parsed?.payload, expected);
  assert.deepEqual(parseTelemetryEvent(parsed), parsed);
  const old = parseTelemetryEvent({ ...envelope, payload: sample });
  assert.deepEqual(old?.payload, sample);
  for (const reasoning of [6, -1, 0.1, "1", null, Infinity]) {
    assert.deepEqual(parseTelemetryEvent({ ...envelope, payload: { ...sample, reasoning } })?.payload, sample);
  }
  assert.deepEqual(parseTelemetryEvent({ ...envelope, payload: { ...sample, reasoning: 0 } })?.payload, { ...sample, reasoning: 0 });
  for (const source of ["compaction", "branchSummary", "toolResult"]) {
    assert.deepEqual(parseTelemetryEvent({ ...envelope, payload: { ...expected, source } })?.payload, { ...sample, source, costUsd: 0 });
  }
});

test("unknown dimensions, paths and credential-shaped labels fall back to the original counters", () => {
  const project = (extra: object) => parseTelemetryEvent({ ...envelope, payload: { ...sample, ...extra } })?.payload;
  for (const value of ["", "a".repeat(129), "x".repeat(90), "C:/private/log", "/home/me/model", "../private", "a//b", "one/two/three/four/five",
    "file.jsonl", "models/private.gguf", "https://example.com", "id?t=abc", "line\nbreak", "two words", "a@b", "back\\slash",
    "arn:aws:bedrock:us-east-1:123456789012:inference-profile/x", "sk-live-CANARY", "ghp_CANARY", "openai/sk-CANARY", "Bearer abc", "api_key-test"]) {
    assert.deepEqual(project({ route: { provider: "openai", model: value, basis: "response" } }), sample, value);
    assert.deepEqual(project({ route: { provider: value, model: "gpt-5", basis: "request" } }), sample, value);
  }
  for (const [provider, model] of [["amazon-bedrock", "us.anthropic.claude-opus-4-5-20251101-v1:0"], ["fireworks", "accounts/fireworks/models/kimi-k3"],
    ["cloudflare-workers-ai", "@cf/deepseek-ai/deepseek-v4-pro-0813"], ["openrouter", "~openai/gpt-terra-latest"], ["openrouter", "z-ai/glm-5.3:free"],
    ["qwen-token-plan-cn", "qwen3.8-max"]]) {
    const route = { provider, model, basis: "request" };
    assert.deepEqual(project({ route }), { ...sample, route });
  }
  assert.deepEqual(project({ route: { provider: "a/b", model: "gpt-5", basis: "request" } }), sample, "a provider is one name");
  assert.deepEqual(project({ costSource: "provider", outcome: "done" }), sample);
  assert.deepEqual(project({ costUsd: 0, costSource: "random" }), { ...sample, costUsd: 0 });
  assert.deepEqual(project({ route: { provider: "openai", model: "gpt-5", basis: "guess" } }), sample);
});

test("observations survive the store and replay without creating or refreshing instances", () => {
  const make = (seq: number) => {
    const parsed = parseTelemetryEvent({ ...envelope, seq, id: `${envelope.id}:${seq}`, payload: sample });
    assert.ok(parsed);
    return parsed;
  };
  const store = new EventStore();
  const first = make(1);
  assert.equal(store.append(first), 1);
  assert.equal(store.append(first), undefined);
  const second = make(2);
  assert.equal(store.append(second), 2);
  assert.deepEqual(store.snapshot().state.instances, {});
  assert.deepEqual(store.snapshot().state.events, [first, second]);
  assert.deepEqual(store.backlog(0)?.map(({ event }) => event), [first, second]);

  let now = envelope.ts;
  const liveStore = new EventStore({ now: () => now, staleAfterMs: 100 });
  const heartbeat = parseTelemetryEvent({
    ...envelope, producerId: "pi-persona", id: "heartbeat:1", type: "instance.heartbeat",
    sessionId: sample.piSessionId, payload: { status: "active" },
  });
  assert.ok(heartbeat);
  liveStore.append(heartbeat);
  now += 100;
  liveStore.append({ ...first, ts: now });
  const [piInstance, ...others] = Object.values(liveStore.snapshot().state.instances);
  assert.deepEqual(others, []);
  assert.equal(piInstance?.status, "stale");
  assert.equal(piInstance.updatedAt, heartbeat.ts);
});
