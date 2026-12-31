import type { UsageObservation } from "../../../shared/protocol";
import { aggregateUsage } from "../observations";
import { count } from "./format";

export const PAGE_SIZE = 24;
export const metrics = { tokens: "Tokens", prompt: "Prompt size", cacheRead: "Cache read", cost: "Reported USD" } as const;
export type Metric = keyof typeof metrics;

/** Undefined means that the sample has no such value; it is never a zero. */
export function metricValue(sample: UsageObservation, metric: Metric): number | undefined {
  if (metric === "cost") return sample.costUsd;
  // One response has one prompt. A tool result or summary can add up several requests.
  if (metric === "prompt") return sample.source === "assistant" ? sample.input + sample.cacheRead + sample.cacheWrite : undefined;
  return metric === "cacheRead" ? sample.cacheRead : aggregateUsage([sample]).tokens;
}

const usd = new Intl.NumberFormat("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 20 });

export function exactUsd(amount: number) {
  // 15 significant digits drop binary noise. Below 20 decimals a positive amount would print as zero.
  return `$${amount > 0 && amount < 1e-20 ? amount : usd.format(Number(amount.toPrecision(15)))}`;
}

export function describeValue(value: number | undefined, metric: Metric) {
  if (value === undefined) return metric === "prompt" ? "not a single prompt" : "USD not reported";
  if (metric === "cost") return `${exactUsd(value)} reported`;
  return `${count.format(value)} ${metric === "cacheRead" ? "cache read tokens" : metric === "prompt" ? "prompt tokens" : "tokens"}`;
}

/** The page's scale in words, with what the bars leave out. */
export function describeScale(values: readonly (number | undefined)[], metric: Metric) {
  const known = values.filter(value => value !== undefined);
  const left = values.length - known.length;
  const max = Math.max(0, ...known);
  if (metric === "cost") return !known.length ? "No USD reported" : `Max ${exactUsd(max)}${left ? ` · ${left} not reported` : ""}`;
  return `Max ${count.format(max)}${left ? ` · ${left} not a single prompt` : ""}`;
}

/** Bounds of the page finishing at `end`, kept full whenever there are enough samples. */
export function pageBounds(length: number, end: number) {
  const stop = Math.min(length, Math.max(end, PAGE_SIZE));
  return { start: Math.max(0, stop - PAGE_SIZE), end: stop };
}
