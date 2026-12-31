import type { UsageObservation } from "../../../shared/protocol";
import { aggregateUsage } from "../observations";
import type { UsageTotals } from "./report";

/** Share of everything sent as input that was served from cache. Not a request hit rate. */
export function cachedInput({ input, cacheRead, cacheWrite }: Pick<UsageTotals, "input" | "cacheRead" | "cacheWrite">) {
  const sent = input + cacheRead + cacheWrite;
  return sent ? cacheRead / sent : undefined;
}

/** What a million tokens cost on average, over samples that report an amount only.
 * Undefined for a zero total: a missing model rate reads exactly like a free model. */
export function ratePerMillion(samples: readonly UsageObservation[]) {
  const { cost, tokens } = aggregateUsage(samples.filter(sample => sample.costUsd !== undefined));
  return cost && tokens ? cost / tokens * 1_000_000 : undefined;
}
