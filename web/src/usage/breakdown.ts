import type { UsageObservation } from "../../../shared/protocol";
import { aggregateUsage } from "../observations";

export type PriceOrigin = "provider" | "catalog" | "unknown" | "missing";

/** A cost source without an amount prices nothing; an amount without a source stays unknown. */
export function priceOrigin({ costUsd, costSource }: UsageObservation): PriceOrigin {
  return costUsd === undefined ? "missing" : costSource ?? "unknown";
}

export type UsageBreakdown = ReturnType<typeof usageBreakdown>;

/** Reasoning is a share of tokens the counters already hold, so it stays outside the totals. */
export function usageBreakdown(samples: readonly UsageObservation[]) {
  const priced: Record<PriceOrigin, UsageObservation[]> = { provider: [], catalog: [], unknown: [], missing: [] };
  let reasoning = 0, reasoningSamples = 0, interrupted = 0;
  for (const sample of samples) {
    priced[priceOrigin(sample)].push(sample);
    if (sample.reasoning !== undefined) {
      reasoning += sample.reasoning;
      reasoningSamples++;
    }
    if (sample.source === "assistant" && sample.outcome !== undefined) interrupted++;
  }
  return {
    reasoning,
    reasoningSamples,
    provider: aggregateUsage(priced.provider).cost,
    catalog: aggregateUsage(priced.catalog).cost,
    unknown: aggregateUsage(priced.unknown).cost,
    /** Origins that hold a sample, so that a reported zero is still listed. */
    origins: (["provider", "catalog", "unknown"] as const).filter(origin => priced[origin].length),
    unpriced: priced.missing.length,
    interrupted,
  };
}
