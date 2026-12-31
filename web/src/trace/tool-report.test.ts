import { describe, expect, it } from "vitest";
import type { TelemetryEvent } from "../../../shared/protocol";
import { createGraphState, reduceTelemetry, type GraphState } from "../../../src/reducer";
import { traceRows } from "../observations";
import { buildToolReport, compareTools, sortTools } from "./tool-report";

type At = { producerId?: string; sessionId?: string; seq?: number };
type Step = [type: string, payload: object, at?: At];

/** Sequences are contiguous per stream unless a step states its own; wall clocks run backwards. */
function record(...steps: Step[]): GraphState {
  const seqs = new Map<string, number>();
  return steps.reduce((graph, [type, payload, { producerId = "p", sessionId = "a", seq } = {}], index) => {
    const stream = JSON.stringify([producerId, sessionId]);
    const next = seq ?? (seqs.get(stream) ?? 0) + 1;
    seqs.set(stream, next);
    return reduceTelemetry(graph, { version: 2, id: `e${index}`, producerId, producerVersion: "1", sessionId,
      workspaceId: "0123456789abcdef01234567", ts: 100_000 - index * 999, seq: next, type, payload } as TelemetryEvent);
  }, createGraphState());
}

const add = (id = "w", status = "running", at?: At): Step => ["agent.added", { id, label: "Owl", kind: "subagent", status }, at];
const start = (callId: string, name = "read", agentId = "w", at?: At): Step =>
  ["tool.started", { callId, name, agentId, status: "running" }, at];
const finish = (callId: string, extra: object = {}, name = "read", agentId = "w", at?: At): Step =>
  ["tool.finished", { callId, name, agentId, status: "done", ...extra }, at];
const call = (callId: string, extra: object = {}): Step[] => [start(callId), finish(callId, extra)];

const report = (graph: GraphState) => buildToolReport(graph, traceRows(graph));
const callId = (key: string) => key.split("::").at(-1)!;
const grouped = (graph: GraphState) => report(graph).groups.map(group => group.rows.map(row => callId(row.entity.key)));

const fiveOutcomes: Step[] = [
  add(),
  ...call("1", { status: "failed", durationMs: 10 }),
  ...call("2", { status: "failed" }),
  ...call("3", { durationMs: 0 }),
  ...call("4", { durationMs: 20 }),
  ...call("5"),
  start("6"),
];

describe("tool report statistics", () => {
  it("counts 2 failures out of 5 outcomes and keeps the running call apart", () => {
    expect(report(record(...fiveOutcomes)).stats)
      .toEqual({ total: 6, failed: 2, done: 3, running: 1, unknown: 0, measured: 3, averageMs: 10 });
  });

  it("counts an interrupted call as unknown, never as a failure or a measurement", () => {
    const graph = record(...fiveOutcomes, ["instance.stopped", { reason: "exit" }]);
    expect(report(graph).stats)
      .toEqual({ total: 6, failed: 2, done: 3, running: 0, unknown: 1, measured: 3, averageMs: 10 });
  });

  it("averages only explicit, finite, non-negative durations and never subtracts timestamps", () => {
    const invalid = [-1, Number.NaN, Number.POSITIVE_INFINITY, "5", undefined]
      .flatMap((durationMs, index) => call(`bad-${index}`, { durationMs }));
    const none = report(record(add(), ...invalid)).stats;
    expect(none).toMatchObject({ total: 5, done: 5, measured: 0 });
    expect(none).not.toHaveProperty("averageMs");
    expect(report(record(add(), ...invalid, ...call("zero", { durationMs: 0 }))).stats)
      .toMatchObject({ total: 6, measured: 1, averageMs: 0 });
  });

  it("reads outcomes from the row's explicit tool.finished event, not from the folded status", () => {
    const graph = record(start("1"), ["tool.started", { callId: "2", name: "read", agentId: "w", status: "pending" }],
      finish("3", { status: "cancelled", durationMs: 7 }));
    expect(report(graph).stats).toEqual({ total: 3, failed: 0, done: 0, running: 2, unknown: 1, measured: 0 });
    const folded = { ...graph, tools: Object.fromEntries(Object.entries(graph.tools).map(([key, tool]) => [key, { ...tool, status: "failed" }])) };
    expect(report(folded).stats).toMatchObject({ failed: 0, running: 0, unknown: 3 });
  });
});

describe("tool report groups", () => {
  it("orders groups by their first row, keeps singles and every tool row once, and drops agents", () => {
    const graph = record(add(), ...call("1"), start("2", "edit"), ["x.custom", {}], ...call("3"),
      start("4", "read", "supervisor"), ["agent.updated", { id: "w", patch: { status: "waiting" } }]);
    const rows = traceRows(graph);
    expect(rows.some(row => row.entity.type === "agent")).toBe(true);
    const result = buildToolReport(graph, rows);
    expect(grouped(graph)).toEqual([["4"], ["3", "1"], ["2"]]);
    expect(result.groups.flatMap(group => group.rows)).toHaveLength(4);
    expect(new Set(result.groups.flatMap(group => group.rows))).toEqual(new Set(rows.filter(row => row.entity.type === "tool")));
    expect(new Set(result.groups.map(group => group.key)).size).toBe(3);
    expect(result.stats.total).toBe(4);
  });

  it("reports only the supplied rows and keeps the run's group key stable", () => {
    const graph = record(add(), ...call("1"), ...call("2"), start("3", "edit"));
    const all = report(graph);
    const subset = buildToolReport(graph, traceRows(graph).filter(row => callId(row.entity.key) === "1"));
    expect(subset.stats).toMatchObject({ total: 1, done: 1, running: 0 });
    expect(subset.groups).toHaveLength(1);
    expect(subset.groups[0]!.key).toBe(all.groups.find(group => group.rows.length === 2)!.key);
    expect(buildToolReport(graph, [])).toEqual({ stats: { total: 0, failed: 0, done: 0, running: 0, unknown: 0, measured: 0 }, groups: [], tools: [] });
  });

  it("leaves calls without a retained start or a proven run single", () => {
    expect(grouped(record(add(), finish("1"), finish("2")))).toEqual([["2"], ["1"]]);
    expect(grouped(record(start("1"), start("2"), add(), start("3")))).toEqual([["3"], ["2"], ["1"]]);
    expect(grouped(record(add("w", "done"), start("1"), start("2")))).toEqual([["2"], ["1"]]);
    const graph = record(add(), ...call("1"), ...call("2"));
    expect(grouped({ ...graph, events: graph.events.slice(1) })).toEqual([["2"], ["1"]]);
  });

  const invalidations: [string, Step][] = [
    ["agent.removed", ["agent.removed", { id: "w" }]],
    ["a terminal update", ["agent.updated", { id: "w", patch: { status: "done" } }]],
    ["a terminal re-add", add("w", "failed")],
    ["agent.cleared", ["agent.cleared", {}]],
    ["instance.stopped", ["instance.stopped", { reason: "exit" }]],
    ["instance.started", ["instance.started", { displayName: "North", status: "active" }]],
    ["a sequence gap", ["x.custom", {}, { seq: 50 }]],
  ];
  it.each(invalidations)("ends the run on %s until a new agent.added", (_name, boundary) => {
    const before = record(add(), start("1"), start("2"), boundary, start("3"), start("4"));
    expect(grouped(before)).toEqual([["4"], ["3"], ["2", "1"]]);
    const after = record(add(), start("1"), start("2"), boundary, add(), start("3"), start("4"));
    expect(grouped(after)).toEqual([["4", "3"], ["2", "1"]]);
    expect(new Set(report(after).groups.map(group => group.key)).size).toBe(2);
  });

  it("starts a new run when the same worker id is added again", () => {
    expect(grouped(record(add(), start("1"), start("2"), add(), start("3"), start("4")))).toEqual([["4", "3"], ["2", "1"]]);
  });

  it("never moves an earlier run's late outcome into the new run", () => {
    const graph = record(add(), start("1"), start("2"), add(), start("3"), start("4"), finish("1"));
    expect(grouped(graph)).toEqual([["1"], ["4", "3"], ["2"]]);
  });

  it("treats a result after a lost start as unproven", () => {
    const graph = record(add(), ...call("1"), ...call("2"), add("w", "running", { seq: 20 }),
      ...call("3"), finish("1"));
    expect(grouped(graph)).toEqual([["1"], ["3"], ["2"]]);
  });

  it("keeps a completed prior invocation when a callId is reused, without counting duplicate finishes", () => {
    const graph = record(add(), ...call("1", { status: "failed", durationMs: 10 }), finish("1", { status: "failed", durationMs: 10 }),
      add(), ...call("1", { durationMs: 30 }));
    expect(report(graph).stats).toMatchObject({ failed: 1, done: 1, measured: 2, averageMs: 20 });
    expect(grouped(graph)).toEqual([["1"], ["1"]]);
    expect(grouped(record(add(), ...call("1"), add(), ...call("2"), ...call("1")))).toEqual([["1", "2"], ["1"]]);
  });

  it("keeps overlapping call IDs out of later groups, even after an ambiguous result", () => {
    const graph = record(add(), start("x"), add(), start("x"), finish("x"), add(), start("x"), ...call("y"), finish("x", {status: "failed"}));
    expect(report(graph).groups.every(group => group.rows.length === 1)).toBe(true);
    expect(grouped(record(add(), start("1"), add(), ...call("2"), ...call("1")))).toEqual([["1"], ["2"]]);
  });

  it("does not group a result whose name or owner contradicts its start", () => {
    const graph = record(add(), add("v"), ...call("1"), start("2"), finish("2", {}, "edit"), start("3"), finish("3", {}, "read", "v"));
    expect(grouped(graph)).toEqual([["3"], ["2"], ["1"]]);
    expect(graph.tools["p::a::3"]?.agentKey).toBe("p::a::v");
    expect(traceRows(graph).find(row => row.entity.key === "p::a::3")?.start).toBeUndefined();
  });

  it("separates producers, sessions, workers and tool names despite colliding ids and labels", () => {
    const streams: At[] = [
      { producerId: "p", sessionId: "a::b" }, { producerId: "p::a", sessionId: "b" },
      { producerId: "p", sessionId: "s" }, { producerId: "q", sessionId: "s" }, { producerId: "p", sessionId: "t" },
    ];
    const graph = record(...streams.flatMap(at => [add("w", "running", at), start("1", "read", "w", at), start("2", "read", "w", at)]),
      add("v", "running", streams[2]), start("3", "read", "v", streams[2]), start("4", "edit", "w", streams[2]));
    const { groups } = report(graph);
    expect(groups.map(group => group.rows.length)).toEqual([1, 1, 2, 2, 2, 2, 2]);
    expect(new Set(groups.map(group => group.key)).size).toBe(7);
    for (const group of groups) expect(new Set(group.rows.map(row => `${row.owner}|${row.label}|${row.entity.key.slice(0, row.entity.key.lastIndexOf("::"))}`)).size).toBe(1);
  });

  it("keeps a run alive while another stream has a gap or ends", () => {
    const other: At = { sessionId: "b" };
    const graph = record(add(), start("1"), add("w", "running", other), ["x.custom", {}, { ...other, seq: 9 }],
      ["instance.stopped", { reason: "exit" }, other], start("2"));
    expect(grouped(graph)).toEqual([["2", "1"]]);
  });
});

/** A tool as `compareTools` and `sortTools` see it, without a log behind it. */
function tool(name: string, failed: number, done: number, ...durations: number[]) {
  const averageMs = durations.reduce((mean, value, index) => mean + (value - mean) / (index + 1), 0);
  return { name, stats: { total: failed + done, failed, done, running: 0, unknown: 0, measured: durations.length,
    ...(durations.length ? { averageMs, longestMs: Math.max(...durations) } : {}) } };
}

describe("per-tool statistics", () => {
  it("applies the aggregate rules per tool in the same report and keeps the longest explicit duration", () => {
    const graph = record(add(), ...call("1", { status: "failed", durationMs: 40 }), ...call("2", { durationMs: 10 }),
      ...call("3", { durationMs: -5 }), ...call("4", { durationMs: Number.POSITIVE_INFINITY }),
      start("5", "edit"), finish("5", { status: "cancelled", durationMs: 900 }, "edit"), start("6", "edit"), start("7", "grep"),
      finish("7", { durationMs: 0 }, "grep"));
    const { tools, stats } = report(graph);
    expect(Object.fromEntries(tools.map(entry => [entry.name, entry.stats]))).toEqual({
      read: { total: 4, failed: 1, done: 3, running: 0, unknown: 0, measured: 2, averageMs: 25, longestMs: 40 },
      edit: { total: 2, failed: 0, done: 0, running: 1, unknown: 1, measured: 0 },
      grep: { total: 1, failed: 0, done: 1, running: 0, unknown: 0, measured: 1, averageMs: 0, longestMs: 0 },
    });
    expect(stats).not.toHaveProperty("longestMs");
    expect(stats).toMatchObject({ total: 7, failed: 1, done: 4, measured: 3 });
  });
});

describe("tool comparison", () => {
  it("names the highest failure rate and the slowest mean with their denominators", () => {
    expect(compareTools([tool("bash", 3, 7, 100, 100, 100), tool("read", 1, 9, 10, 10, 10), tool("grep", 0, 12, 2100, 2100, 2100)])).toEqual([
      { kind: "failures", name: "bash", failed: 3, known: 10 },
      { kind: "slowest", name: "grep", averageMs: 2100, measured: 3 },
    ]);
  });

  it("requires five known outcomes and a failure before ranking failure rates", () => {
    expect(compareTools([tool("bash", 4, 0), tool("read", 1, 4)])).toEqual([{ kind: "failures", name: "read", failed: 1, known: 5 }]);
    expect(compareTools([tool("bash", 4, 0)])).toEqual([]);
    expect(compareTools([tool("bash", 0, 9), tool("read", 0, 7)])).toEqual([]);
  });

  it("says nothing about a tied first place, comparing rates exactly and means despite rounding", () => {
    expect(compareTools([tool("bash", 1, 4), tool("read", 2, 8)])).toEqual([]);
    expect(compareTools([tool("bash", 1, 4), tool("read", 2, 8), tool("edit", 3, 2)])).toEqual([{ kind: "failures", name: "edit", failed: 3, known: 5 }]);
    // The same three durations in another order: the running means differ only in the last bit.
    const first = tool("bash", 0, 3, 1, 1, 3), second = tool("read", 0, 3, 3, 1, 1);
    expect(first.stats.averageMs).not.toBe(second.stats.averageMs);
    expect(compareTools([first, second])).toEqual([]);
    expect(compareTools([second, first, tool("edit", 0, 3, 1, 1, 1)])).toEqual([]);
  });

  it("requires three measurements in at least two tools before naming the slowest", () => {
    expect(compareTools([tool("bash", 0, 3, 5000, 5000, 5000)])).toEqual([]);
    expect(compareTools([tool("bash", 0, 3, 5000, 5000, 5000), tool("read", 0, 2, 1, 1)])).toEqual([]);
    expect(compareTools([tool("bash", 0, 3, 5, 5, 5), tool("read", 0, 2, 9000, 9000), tool("edit", 0, 3, 1, 1, 1)]))
      .toEqual([{ kind: "slowest", name: "bash", averageMs: 5, measured: 3 }]);
  });

  it("sorts by calls, failure rate or mean duration, always leaving missing evidence last", () => {
    const tools = [tool("none", 0, 0), tool("calm", 0, 9, 50), tool("flaky", 2, 2), tool("slow", 1, 9, 900, 900)];
    const before = tools.map(entry => entry.name);
    const names = (by: "calls" | "failures" | "duration") => sortTools(tools, by).map(entry => entry.name);
    expect(names("calls")).toEqual(["slow", "calm", "flaky", "none"]);
    expect(names("failures")).toEqual(["flaky", "slow", "calm", "none"]);
    expect(names("duration")).toEqual(["slow", "calm", "flaky", "none"]);
    expect(tools.map(entry => entry.name)).toEqual(before);
  });
});
