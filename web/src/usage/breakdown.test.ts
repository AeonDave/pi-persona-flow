import { describe, expect, it } from "vitest";
import type { UsageObservation } from "../../../shared/protocol";
import { usageBreakdown } from "./breakdown";

function sample(values: Partial<UsageObservation> = {}): UsageObservation {
  return { piSessionId: "s", source: "assistant", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...values };
}
const none = { reasoning: 0, reasoningSamples: 0, provider: 0, catalog: 0, unknown: 0, unpriced: 0, interrupted: 0, origins: [] };

describe("usage breakdown", () => {
  it("reports nothing for no samples", () => {
    expect(usageBreakdown([])).toEqual(none);
  });

  it("sums a mixed batch of assistant, tool, summary and legacy samples without mutating it", () => {
    const samples = Object.freeze([
      sample({ output: 100, reasoning: 40, costUsd: 0.1, costSource: "provider" }),
      sample({ output: 50, reasoning: 0, costUsd: 0.2, costSource: "provider", outcome: "error" }),
      sample({ output: 10, reasoning: 10, costUsd: 0.03, costSource: "catalog", outcome: "aborted" }),
      sample({ source: "toolResult", output: 20, costUsd: 0.5, outcome: "error" }),
      sample({ source: "compaction", output: 5, costSource: "catalog" }),
      sample({ source: "branchSummary", output: 5, costUsd: 0, costSource: "catalog" }),
      sample({ output: 8, costUsd: 0.004 }),
      sample({ output: 8 }),
    ].map(value => Object.freeze(value)));
    const before = structuredClone(samples);
    const result = usageBreakdown(samples);
    expect(result).toMatchObject({ reasoning: 50, reasoningSamples: 3, unpriced: 2, interrupted: 2 });
    expect(result.origins).toEqual(["provider", "catalog", "unknown"]);
    expect(result.provider).toBeCloseTo(0.3, 10);
    expect(result.catalog).toBeCloseTo(0.03, 10);
    expect(result.unknown).toBeCloseTo(0.504, 10);
    expect(Object.keys(result).sort()).toEqual(Object.keys(none).sort());
    expect(samples).toEqual(before);
  });

  it("distinguishes unreported reasoning and amounts from reported zeros", () => {
    expect(usageBreakdown([sample()])).toEqual({ ...none, unpriced: 1 });
    expect(usageBreakdown([sample({ reasoning: 0, costUsd: 0 })])).toEqual({ ...none, reasoningSamples: 1, origins: ["unknown"] });
  });
});
