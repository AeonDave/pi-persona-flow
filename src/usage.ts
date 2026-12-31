import type { MessageEndEvent } from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import { FLOW_PRODUCER_ID, parseTelemetryEvent, TELEMETRY_VERSION, type TelemetryEvent } from "../shared/protocol.ts";
import { isUsageCostUsd } from "../shared/usage.ts";
import { jobObservation } from "./job.ts";
import { runReceipt } from "./receipt.ts";

type Emit = (event: TelemetryEvent) => void;
type Usage = NonNullable<Extract<MessageEndEvent["message"], { role: "assistant" }>["usage"]>;
type SummarySource = "compaction" | "branchSummary";

// Optional metadata can be supplied by other extensions. Do not execute getters
// or propagate an extension exception into Pi for an optional report field.
function field(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object") return;
  try { return Object.getOwnPropertyDescriptor(value, key)?.value; } catch { return; }
}

function assistantFields(message: unknown, usage: unknown) {
  const response = field(message, "responseModel");
  const providerCost = field(field(usage, "cost"), "totalFromProvider");
  return {
    route: { provider: field(message, "provider"), model: response ?? field(message, "model"), basis: response == null ? "request" : "response" },
    reasoning: field(usage, "reasoning"),
    costSource: typeof providerCost === "boolean" ? providerCost ? "provider" : "catalog" : undefined,
    outcome: field(message, "stopReason"),
  };
}

/** Each attachment owns its own sequence; reconnecting the service does not reset it.
 * Private observer revision is independent of both Pi and dashboard releases. */
export function createMessageObserver(piSessionId: string, workspaceId: string) {
  const sessionId = randomUUID();
  const summaries = new Set<string>();
  let lastSeq = 0;
  function record(type: "flow.usage" | "flow.job", payload: object, emit: Emit) {
    const seq = lastSeq + 1;
    const observation = parseTelemetryEvent({
      version: TELEMETRY_VERSION, producerId: FLOW_PRODUCER_ID, producerVersion: "2",
      type, sessionId, workspaceId, seq, id: `${FLOW_PRODUCER_ID}:${sessionId}:${seq}`, ts: Date.now(), payload,
    });
    if (!observation) return false;
    lastSeq = seq;
    emit(observation);
    return true;
  }
  // Counters are the observation itself: an unreadable one reaches the caller's warning.
  function report(source: string, usage: Usage, extra: object, emit: Emit) {
    const { input, output, cacheRead, cacheWrite } = usage;
    const total = usage.cost?.total;
    return record("flow.usage", {
      piSessionId, source, input, output, cacheRead, cacheWrite,
      ...(isUsageCostUsd(total) ? { costUsd: total } : {}), ...extra,
    }, emit);
  }
  function observe(message: MessageEndEvent["message"], emit: Emit) {
    const source = message.role;
    if (source !== "assistant" && source !== "toolResult") return;
    const usage = message.usage;
    if (usage) report(source, usage, source === "assistant" ? assistantFields(message, usage) : { receipt: runReceipt(message, field) }, emit);
    if (source === "toolResult") {
      const job = jobObservation(piSessionId, message);
      if (job) record("flow.job", job, emit);
    }
  }
  function summary(source: SummarySource, entry: unknown, emit: Emit) {
    if (field(entry, "type") !== (source === "compaction" ? "compaction" : "branch_summary")
      || field(entry, "fromHook") || field(entry, "fromExtension")) return;
    const id = field(entry, "id");
    if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})?$/i.test(id)) return;
    if (summaries.has(id)) return;
    const { usage } = entry as { usage?: Usage };
    if (!usage || !report(source, usage, {}, emit)) return;
    summaries.add(id);
    if (summaries.size > 5000) summaries.delete(summaries.values().next().value!);
  }
  return Object.assign(observe, { summary });
}
