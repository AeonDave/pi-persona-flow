import type { UsageSort, UsageTotals } from "./report";

export const count = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });

export function usd(cost: number) {
  return cost > 0 && cost < .0001 ? "<$0.0001" : `$${cost.toFixed(4)}`;
}

export function price({ priced, cost, samples }: UsageTotals) {
  if (!priced) return "Not reported";
  return priced < samples ? `${usd(cost)} · partial` : usd(cost);
}

/** When the samples were observed. Several observers can interleave, so order proves nothing. */
export function period(times: readonly number[]) {
  if (!times.length) return;
  let first = times[0]!, last = first;
  for (const ts of times) { first = Math.min(first, ts); last = Math.max(last, ts); }
  const day = new Date(first).toDateString() !== new Date(last).toDateString();
  const show = (ts: number) => new Date(ts).toLocaleString([], { ...(day ? { dateStyle: "short" } : {}), timeStyle: "short" });
  return show(first) === show(last) ? show(first) : `${show(first)} – ${show(last)}`;
}

/** A rate needs fewer digits than an amount, but never rounds a positive one to zero. */
export function rate(perMillion: number) {
  return perMillion < .01 ? "<$0.01" : `$${perMillion.toFixed(2)}`;
}

export function coverage({ priced, samples }: UsageTotals) {
  return `USD reported for ${count.format(priced)} of ${count.format(samples)} ${samples === 1 ? "sample" : "samples"}`;
}

export function percentLabel(ratio: number) {
  if (ratio > 0 && ratio < .0005) return "<0.1%";
  if (ratio < 1 && ratio >= .9995) return ">99.9%";
  return percent.format(ratio);
}

export function share(row: UsageTotals, all: UsageTotals, sort: UsageSort) {
  // A missing price is not a zero share, and missing counts need no percentage.
  if (sort === "missing" || (sort === "cost" && !row.priced) || !all[sort]) return;
  const ratio = row[sort] / all[sort];
  return { ratio, label: percentLabel(ratio) };
}
