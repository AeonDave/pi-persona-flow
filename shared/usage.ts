/** Private Flow v2 projection. No prompts, text, provider response IDs or result handles. */
export interface UsageRoute {
  provider: string;
  model: string;
  basis: "response" | "request";
}

export type RunReceipt =
  | { kind: "run"; via: "delegate" | "intercom"; runId: string }
  | { kind: "aggregate"; via: "delegate" | "flow" | "council" };

export interface UsageObservation {
  piSessionId: string;
  source: "assistant" | "toolResult" | "compaction" | "branchSummary";
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd?: number;
  /** Optional attribution; absent on legacy samples. Reasoning is already part of output. */
  reasoning?: number;
  costSource?: "provider" | "catalog";
  route?: UsageRoute;
  outcome?: "error" | "aborted";
  receipt?: RunReceipt;
}

const USAGE_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/;
const MAX_USAGE_COUNT = 1_000_000_000;
const MAX_USAGE_COST_USD = 1_000_000;

function isUsageCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_USAGE_COUNT;
}

export function isUsageCostUsd(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_USAGE_COST_USD;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

// Model IDs are namespaced ("accounts/fireworks/models/x", "@cf/meta/y", "z:free"),
// so judge their shape instead of listing vendors. Locations, URLs, ARNs, weight
// files and credential-shaped text stay out: a local server may report any of them.
const SEGMENT = /^[a-z0-9][a-z0-9._:+-]*$/i;
const NOT_A_NAME = /\.\.|:$|^arn:|\.(?:jsonl?|md|txt|env|log|pem|key|gguf|safetensors|bin|onnx)$/i;
const CREDENTIAL = /[a-z0-9]{32}|secret|password|credential|api[-_.]?key|authorization|bearer|(?:^|[/:._-])(?:sk|pk|gh[pousr]|github_pat|xox[baprs])[-_]|(?:^|\/)AKIA/i;

function identifier(value: unknown, maxSegments: number): value is string {
  if (typeof value !== "string" || value.length > 128 || CREDENTIAL.test(value)) return false;
  const segments = value.split("/");
  return segments.length <= maxSegments
    && segments.every(part => SEGMENT.test(maxSegments > 1 ? part.replace(/^[@~]/, "") : part) && !NOT_A_NAME.test(part));
}

function projectRoute(value: unknown): UsageRoute | undefined {
  const { provider, model, basis } = record(value) ?? {};
  if (!identifier(provider, 1) || !identifier(model, 4)) return;
  if (basis === "request" || basis === "response") return { provider, model, basis };
}

export function projectRunReceipt(value: unknown): RunReceipt | undefined {
  const { kind, via, runId } = record(value) ?? {};
  if (kind === "run" && (via === "delegate" || via === "intercom") &&
    typeof runId === "string" && /^run-[1-9a-z][0-9a-z]{0,9}$/.test(runId)) return { kind, via, runId };
  if (kind === "aggregate" && (via === "delegate" || via === "flow" || via === "council")) return { kind, via };
}

/** Keep sound counters even if a newer host provides an unusable optional dimension. */
export function projectUsageObservation(value: unknown): UsageObservation | undefined {
  const payload = record(value);
  if (!payload) return;
  const { piSessionId, source, input, output, cacheRead, cacheWrite, costUsd } = payload;
  if (typeof piSessionId !== "string" || !USAGE_SESSION_ID.test(piSessionId)
    || (source !== "assistant" && source !== "toolResult" && source !== "compaction" && source !== "branchSummary")
    || !isUsageCount(input) || !isUsageCount(output) || !isUsageCount(cacheRead) || !isUsageCount(cacheWrite)
    || (costUsd !== undefined && !isUsageCostUsd(costUsd))) return;
  const result: UsageObservation = { piSessionId, source, input, output, cacheRead, cacheWrite };
  if (costUsd !== undefined) result.costUsd = costUsd;
  if (source === "assistant") {
    const { reasoning, costSource, outcome } = payload;
    const route = projectRoute(payload.route);
    if (route) result.route = route;
    if (isUsageCount(reasoning) && reasoning <= output) result.reasoning = reasoning;
    if (costUsd !== undefined && (costSource === "provider" || costSource === "catalog")) result.costSource = costSource;
    if (outcome === "error" || outcome === "aborted") result.outcome = outcome;
  } else if (source === "toolResult") {
    const receipt = projectRunReceipt(payload.receipt);
    if (receipt) result.receipt = receipt;
  }
  return result;
}
