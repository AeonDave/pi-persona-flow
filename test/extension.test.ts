import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createExtension, browserLaunch, workspaceHash, type FlowExtensionOptions } from "../src/extension.ts";
import { FLOW_SETTINGS_CHANNEL } from "../src/settings.ts";
import type { TelemetryEvent } from "../shared/protocol.ts";
import { SERVICE_DESCRIPTOR_FILE, SERVICE_DIRECTORY } from "../shared/workspaces.ts";
import { connectFlowService } from "../src/service/client.ts";
import { startSharedService } from "../src/service/host.ts";

const url = "http://127.0.0.1:7874/?token=Ab12";
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!check()) { assert.ok(Date.now() < deadline, "condition did not settle"); await pause(5); }
}
function mockPi(options: FlowExtensionOptions = {}, disabled = false) {
  const handlers = new Map<string, unknown>();
  const commands = new Map<string, { handler(args: string, ctx: ExtensionContext): Promise<void> }>();
  const flags = new Map<string, unknown>();
  const subscriptions = new Map<string, (value: unknown) => void>();
  const publicSubscriptions = new Map<string, Set<(value: unknown) => void>>();
  const widgets: string[] = [];
  const statuses: Array<string | undefined> = [];
  const notices: string[] = [];
  const published: unknown[][] = [];
  const connectionOptions: unknown[] = [];
  let connections = 0;
  let closed = 0;
  const cwd = join(tmpdir(), "flow-mock-workspace");
  const context = {
    cwd, hasUI: true, mode: "tui", sessionManager: { getSessionId: () => "mock-session" },
    ui: {
      setStatus: (_key: string, value: string | undefined) => { statuses.push(value); },
      setWidget: (_key: string, value: string[] | undefined) => { widgets.push(...value ?? []); },
      notify: (text: string) => { notices.push(text); },
    },
  } as unknown as ExtensionContext;
  const api = {
    on: (name: string, fn: unknown) => { handlers.set(name, fn); },
    registerCommand: (name: string, def: { handler(args: string, ctx: ExtensionContext): Promise<void> }) => { commands.set(name, def); },
    registerFlag: (name: string, def: unknown) => { flags.set(name, def); },
    getFlag: (name: string) => name === "no-flow" && disabled,
    events: { on: (name: string, fn: (value: unknown) => void) => {
      if (name === "pi:telemetry" || name === "pi:telemetry:v1") {
        subscriptions.set(name, fn);
        return () => { subscriptions.delete(name); };
      }
      const handlers = publicSubscriptions.get(name) ?? new Set<(value: unknown) => void>();
      handlers.add(fn); publicSubscriptions.set(name, handlers);
      return () => { handlers.delete(fn); if (handlers.size === 0) publicSubscriptions.delete(name); };
    } },
  } as unknown as ExtensionAPI;
  const connection = {
    url, workspaceId: workspaceHash(cwd),
    heartbeat: async () => {}, publish: async (events: readonly unknown[]) => { published.push([...events]); },
    close: async () => { closed += 1; },
  };
  createExtension(api, {
    connect: async (connectOptions) => { connections += 1; connectionOptions.push(connectOptions); return connection; }, flushMs: 1, retryMs: 5,
    ...options,
  });
  return {
    handlers, commands, flags, subscriptions, publicSubscriptions, widgets, statuses, notices, published, connectionOptions, context, connection,
    get connections() { return connections; }, get closed() { return closed; },
    start: async (ctx = context) => { await (handlers.get("session_start") as (event: unknown, ctx: ExtensionContext) => Promise<void>)({}, ctx); },
    stop: async () => { await (handlers.get("session_shutdown") as () => Promise<void>)(); },
    command: async (arg: string) => { await commands.get("dashboard")!.handler(arg, context); },
    emit: (value: unknown, channel = "pi:telemetry") => { subscriptions.get(channel)?.(value); },
    endMessage: (message: unknown, ctx = context) => (
      handlers.get("message_end") as (event: unknown, ctx: ExtensionContext) => unknown
    )({ type: "message_end", message }, ctx),
    hook: (name: "session_compact" | "session_tree", event: object, ctx = context) => (
      handlers.get(name) as (event: unknown, ctx: ExtensionContext) => unknown
    )(event, ctx),
    collectSettings: () => {
      const values: Array<{ id: string; settings: unknown }> = [];
      for (const handler of publicSubscriptions.get(FLOW_SETTINGS_CHANNEL) ?? []) {
        handler({ add: (id: string, settings: unknown) => values.push({ id, settings }) });
      }
      return values;
    },
  };
}

async function withFlowSettings<T>(preferences: Record<string, unknown>, run: (agentDir: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "pi-flow-settings-extension-"));
  const agentDir = join(root, "agent");
  const previousAgentDir = process.env.PI_AGENT_DIR;
  const previousHostDir = process.env.PI_CODING_AGENT_DIR;
  const personaDir = join(agentDir, "persona");
  try {
    await mkdir(personaDir, { recursive: true });
    await writeFile(join(personaDir, "settings.json"), JSON.stringify({ version: 1, preferences, personas: {}, lastPersona: null }), "utf8");
    process.env.PI_AGENT_DIR = agentDir;
    delete process.env.PI_CODING_AGENT_DIR;
    return await run(agentDir);
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_AGENT_DIR;
    else process.env.PI_AGENT_DIR = previousAgentDir;
    if (previousHostDir !== undefined) process.env.PI_CODING_AGENT_DIR = previousHostDir;
    assert.equal(dirname(resolve(root)), resolve(tmpdir()));
    assert.ok(basename(root).startsWith("pi-flow-settings-extension-"));
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
function event(seq: number, workspaceId = workspaceHash(join(tmpdir(), "flow-mock-workspace"))) {
  return { version: 2, producerId: "test", producerVersion: "1", id: `s:${seq}`, seq, ts: seq,
    sessionId: "s", workspaceId, type: "instance.heartbeat", payload: { status: "active" } };
}

test("an explicit Pi profile wins over an inherited alias for settings and service attachment", async () => {
  await withFlowSettings({ flowEnabled: false }, async (alias) => {
    const host = join(dirname(alias), "explicit");
    await mkdir(host);
    process.env.PI_CODING_AGENT_DIR = host;
    const m = mockPi();
    try {
      await m.start();
      assert.equal(m.connections, 1, "wrong profile disabled the viewer");
      assert.equal((m.connectionOptions[0] as { agentDir: string }).agentDir, host);
    } finally { await m.stop(); }
  });
});

const usageCounts = { input: 20, output: 5, cacheRead: 2, cacheWrite: 0 };
const assistantUsage = { role: "assistant", usage: usageCounts };

test("factory registers /dashboard, --no-flow, and only the hooks it uses", () => {
  const m = mockPi();
  assert.deepEqual([...m.commands.keys()], ["dashboard"]);
  assert.deepEqual([...m.flags.keys()], ["no-flow"]);
  assert.deepEqual([...m.handlers.keys()], ["session_start", "session_shutdown", "message_end", "session_compact", "session_tree"]);
  assert.equal(m.connections, 0, "factory construction does not start a service");
});

test("default attachment forwards validated workspace telemetry and detaches on shutdown", async () => {
  const m = mockPi();
  await m.start();
  try {
    m.emit(event(1));
    m.emit(event(2, "foreign"));
    m.emit({ invalid: true });
    await until(() => m.published.length === 1);
    assert.equal(m.published[0]!.length, 1);
    assert.deepEqual(m.statuses, ["● Flow"]);
    assert.deepEqual(m.widgets, [], "no URL above the editor");
    assert.deepEqual(m.notices, [], "no duplicate URL toast");
  } finally { await m.stop(); }
  assert.equal(m.subscriptions.size, 0);
  assert.equal(m.closed, 1);
  assert.equal(m.statuses.at(-1), undefined);
});

test("a local frame click opens only the current workspace, never attaches or supplies the URL", async () => {
  const launches: ReturnType<typeof browserLaunch>[] = [];
  const m = mockPi({ launch: target => { launches.push(target); } });
  const channel = "pi-persona-flow:open";
  const click = { version: 1, sessionId: "mock-session" };
  try {
    await m.start();
    const handlers = m.publicSubscriptions.get(channel);
    assert.equal(handlers?.size, 1);
    const open = [...handlers!][0]!;
    for (const invalid of [undefined, null, "open", {}, { ...click, version: 2 }, { ...click, sessionId: "other" }, { ...click, url: "https://invalid.example" }]) open(invalid);
    assert.deepEqual(launches, []);
    open(click);
    await m.command("open");
    const expected = browserLaunch(process.platform, url, workspaceHash(m.context.cwd));
    assert.deepEqual(launches, [expected, expected]);
    assert.deepEqual(m.statuses, ["● Flow"]);
    assert.deepEqual([...m.notices, ...m.widgets], []);
    await m.command("status");
    assert.deepEqual(m.notices, [`flow dashboard at ${url}`]);
    await m.command("stop");
    assert.equal(m.publicSubscriptions.has(channel), false);
    open(click);
    assert.equal(m.connections, 1, "stale clicks cannot restart a detached viewer");
    await m.start();
    open(click);
    assert.equal(launches.length, 2, "old handlers must stay inert across a reload");
  } finally { await m.stop(); }
  assert.equal(m.publicSubscriptions.has(channel), false);
});

test("existing heartbeats update the read-only global count once per change and keep the shortcut usable", async () => {
  let calls = 0, count = 3, opened = 0;
  const m = mockPi({ heartbeatMs: 5, launch: () => { opened++; },
    connect: async () => ({ ...m.connection, heartbeat: async () => { calls++; return count; } }) });
  try {
    await m.start();
    await until(() => calls >= 3);
    assert.deepEqual(m.statuses, ["● Flow", "● Flow · 3 alerts"]);
    for (const handle of m.publicSubscriptions.get("pi-persona-flow:open")!) handle({ version: 1, sessionId: "mock-session" });
    assert.equal(opened, 1);
    count = 0;
    await until(() => m.statuses.at(-1) === "● Flow");
    assert.equal(m.statuses.length, 3);
  } finally { await m.stop(); }
});

test("frame controls are TUI-only and launch failures never disclose the token", async () => {
  const m = mockPi({ launch: () => { throw Error(url); } });
  try {
    await m.start({ ...m.context, mode: "rpc" });
    assert.equal(m.publicSubscriptions.has("pi-persona-flow:open"), false);
    await m.start();
    await m.command("open");
    assert.match(m.notices.at(-1)!, /dashboard status/);
    assert.ok(!JSON.stringify([m.notices, m.widgets, m.statuses]).includes("token="));
  } finally { await m.stop(); }
});

test("message_end copies only live assistant and toolResult usage into the existing queue", async () => {
  const forbidden = () => { throw new Error("message content or private metadata was read"); };
  const m = mockPi({ flushMs: 60_000 });
  const assistant = Object.freeze({
    role: "assistant", get content() { return forbidden(); }, get model() { return forbidden(); },
    usage: Object.freeze({ ...usageCounts, cost: { total: 0 }, get totalTokens() { return forbidden(); } }),
  });
  const toolResult = Object.freeze({
    role: "toolResult", usage: Object.freeze({ ...usageCounts, output: 11, cost: { total: 1.25 } }),
    get details() { return forbidden(); }, get content() { return forbidden(); }, get args() { return forbidden(); },
  });
  try {
    await m.start();
    assert.equal(m.endMessage(assistant), undefined, "Flow must not return a replacement message");
    m.emit(event(1));
    m.endMessage(toolResult);
    m.endMessage(assistantUsage);
    m.endMessage({ role: "toolResult", usage: { ...usageCounts, cost: { total: NaN } } });
    m.endMessage({ role: "toolResult", get details() { return forbidden(); } });
    m.endMessage({ role: "user", get usage() { return forbidden(); } });
    m.endMessage({ role: "assistant", usage: { ...usageCounts, output: -1 } });
    m.emit({ ...event(2), type: "flow.usage", producerId: "pi-persona-flow", payload: { ...usageCounts, source: "assistant", piSessionId: "forged" } });
    assert.deepEqual(m.published, [], "usage and bus traffic wait for the same flush");
  } finally { await m.stop(); }
  m.endMessage(assistantUsage);
  assert.equal(m.published.length, 1);
  const [first, bus, second, third, fourth, ...rest] = m.published[0]! as TelemetryEvent<"flow.usage">[];
  assert.deepEqual(bus, event(1));
  assert.deepEqual(rest, []);
  assert.ok(first && second && third && fourth);
  assert.match(first.sessionId, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  const payloads = [
    { ...usageCounts, source: "assistant", costUsd: 0 },
    { ...usageCounts, source: "toolResult", output: 11, costUsd: 1.25 },
    { ...usageCounts, source: "assistant" },
    { ...usageCounts, source: "toolResult" },
  ];
  for (const [index, observation] of [first, second, third, fourth].entries()) {
    assert.ok(observation.producerVersion.length > 0);
    assert.ok(Number.isFinite(observation.ts));
    assert.deepEqual(observation, {
      version: 2, type: "flow.usage", producerId: "pi-persona-flow", producerVersion: observation.producerVersion,
      sessionId: first.sessionId, workspaceId: workspaceHash(m.context.cwd), ts: observation.ts,
      seq: index + 1, id: `pi-persona-flow:${first.sessionId}:${index + 1}`,
      payload: { piSessionId: "mock-session", ...payloads[index] },
    });
  }
});

test("a broken background receipt cannot disrupt Pi or consume a sequence", async () => {
  const m = mockPi({ flushMs: 60_000 });
  try {
    await m.start();
    m.endMessage({ role: "toolResult", toolName: "script", isError: false, get details() { throw Error("broken receipt"); } });
    m.endMessage({ role: "toolResult", toolName: "monitor", isError: false, details: {
      ok: true, id: "monitor-12345678-9", outcome: "timeout", label: "CANARY",
    } });
    m.endMessage(assistantUsage);
  } finally { await m.stop(); }
  const events = m.published.flat() as TelemetryEvent[];
  assert.deepEqual(events.map(event => [event.type, event.seq]), [["flow.job", 1], ["flow.usage", 2]]);
  assert.equal(events[0]!.sessionId, events[1]!.sessionId);
  assert.deepEqual(events[0]!.payload, { piSessionId: "mock-session", tool: "monitor", id: "monitor-12345678-9", outcome: "timeout" });
});

test("session replacement fences stale contexts and starts a distinct usage stream", async () => {
  const m = mockPi({ flushMs: 60_000 });
  const next = { ...m.context, sessionManager: { ...m.context.sessionManager, getSessionId: () => "replacement" } };
  try {
    await m.start();
    m.endMessage(assistantUsage);
    const replacing = m.start(next);
    m.endMessage(assistantUsage, m.context);
    await replacing;
    m.endMessage(assistantUsage, m.context);
    m.endMessage(assistantUsage, { ...next, cwd: join(tmpdir(), "foreign-workspace") });
    m.endMessage(assistantUsage, next);
  } finally { await m.stop(); }
  assert.deepEqual(m.published.map((batch) => batch.length), [1, 1]);
  const [old, replacement] = m.published.flat() as TelemetryEvent<"flow.usage">[];
  assert.ok(old && replacement);
  assert.equal(old.payload.piSessionId, "mock-session");
  assert.equal(replacement.payload.piSessionId, "replacement");
  assert.notEqual(old.sessionId, replacement.sessionId);
  assert.notEqual(old.id, replacement.id);
  assert.equal(old.seq, 1);
  assert.equal(replacement.seq, 1);
});

const compacted = (compactionEntry: unknown, fromExtension = false) => ({ type: "session_compact", compactionEntry, fromExtension });
const navigated = (summaryEntry?: unknown, fromExtension = false) => ({ type: "session_tree", summaryEntry, fromExtension });
const compaction = (id: string) => ({ type: "compaction", id, usage: usageCounts });
const branchSummary = (id: string) => ({ type: "branch_summary", id, usage: usageCounts });
const forbidden = () => assert.fail("ignored summary data was read");

test("compaction and branch summaries add only usage to the message_end sequence", async () => {
  const m = mockPi({ flushMs: 60_000 });
  const sealed = (entry: object, cost: number) => Object.freeze({
    ...entry, usage: Object.freeze({ ...usageCounts, cost: { total: cost } }),
    get summary() { return forbidden(); }, get details() { return forbidden(); },
    get systemMessage() { return forbidden(); },
  });
  const compact = sealed(compaction("0a1b2c3d"), 0.5);
  const branch = sealed(branchSummary("4e5f6a7b"), 0.25);
  try {
    await m.start();
    m.endMessage(assistantUsage);
    assert.equal(m.hook("session_compact", compacted(compact)), undefined, "Flow must not steer compaction");
    assert.equal(m.hook("session_tree", navigated(branch)), undefined, "Flow must not steer tree navigation");
    m.hook("session_compact", compacted(compact));
    m.hook("session_tree", navigated(branch));
    m.hook("session_compact", { type: "session_compact", fromExtension: true, get compactionEntry() { return forbidden(); } });
    m.hook("session_tree", { type: "session_tree", fromExtension: true, get summaryEntry() { return forbidden(); } });
    m.hook("session_tree", navigated());
    m.hook("session_compact", compacted({ type: "compaction", id: "11111111" }));
    m.hook("session_tree", navigated({ type: "branch_summary", id: "22222222" }));
    m.hook("session_compact", compacted({ ...compaction("33333333"), fromHook: true }));
    m.hook("session_tree", navigated({ ...branchSummary("44444444"), fromHook: true }));
    // Pi may omit the origin flag on tree events; only an explicit true is extension-made.
    m.hook("session_tree", { type: "session_tree", summaryEntry: branchSummary("55555555") });
    m.endMessage(assistantUsage);
  } finally { await m.stop(); }
  const events = m.published.flat() as TelemetryEvent<"flow.usage">[];
  assert.deepEqual(events.map(({ seq, payload }) => [seq, payload]), [
    { source: "assistant" },
    { source: "compaction", costUsd: 0.5 },
    { source: "branchSummary", costUsd: 0.25 },
    { source: "branchSummary" },
    { source: "assistant" },
  ].map((expected, index) => [index + 1, { piSessionId: "mock-session", ...usageCounts, ...expected }]));
  assert.equal(new Set(events.map(event => event.sessionId)).size, 1);
  assert.deepEqual(m.notices, []);
});

test("summary hooks inspect nothing outside the live attachment", async () => {
  const m = mockPi({ flushMs: 60_000 });
  const next = { ...m.context, sessionManager: { ...m.context.sessionManager, getSessionId: () => "replacement" } };
  const unreadable = { get fromExtension() { return forbidden(); }, get compactionEntry() { return forbidden(); }, get summaryEntry() { return forbidden(); } };
  const ignored = (ctx = m.context) => {
    m.hook("session_compact", unreadable, ctx);
    m.hook("session_tree", unreadable, ctx);
  };
  try {
    ignored();
    await m.start();
    ignored(next);
    ignored({ ...m.context, cwd: join(tmpdir(), "foreign-workspace") });
    m.hook("session_compact", compacted(compaction("0a1b2c3d")));
    await m.command("stop");
    ignored();
    await m.start(next);
    ignored();
    m.hook("session_tree", navigated(branchSummary("4e5f6a7b")), next);
    await m.stop();
    ignored(next);
  } finally { await m.stop(); }
  const events = m.published.flat() as TelemetryEvent<"flow.usage">[];
  assert.deepEqual(events.map(event => [event.seq, event.payload.piSessionId, event.payload.source]),
    [[1, "mock-session", "compaction"], [1, "replacement", "branchSummary"]]);
  assert.deepEqual(m.notices.filter(text => !text.includes("detached this session")), []);

  const optedOut = mockPi({}, true);
  await optedOut.start();
  optedOut.hook("session_compact", unreadable);
  optedOut.hook("session_tree", unreadable);
  await optedOut.stop();
  assert.equal(optedOut.connections, 0);
  assert.deepEqual([...optedOut.published, ...optedOut.notices], []);
});

test("an unreadable summary warns once without its error and consumes no sequence", async () => {
  const m = mockPi({ flushMs: 60_000 });
  const broken = () => { throw new Error("CANARY"); };
  try {
    await m.start();
    m.hook("session_compact", compacted({ type: "compaction", id: "0a1b2c3d", get usage() { return broken(); } }));
    m.hook("session_tree", navigated({ type: "branch_summary", id: "4e5f6a7b", get usage() { return broken(); } }));
    m.hook("session_compact", compacted(compaction("55555555")));
  } finally { await m.stop(); }
  assert.deepEqual(m.notices, ["pi-persona-flow: a message observation was unavailable; some activity may be missing."]);
  assert.deepEqual((m.published.flat() as TelemetryEvent[]).map(event => event.seq), [1]);
});

test("automatic headless attachment keeps stdout clean", async () => {
  const m = mockPi();
  const written: string[] = [], errors: string[] = [];
  const stdout = process.stdout.write, stderr = process.stderr.write;
  // node:test uses binary IPC on stdout; do not swallow the runner's own frames.
  process.stdout.write = ((chunk: string | Uint8Array) => { if (typeof chunk !== "string") return stdout.call(process.stdout, chunk); written.push(chunk); return true; }) as typeof stdout;
  process.stderr.write = ((chunk: string | Uint8Array) => { if (typeof chunk !== "string") return stderr.call(process.stderr, chunk); errors.push(chunk); return true; }) as typeof stderr;
  try { await m.start({ ...m.context, hasUI: false }); }
  finally { process.stdout.write = stdout; process.stderr.write = stderr; await m.stop(); }
  assert.deepEqual(written, []);
  assert.match(errors.join(""), /flow dashboard at http:\/\/127\.0\.0\.1:7874\/\?token=/);
});

test("shutdown drains the final bounded bus batch before unregistering", async () => {
  const m = mockPi({ flushMs: 60_000 });
  await m.start();
  m.emit(event(1));
  await m.stop();
  assert.equal(m.published.length, 1, "the last bus-only lifecycle event must not disappear at shutdown");
  assert.equal(m.published[0]!.length, 1);
  assert.equal(m.closed, 1);
});

test("an ambiguous publish failure retries the same event IDs once without losing bus-only work", async () => {
  let attempts = 0;
  const batches: unknown[][] = [];
  const m = mockPi({ connect: async () => ({
    url, workspaceId: "workspace", heartbeat: async () => {}, close: async () => {},
    publish: async (batch) => { batches.push([...batch]); if (++attempts === 1) throw new Error("response lost"); },
  }) });
  await m.start(); m.emit(event(1));
  await until(() => attempts === 2);
  assert.deepEqual(batches[0], batches[1], "retry must preserve immutable wire event IDs for dedupe");
  assert.deepEqual(m.notices, []);
  await m.stop();
});

test("--no-flow creates no attachment/subscriptions, including on manual serve", async () => {
  const m = mockPi({}, true);
  await m.start(); await m.command("serve");
  m.endMessage({ get role() { return assert.fail("opted-out message was inspected"); } });
  await m.stop();
  assert.equal(m.connections, 0);
  assert.deepEqual(m.published, []);
  assert.equal(m.subscriptions.size, 0);
  assert.deepEqual(m.widgets, []);
  assert.equal(m.publicSubscriptions.has("pi-persona-flow:open"), false);
  assert.match(m.notices.join(""), /--no-flow/);
});

test("saved Flow preferences are snapshotted at activation and can disable default startup attachment", async () => {
  await withFlowSettings({ flowEnabled: false, flowPort: 8123, flowIdleMs: 2500 }, async (agentDir) => {
    const m = mockPi();
    // Changing the file after extension activation must not alter this runtime's snapshot.
    await writeFile(join(agentDir, "persona", "settings.json"), JSON.stringify({ version: 1, preferences: { flowEnabled: true, flowPort: 9234, flowIdleMs: 3000 } }), "utf8");
    await m.start();
    try {
      assert.equal(m.connections, 0, "flowEnabled=false must prevent the default service attachment");
      m.endMessage({ get role() { return assert.fail("disabled message was inspected"); } });
      assert.deepEqual(m.collectSettings(), [{ id: "flow", settings: { flowEnabled: false, flowPort: 8123, flowIdleMs: 2500 } }]);
    } finally { await m.stop(); }
  });
});

test("invalid saved preferences warn once at session_start, including headless startup", async () => {
  await withFlowSettings({ flowEnabled: true, flowPort: 8123, flowIdleMs: "unsafe" }, async () => {
    const m = mockPi();
    const written: string[] = [], errors: string[] = [];
    const stdout = process.stdout.write, stderr = process.stderr.write;
    process.stdout.write = ((chunk: string | Uint8Array) => { if (typeof chunk !== "string") return stdout.call(process.stdout, chunk); written.push(chunk); return true; }) as typeof stdout;
    process.stderr.write = ((chunk: string | Uint8Array) => { if (typeof chunk !== "string") return stderr.call(process.stderr, chunk); errors.push(chunk); return true; }) as typeof stderr;
    try {
      await m.start({ ...m.context, hasUI: false });
      await m.stop();
      await m.start({ ...m.context, hasUI: false });
      assert.equal(m.connections, 2, "invalid idle preference falls back rather than disabling Flow");
    } finally {
      process.stdout.write = stdout;
      process.stderr.write = stderr;
      await m.stop();
    }
    assert.deepEqual(written, []);
    assert.equal(errors.filter((text) => text.includes("saved flowIdleMs preference is invalid")).length, 1);
    assert.match(errors.join(""), /flow dashboard at/);
  });
});

test("environment config contributes the effective default while --no-flow still prevents attachment", async () => {
  await withFlowSettings({ flowEnabled: true, flowPort: 8123, flowIdleMs: 2500 }, async () => {
    const previousPort = process.env.PI_PERSONA_FLOW_PORT;
    const previousIdle = process.env.PI_PERSONA_FLOW_IDLE_MS;
    process.env.PI_PERSONA_FLOW_PORT = "9123";
    process.env.PI_PERSONA_FLOW_IDLE_MS = "3500";
    try {
      const m = mockPi({}, true);
      await m.start();
      await m.command("serve");
      assert.equal(m.connections, 0, "--no-flow wins even when the configured default is enabled");
      assert.deepEqual(m.collectSettings(), [{ id: "flow", settings: { flowEnabled: true, flowPort: 9123, flowIdleMs: 3500 } }],
        "the public settings collector reports resolved defaults before applying this run's --no-flow opt-out");
      assert.equal(m.publicSubscriptions.get(FLOW_SETTINGS_CHANNEL)?.size, 1, "settings collection uses one listener, not a timer or per-render registration");
      await m.stop();
      assert.equal(m.publicSubscriptions.has(FLOW_SETTINGS_CHANNEL), false, "the public listener is unregistered on shutdown");
      await m.start();
      assert.equal(m.publicSubscriptions.get(FLOW_SETTINGS_CHANNEL)?.size, 1, "a later lifecycle start re-registers exactly one listener");
      await m.stop();
    } finally {
      if (previousPort === undefined) delete process.env.PI_PERSONA_FLOW_PORT; else process.env.PI_PERSONA_FLOW_PORT = previousPort;
      if (previousIdle === undefined) delete process.env.PI_PERSONA_FLOW_IDLE_MS; else process.env.PI_PERSONA_FLOW_IDLE_MS = previousIdle;
    }
  });
});

test("saved port and idle preferences reach the next Flow service start", async () => {
  await withFlowSettings({ flowEnabled: true, flowPort: 8234, flowIdleMs: 1_250 }, async () => {
    const previousPort = process.env.PI_PERSONA_FLOW_PORT;
    const previousIdle = process.env.PI_PERSONA_FLOW_IDLE_MS;
    delete process.env.PI_PERSONA_FLOW_PORT;
    delete process.env.PI_PERSONA_FLOW_IDLE_MS;
    try {
      const m = mockPi();
      await m.start();
      try {
        assert.deepEqual(m.connectionOptions[0], {
          agentDir: process.env.PI_AGENT_DIR,
          cwd: m.context.cwd,
          sessionId: "mock-session",
          port: 8234,
          idleMs: 1_250,
          signal: (m.connectionOptions[0] as { signal?: AbortSignal }).signal,
        });
      } finally { await m.stop(); }
    } finally {
      if (previousPort === undefined) delete process.env.PI_PERSONA_FLOW_PORT; else process.env.PI_PERSONA_FLOW_PORT = previousPort;
      if (previousIdle === undefined) delete process.env.PI_PERSONA_FLOW_IDLE_MS; else process.env.PI_PERSONA_FLOW_IDLE_MS = previousIdle;
    }
  });
});

for (const marker of ["PI_PERSONA_LEG", "PI_PERSONA_CHILD"] as const) {
  test(`dedicated worker marker ${marker} registers nothing`, () => {
    const saved = process.env[marker]; process.env[marker] = "1";
    try { const m = mockPi(); assert.equal(m.handlers.size + m.commands.size + m.flags.size, 0); }
    finally { if (saved === undefined) delete process.env[marker]; else process.env[marker] = saved; }
  });
}
test("PI_PERSONA_DISABLE is not a worker marker", () => {
  const saved = process.env.PI_PERSONA_DISABLE; process.env.PI_PERSONA_DISABLE = "1";
  try { assert.ok(mockPi().commands.has("dashboard")); }
  finally { if (saved === undefined) delete process.env.PI_PERSONA_DISABLE; else process.env.PI_PERSONA_DISABLE = saved; }
});

test("stop closes only this attachment and concurrent serve shares one connect", async () => {
  const m = mockPi(); await m.start(); await m.command("stop");
  assert.equal(m.closed, 1);
  await m.command("status");
  assert.match(m.notices.at(-1)!, /detached/);
  await m.command("typo"); assert.equal(m.connections, 1);
  await Promise.all([m.command("serve"), m.command("serve")]);
  assert.equal(m.connections, 2, "not one connection per simultaneous command");
  await m.stop();
});

test("stop cancels a pending connect and closes its late result without announcing", async () => {
  let resolve!: (value: typeof m.connection) => void;
  const pending = new Promise<typeof m.connection>((done) => { resolve = done; });
  let signal: AbortSignal | undefined;
  const m = mockPi({ connect: async (options) => { signal = options.signal; return pending; } });
  const starting = m.start();
  await until(() => signal !== undefined);
  const stopping = m.command("stop");
  assert.equal(signal?.aborted, true);
  resolve(m.connection);
  await Promise.all([starting, stopping]);
  assert.equal(m.closed, 1);
  assert.equal(m.widgets.length, 0);
  assert.equal(m.subscriptions.size, 0);
});

test("the bus queue is bounded, serial, and does not clone graph state or redraw per event", async () => {
  let release!: () => void;
  const blocked = new Promise<void>((done) => { release = done; });
  let publishes = 0, inFlight = 0, peak = 0;
  const m = mockPi({ connect: async () => ({
    url, workspaceId: workspaceHash(join(tmpdir(), "flow-mock-workspace")), heartbeat: async () => {}, close: async () => {},
    publish: async () => { publishes += 1; inFlight += 1; peak = Math.max(peak, inFlight); await blocked; inFlight -= 1; },
  }) });
  await m.start();
  const before = m.statuses.length;
  m.emit(event(1)); await until(() => publishes === 1);
  for (let seq = 2; seq < 400; seq += 1) m.emit(event(seq));
  assert.equal(m.notices.filter((text) => text.includes("queue is full")).length, 1);
  assert.equal(m.statuses.length, before, "bus ticks must not redraw the Pi footer");
  release(); await until(() => publishes === 2);
  assert.equal(peak, 1);
  await m.stop();
});

test("a full workspace buffer delays the batch without reconnecting either Pi window", async () => {
  await withFlowSettings({}, async agentDir => {
    const service = await startSharedService({ agentDir, port: 0 });
    let connections = 0, rejected = 0, delivered = 0, beats = 0;
    const m = mockPi({ heartbeatMs: 30, connect: async options => {
      connections++;
      const client = await connectFlowService(options);
      return { ...client,
        heartbeat: async () => { const count = await client.heartbeat(); beats++; return count; },
        publish: async events => {
          try { await client.publish(events); delivered += events.length; }
          catch (error) { rejected++; throw error; }
        },
      };
    } });
    let sibling: Awaited<ReturnType<typeof connectFlowService>> | undefined;
    try {
      const dir = join(agentDir, SERVICE_DIRECTORY);
      await mkdir(dir, { recursive: true });
      const { protocol, serviceId, pid, url, controlToken, startedAt } = service;
      await writeFile(join(dir, SERVICE_DESCRIPTOR_FILE), JSON.stringify({ protocol, serviceId, pid, url, controlToken, startedAt }));
      const logs = join(agentDir, "telemetry", "v2", workspaceHash(m.context.cwd));
      await mkdir(logs, { recursive: true });
      const cold = join(logs, "cold.jsonl");
      await writeFile(cold, " ".repeat(2 * 1024 * 1024));
      sibling = await connectFlowService({ agentDir, cwd: m.context.cwd, sessionId: "sibling" });
      await m.start();
      await sibling.publish(Array.from({ length: 256 }, (_, i) => event(i + 2)));
      m.emit(event(258));
      await until(() => rejected >= 3);
      assert.equal(connections, 1, "HTTP 503 during catch-up must not replace the client");
      assert.equal(service.clientCount(), 2);
      assert.ok(beats > 0);
      assert.deepEqual(m.statuses, ["● Flow"]);
      assert.equal(m.notices.length, 1, "persistent backpressure gets one distinct warning");
      assert.match(m.notices[0]!, /catches up/);
      assert.doesNotMatch(m.notices[0]!, /reconnecting/);
      m.emit(event(259));
      await sibling.publish([event(1)]); // the missing prefix lets the next scan drain the buffer
      await until(() => delivered === 2);
      const snapshot = new URL(url);
      snapshot.pathname = "/api/snapshot";
      const data = await (await fetch(snapshot)).json() as { state: { events: TelemetryEvent[] } };
      assert.deepEqual(data.state.events.map(e => e.seq), Array.from({ length: 259 }, (_, i) => i + 1));
      assert.equal(connections, 1);
    } finally {
      try { await Promise.all([m.stop(), sibling?.close()]); } finally { await service.close(); }
    }
  });
});

test("a quick reconnect stays in the footer; repeated failed handoffs back off and warn once until stable", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const tick = async (ms: number) => {
    t.mock.timers.tick(ms);
    await new Promise<void>(resolve => setImmediate(resolve));
  };
  let attempts = 0, failing = true;
  const m = mockPi({ heartbeatMs: 10, retryMs: 6, connect: async () => {
    attempts++;
    return { ...m.connection, heartbeat: async () => { if (failing) throw new Error("private detail"); } };
  } });
  try {
    await m.start();
    await tick(10);
    assert.match(m.statuses.at(-1)!, /reconnecting/);
    await tick(6);
    assert.equal(attempts, 2);
    assert.equal(m.statuses.at(-1), "● Flow");
    assert.deepEqual(m.notices, [], "no warning for a short interruption");
    for (const delay of [12, 24, 48]) {
      await tick(10);
      const before: number = attempts;
      await tick(delay - 1);
      assert.equal(attempts, before, "registering alone is not proof of recovery");
      await tick(1);
      assert.equal(attempts, before + 1);
    }
    assert.equal(m.notices.length, 1);
    assert.doesNotMatch(m.notices.join(""), /private detail|token=/);
    failing = false;
    for (let i = 0; i < 3; i++) await tick(10);
    failing = true;
    await tick(10);
    await tick(6);
    assert.equal(m.statuses.at(-1), "● Flow", "a stable connection earns the short retry again");
    await tick(10);
    await tick(10);
    assert.equal(m.notices.length, 2, "a separate sustained outage is still reported");
  } finally { await m.stop(); }
});

test("heartbeat failure recovers automatically and drains events queued during the outage", async () => {
  let connects = 0;
  let recover!: () => void;
  const offline = new Promise<void>((done) => { recover = done; });
  const launches: ReturnType<typeof browserLaunch>[] = [];
  const m = mockPi({ launch: target => { launches.push(target); }, heartbeatMs: 5, connect: async () => {
    const attempt = ++connects;
    if (attempt === 2) await offline;
    return { ...m.connection, url: attempt === 1 ? url : "http://127.0.0.1:9000/?token=Cd34",
      heartbeat: async () => { if (attempt === 1) throw new Error("offline"); } };
  } });
  try {
    await m.start();
    await until(() => m.notices.some((text) => text.includes("unavailable")));
    assert.match(m.statuses.at(-1)!, /reconnecting/);
    const open = [...m.publicSubscriptions.get("pi-persona-flow:open")!][0]!;
    const click = { version: 1, sessionId: "mock-session" };
    open(click);
    assert.deepEqual(launches, [], "an unavailable service cannot open a stale address");
    m.emit(event(1)); m.emit(event(2));
    recover();
    await until(() => m.published.flat().length === 2);
    assert.equal(connects, 2, "no manual command is needed to reconnect");
    assert.equal(m.statuses.at(-1), "● Flow");
    assert.deepEqual(m.widgets, []);
    open(click);
    assert.deepEqual(launches, [browserLaunch(process.platform, "http://127.0.0.1:9000/?token=Cd34", workspaceHash(m.context.cwd))]);
    assert.equal(m.closed, 1, "the obsolete client is closed before its replacement");
  } finally { recover(); await m.stop(); }
});

test("failed startup retries automatically without dropping its queued bus events", async () => {
  let attempts = 0;
  const m = mockPi({ connect: async () => {
    if (++attempts < 3) throw new Error("temporarily unavailable");
    return m.connection;
  } });
  try {
    await m.start(); m.emit(event(1));
    await until(() => m.published.length === 1);
    assert.equal(attempts, 3);
    assert.deepEqual(m.statuses, ["! Flow · unavailable", "● Flow"]);
    assert.deepEqual(m.published[0], [event(1)]);
    assert.equal(m.notices.length, 1, "repeated failures do not spam the operator");
    assert.ok(m.notices.every((text) => !text.includes("Run /dashboard")));
  } finally { await m.stop(); }
});

test("exhausted delivery recovers automatically with the original IDs and ingestion order", async () => {
  const batches: unknown[][] = [];
  let connects = 0;
  let failing!: () => void;
  const blocked = new Promise<void>((done) => { failing = done; });
  const m = mockPi({ connect: async () => {
    const attempt = ++connects;
    return { ...m.connection, publish: async (batch) => {
      batches.push([...batch]);
      if (attempt === 1) { await blocked; throw new Error("response lost"); }
    } };
  } });
  try {
    await m.start(); m.emit(event(1));
    await until(() => batches.length === 1);
    m.emit(event(2)); failing();
    await until(() => connects === 2 && batches.length === 3);
    assert.deepEqual(batches, [[event(1)], [event(1)], [event(1), event(2)]]);
    assert.equal(m.statuses.at(-1), "● Flow");
  } finally { failing(); await m.stop(); }
});

test("pending and in-flight events share the same bounded recovery budget", async () => {
  let release!: () => void;
  const blocked = new Promise<void>((done) => { release = done; });
  const batches: unknown[][] = [];
  const m = mockPi({ connect: async () => ({ ...m.connection, publish: async (batch) => {
    batches.push([...batch]); await blocked;
  } }) });
  try {
    await m.start();
    m.endMessage(assistantUsage);
    for (let seq = 1; seq <= 255; seq += 1) m.emit(event(seq));
    await until(() => batches.length === 1);
    m.endMessage(assistantUsage);
    m.emit(event(256));
    assert.equal(m.notices.filter((text) => text.includes("queue is full")).length, 1);
    release(); await pause(15);
    assert.equal(batches.flat().length, 256);
    assert.equal((batches[0]?.[0] as TelemetryEvent).type, "flow.usage");
  } finally { release(); await m.stop(); }
});

test("stopping during a brief outage reports undelivered events, not a late reconnect warning", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const m = mockPi({ heartbeatMs: 25, connect: async () => ({ ...m.connection,
    heartbeat: async () => { throw new Error("offline"); },
  }) });
  await m.start();
  t.mock.timers.tick(25);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.match(m.statuses.at(-1)!, /reconnecting/);
  m.emit(event(1));
  await m.stop();
  t.mock.timers.tick(1_000);
  assert.equal(m.notices.length, 1);
  assert.match(m.notices[0]!, /final live telemetry delivery failed/);
  assert.equal(m.statuses.at(-1), undefined);
});

test("stop cancels scheduled automatic retries", async () => {
  let attempts = 0;
  const m = mockPi({ retryMs: 25, connect: async () => { attempts += 1; throw new Error("offline"); } });
  await m.start(); await m.command("stop");
  await pause(60);
  assert.equal(attempts, 1);
  assert.equal(m.subscriptions.size, 0);
});

test("stop cancels an automatic reconnect and closes its late result", async () => {
  let attempts = 0;
  let recover!: () => void;
  let signal: AbortSignal | undefined;
  const pending = new Promise<void>((done) => { recover = done; });
  const m = mockPi({ heartbeatMs: 5, connect: async (options) => {
    const attempt = ++attempts;
    if (attempt === 2) { signal = options.signal; await pending; }
    return { ...m.connection, heartbeat: async () => { if (attempt === 1) throw new Error("offline"); } };
  } });
  try {
    await m.start(); await until(() => signal !== undefined);
    const stopping = m.command("stop");
    assert.equal(signal?.aborted, true);
    recover(); await stopping;
    const notices = m.notices.length;
    await pause(25);
    assert.equal(attempts, 2);
    assert.equal(m.closed, 2);
    assert.equal(m.notices.length, notices, "a cancelled reconnect never announces its stale URL");
    assert.equal(m.statuses.at(-1), undefined);
    assert.deepEqual(m.widgets, []);
    assert.equal(m.subscriptions.size, 0);
  } finally { recover(); await m.stop(); }
});

test("session replacement invalidates a pending recovery and never forwards the old queue", async () => {
  let attempts = 0;
  let recover!: () => void;
  const pending = new Promise<void>((done) => { recover = done; });
  const m = mockPi({ heartbeatMs: 5, connect: async () => {
    const attempt = ++attempts;
    if (attempt === 2) await pending;
    return { ...m.connection, heartbeat: async () => { if (attempt === 1) throw new Error("offline"); } };
  } });
  try {
    await m.start(); await until(() => attempts === 2);
    m.emit(event(1));
    const cwd = join(tmpdir(), "replacement-workspace");
    const replacing = m.start({ ...m.context, cwd });
    recover(); await replacing;
    m.emit(event(2, workspaceHash(cwd)));
    await until(() => m.published.length === 1);
    assert.deepEqual(m.published[0], [event(2, workspaceHash(cwd))]);
    assert.equal(attempts, 3);
    assert.equal(m.closed, 2, "both obsolete clients must close before the new session attaches");
  } finally { recover(); await m.stop(); }
});

test("headless automatic recovery announces the new connection on stderr only", async () => {
  let attempts = 0;
  const written: string[] = [], errors: string[] = [];
  const m = mockPi({ connect: async () => {
    if (++attempts === 1) throw new Error("offline");
    return m.connection;
  } });
  const stdout = process.stdout.write, stderr = process.stderr.write;
  process.stdout.write = ((chunk: string | Uint8Array) => { if (typeof chunk !== "string") return stdout.call(process.stdout, chunk); written.push(chunk); return true; }) as typeof stdout;
  process.stderr.write = ((chunk: string | Uint8Array) => { if (typeof chunk !== "string") return stderr.call(process.stderr, chunk); errors.push(chunk); return true; }) as typeof stderr;
  try {
    await m.start({ ...m.context, hasUI: false });
    await until(() => errors.some((text) => text.startsWith("flow dashboard at ")));
    assert.deepEqual(written, []);
    assert.equal(attempts, 2);
  } finally { process.stdout.write = stdout; process.stderr.write = stderr; await m.stop(); }
});

test("dashboard never collides with pi-persona commands", () => {
  const m = mockPi();
  const roots = [process.env.PI_PERSONA_REPO, fileURLToPath(new URL("../../pi-persona/", import.meta.url))];
  const host = roots.map((root) => root && join(root, "src", "extension.ts")).find((candidate) => candidate && existsSync(candidate));
  if (!host) return;
  const taken = new Set([...readFileSync(host, "utf8").matchAll(/registerCommand\("([a-z-]+)"/g)].map((match) => match[1]!));
  assert.deepEqual([...m.commands.keys()].filter((name) => taken.has(name)), []);
});
test("manual browser launch selects the caller's workspace on the shared origin", () => {
  const workspace = workspaceHash(join(tmpdir(), "current project"));
  const launched = browserLaunch("linux", url, workspace);
  const target = new URL(launched.args[0]!);
  assert.equal(target.origin, new URL(url).origin);
  assert.equal(target.searchParams.get("workspace"), workspace);
  assert.equal(target.searchParams.get("token"), "Ab12");
  assert.doesNotMatch(target.href, /current.project/);
});

test("browser launch never reparses URL through cmd.exe", () => {
  const target = `${url}&x=1`;
  assert.deepEqual(browserLaunch("win32", target), { cmd: "rundll32", args: ["url.dll,FileProtocolHandler", target] });
  assert.equal(browserLaunch("darwin", target).cmd, "open");
  assert.equal(browserLaunch("linux", target).cmd, "xdg-open");
});
