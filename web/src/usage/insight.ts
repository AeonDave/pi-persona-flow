import { counters } from "../observations";
import type { UsageReport, UsageTotals } from "./report";
import { cachedInput, ratePerMillion } from "./efficiency";
import { percentLabel, rate, share } from "./format";

const explanations = {
  input: ["Uncached input accounts", "Input is not limited to user prompts."],
  output: ["Output accounts", "It can include reasoning as well as visible text."],
  cacheRead: ["Cache reads account", "Reused input can have a different price from new input."],
  cacheWrite: ["Cache writes account", "These tokens were stored for reuse, not read from cache."],
} as const;

// Only a strict majority merits a callout, with the denominator in the text.
export function explainTokens(totals: UsageTotals) {
  const part = counters.find(key => totals[key] > totals.tokens / 2);
  if (!part) return;
  const [subject, explanation] = explanations[part];
  return `${subject} for ${percentLabel(totals[part] / totals.tokens)} of observed tokens. ${explanation}`;
}

type Row = UsageReport["rows"][number];

// Compare only distinct leaders, independent of sorting and pagination. Avoid
// announcing a USD ranking for amounts indistinguishable at display precision.
export function compareSessions({ rows, totals }: UsageReport) {
  if (rows.length < 2 || !totals.tokens || !totals.cost) return;
  let volume = rows[0], amount: Row | undefined;
  let pricedRows = 0;
  for (const row of rows) {
    if (row.totals.tokens > volume.totals.tokens) volume = row;
    if (!row.totals.priced) continue;
    pricedRows++;
    if (!amount || row.totals.cost > amount.totals.cost) amount = row;
  }
  if (!amount || amount === volume || pricedRows < 2) return;
  for (const row of rows) {
    if (row !== volume && row.totals.tokens === volume.totals.tokens) return;
    if (row !== amount && row.totals.priced && amount.totals.cost - row.totals.cost < .0001) return;
  }
  const amountRate = ratePerMillion(amount.samples), volumeRate = ratePerMillion(volume.samples);
  const cached = cachedInput(volume.totals);
  return {
    volumeId: volume.id,
    amountId: amount.id,
    // Why fewer tokens can report more USD. Both rates cover priced samples only.
    rates: amountRate !== undefined && volumeRate !== undefined && amountRate > volumeRate
      ? { amount: rate(amountRate), volume: rate(volumeRate) } : undefined,
    cached: cached !== undefined && cached > .5 ? percentLabel(cached) : undefined,
    tokenShare: share(volume.totals, totals, "tokens")!.label,
    partial: totals.priced < totals.samples,
  };
}
