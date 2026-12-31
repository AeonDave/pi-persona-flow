import { describe, expect, it } from "vitest";
import type { UsageObservation } from "../../../shared/protocol";
import { counters } from "../observations";
import { buildUsageReport, type UsageGroup, type UsageSort } from "./report";

function sample(piSessionId: string, values: Partial<UsageObservation> = {}): UsageObservation {
  return { piSessionId, source: "assistant", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...values };
}
const ids = (samples: readonly UsageObservation[], sort: UsageSort, group: UsageGroup = "session") =>
  buildUsageReport(samples, group, sort).rows.map(row => row.id);
const none = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, cost: 0, priced: 0, samples: 0 };

describe("usage report", () => {
  it("reconciles Atlas and Orion by session and by source without mutating the samples", () => {
    const samples = Object.freeze([
      sample("Orion", { input: 14000, output: 6000, costUsd: 0.3 }),
      sample("Atlas", { input: 5000, output: 2000, cacheRead: 80000, cacheWrite: 3000, costUsd: 0.08 }),
      sample("Atlas", { source: "toolResult", input: 2000, output: 1000, cacheRead: 6000, cacheWrite: 1000 }),
    ].map(value => Object.freeze(value)));
    const before = structuredClone(samples);
    const sessions = buildUsageReport(samples, "session", "tokens");
    expect(sessions.totals).toMatchObject({ input: 21000, output: 9000, cacheRead: 86000, cacheWrite: 4000, tokens: 120000, priced: 2, samples: 3 });
    expect(sessions.totals.cost).toBeCloseTo(0.38, 10);
    expect(sessions.rows.map(({ id, totals }) => ({ id, totals }))).toEqual([
      { id: "Atlas", totals: { input: 7000, output: 3000, cacheRead: 86000, cacheWrite: 4000, tokens: 100000, cost: 0.08, priced: 1, samples: 2 } },
      { id: "Orion", totals: { input: 14000, output: 6000, cacheRead: 0, cacheWrite: 0, tokens: 20000, cost: 0.3, priced: 1, samples: 1 } },
    ]);
    expect(ids(samples, "cost")).toEqual(["Orion", "Atlas"]);
    expect(ids(samples, "missing")).toEqual(["Atlas", "Orion"]);

    const sources = buildUsageReport(samples, "source", "tokens");
    expect(sources.totals).toEqual(sessions.totals);
    expect(sources.rows.map(({ id, totals }) => [id, totals.tokens, totals.priced, totals.samples]))
      .toEqual([["assistant", 110000, 2, 2], ["toolResult", 10000, 0, 1]]);

    for (const { rows, totals } of [sessions, sources]) {
      for (const key of [...counters, "tokens", "priced", "samples"] as const) {
        expect(rows.reduce((sum, row) => sum + row.totals[key], 0)).toBe(totals[key]);
      }
      expect(rows.reduce((sum, row) => sum + row.totals.cost, 0)).toBeCloseTo(totals.cost, 10);
    }
    expect(samples).toEqual(before);
  });

  it("distinguishes no sample, no amount, a reported zero and a partial amount", () => {
    expect(buildUsageReport([], "session", "cost")).toEqual({ totals: none, rows: [] });
    const report = buildUsageReport([sample("missing"), sample("zero", { costUsd: 0 }),
      sample("partial", { costUsd: 0 }), sample("partial")], "session", "cost");
    expect(report.rows.map(({ id, totals }) => [id, totals.cost, totals.priced, totals.samples]))
      .toEqual([["partial", 0, 1, 2], ["zero", 0, 1, 1], ["missing", 0, 0, 1]]);
  });

  it("sorts descending by tokens, reported USD or missing amounts", () => {
    const samples = [
      sample("a-unpriced", { input: 1 }),
      sample("b-zero", { input: 2, costUsd: 0 }),
      sample("c-tiny", { input: 3, costUsd: 0.000001 }), sample("c-tiny"), sample("c-tiny"),
      sample("d-big", { input: 4, costUsd: 2 }),
      sample("e-unpriced", { input: 5 }), sample("e-unpriced"), sample("e-unpriced"),
    ];
    expect(ids(samples, "tokens")).toEqual(["e-unpriced", "d-big", "c-tiny", "b-zero", "a-unpriced"]);
    expect(ids(samples, "cost")).toEqual(["d-big", "c-tiny", "b-zero", "a-unpriced", "e-unpriced"]);
    expect(ids(samples, "missing")).toEqual(["e-unpriced", "c-tiny", "a-unpriced", "b-zero", "d-big"]);
    expect(ids([sample("x"), sample("x", { source: "toolResult", costUsd: 0 })], "cost", "source"))
      .toEqual(["toolResult", "assistant"]);
  });

  it("breaks ties by code-unit id order, independently of input order and locale", () => {
    for (const costUsd of [undefined, 1]) {
      const tied = ["b", "a", "B"].map(id => sample(id, { costUsd }));
      for (const sort of ["tokens", "cost", "missing"] as const) {
        expect(ids(tied, sort)).toEqual(["B", "a", "b"]);
        expect(ids([...tied].reverse(), sort)).toEqual(["B", "a", "b"]);
      }
    }
  });

  it("groups assistant routes by provider, model and basis and keeps the rest unattributed by source", () => {
    const route = { provider: "openrouter", model: "vendor/nova", basis: "response" } as const;
    const samples = Object.freeze([
      sample("a", { route, input: 10, output: 5, reasoning: 4, costUsd: 0.1, costSource: "provider" }),
      sample("b", { route: { ...route }, input: 20, costUsd: 0.2, costSource: "catalog" }),
      sample("a", { route: { ...route, basis: "request" }, input: 9 }),
      sample("legacy", { input: 8 }),
      sample("a", { source: "toolResult", route, input: 7, costUsd: 0.4 }),
      sample("a", { source: "compaction", input: 6 }),
      sample("a", { source: "branchSummary", route, input: 5 }),
    ]);
    const report = buildUsageReport(samples, "model", "tokens");
    expect(report.rows.map(({ label, hint, totals }) => [label, hint, totals.tokens, totals.samples])).toEqual([
      ["openrouter / vendor/nova", "Model named in the response", 35, 2],
      ["openrouter / vendor/nova", "Requested model", 9, 1],
      ["Assistant", "Not attributed to a model", 8, 1],
      ["Tool results", "Not attributed to a model", 7, 1],
      ["Compaction", "Not attributed to a model", 6, 1],
      ["Branch summaries", "Not attributed to a model", 5, 1],
    ]);
    expect(report.totals).toEqual(buildUsageReport(samples, "session", "tokens").totals);
    for (const key of [...counters, "tokens", "priced", "samples"] as const) {
      expect(report.rows.reduce((sum, row) => sum + row.totals[key], 0)).toBe(report.totals[key]);
    }
    expect(report.rows.reduce((sum, row) => sum + row.totals.cost, 0)).toBeCloseTo(report.totals.cost, 10);
    expect(buildUsageReport(samples, "model", "cost").rows.map(row => row.label).slice(0, 2))
      .toEqual(["Tool results", "openrouter / vendor/nova"]);
  });

  it("keys models without separator collisions, independently of input order", () => {
    const routed = (provider: string, model: string) =>
      sample("s", { route: { provider, model, basis: "response" } });
    const samples = [routed("a/b", "c"), routed("a", "b/c"), routed("a\",\"b", "c"), routed("a", "b\",\"c"),
      routed("a / b", "c"), routed("a", "b / c"), routed("assistant", "assistant"), sample("s")];
    const first = ids(samples, "tokens", "model");
    expect(new Set(first).size).toBe(samples.length);
    expect(ids([...samples].reverse(), "tokens", "model")).toEqual(first);
  });

  it("separates amounts by price origin, keeping a reported zero apart from a missing amount", () => {
    const samples = [
      sample("s", { input: 1, costUsd: 0.5, costSource: "provider" }),
      sample("s", { input: 2, costUsd: 0.25, costSource: "provider" }),
      sample("s", { input: 4, costUsd: 0, costSource: "catalog" }),
      sample("s", { input: 5, source: "toolResult", costUsd: 2 }),
      sample("s", { input: 6, costSource: "provider" }),
      sample("s", { input: 7, source: "compaction" }),
    ];
    const report = buildUsageReport(samples, "price", "cost");
    expect(report.rows.map(({ id, label, totals }) => [id, label, totals.cost, totals.priced, totals.samples])).toEqual([
      ["unknown", "Unknown price origin", 2, 1, 1],
      ["provider", "Provider-reported", 0.75, 2, 2],
      ["catalog", "Catalog-priced", 0, 1, 1],
      ["missing", "No USD amount", 0, 0, 2],
    ]);
    expect(report.rows.every(row => !("hint" in row))).toBe(true);
    expect(ids(samples, "tokens", "price")).toEqual(["missing", "unknown", "catalog", "provider"]);
    expect(ids(samples, "missing", "price")).toEqual(["missing", "catalog", "provider", "unknown"]);
    expect(report.totals).toMatchObject({ tokens: 25, cost: 2.75, priced: 4, samples: 6 });
  });

  it("attributes only a receipt's run, keeps batches whole and never adds a child to its parent", () => {
    const tool = (values: Partial<UsageObservation>) => sample("a", { source: "toolResult", input: 10, costUsd: 0.5, ...values });
    const run = (runId: string, via: "intercom" | "delegate" = "intercom") => ({ receipt: { kind: "run", via, runId } as const });
    const samples = [
      sample("a", { input: 100, costUsd: 0.1 }), sample("a", { source: "compaction", input: 5 }),
      tool(run("run-1")), tool({ ...run("run-1"), piSessionId: "b" }), tool({ ...run("run-2", "delegate"), costUsd: 0.2 }), tool(run("run-2")),
      tool({ receipt: { kind: "aggregate", via: "delegate" }, input: 40 }), tool({ receipt: { kind: "aggregate", via: "flow" }, input: 30 }),
      tool({ input: 1 }),
    ];
    const report = buildUsageReport(samples, "run", "tokens");
    expect(report.rows.map(({ label, hint, run, totals }) => [label, hint, run?.piSessionId, totals.tokens, totals.samples])).toEqual([
      ["Pi's own responses", "Not delegated; includes summaries", undefined, 105, 2],
      ["delegate totals", "May cover several runs; not divided", undefined, 40, 1],
      ["flow totals", "May cover several runs; not divided", undefined, 30, 1],
      ["run-2", "Collected with delegate", "a", 20, 2],
      ["run-1", "Collected with intercom", "a", 10, 1],
      ["run-1", "Collected with intercom", "b", 10, 1],
      ["Other tool results", "No run identity reported", undefined, 1, 1],
    ]);
    expect(report.totals).toEqual(buildUsageReport(samples, "session", "tokens").totals);
    expect(report.rows.reduce((sum, row) => sum + row.totals.cost, 0)).toBeCloseTo(report.totals.cost, 10);
    expect(report.rows.flatMap(row => row.samples)).toHaveLength(samples.length);
  });

  it("does not add reasoning to any counter and leaves only session rows unlabelled", () => {
    const plain = [sample("s", { input: 3, output: 10 })];
    const reasoned = [sample("s", { input: 3, output: 10, reasoning: 7 })];
    for (const group of ["session", "source", "model", "price", "run"] as const) {
      const totals = (samples: UsageObservation[]) => buildUsageReport(samples, group, "tokens").rows.map(row => [row.id, row.totals]);
      expect(totals(reasoned)).toEqual(totals(plain));
    }
    expect(buildUsageReport(reasoned, "session", "tokens").totals).toEqual({ ...none, input: 3, output: 10, tokens: 13, samples: 1 });
    expect(buildUsageReport(reasoned, "session", "tokens").rows[0]!.label).toBeUndefined();
    expect(buildUsageReport(reasoned, "source", "tokens").rows[0]!.label).toBe("Assistant");
  });

  it("returns every session beyond the first thirty", () => {
    const samples = Array.from({ length: 35 }, (_, index) => sample(`s${String(index).padStart(2, "0")}`, { input: index }));
    const report = buildUsageReport(samples, "session", "tokens");
    expect(report.rows.map(row => row.id)).toEqual(samples.map(value => value.piSessionId).reverse());
    expect(report.totals).toMatchObject({ samples: 35, tokens: 595 });
  });
});
