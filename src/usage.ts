import type { MessageEndEvent } from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import { FLOW_PRODUCER_ID, isUsageCostUsd, parseTelemetryEvent, TELEMETRY_VERSION, type TelemetryEvent } from "../shared/protocol.ts";
import { jobObservation } from "./job.ts";

/** Each attachment owns its own sequence; reconnecting the service does not reset it.
 * Private observer revision is independent of both Pi and dashboard releases. */
export function createMessageObserver(piSessionId: string, workspaceId: string) {
  const sessionId = randomUUID();
  let lastSeq = 0;
  function record(type: "flow.usage" | "flow.job", payload: object, emit: (event: TelemetryEvent) => void) {
    const seq = lastSeq + 1;
    const observation = parseTelemetryEvent({
      version: TELEMETRY_VERSION, producerId: FLOW_PRODUCER_ID, producerVersion: "1",
      type, sessionId, workspaceId, seq, id: `${FLOW_PRODUCER_ID}:${sessionId}:${seq}`, ts: Date.now(), payload,
    });
    if (!observation) return;
    lastSeq = seq;
    emit(observation);
  }
  return (message: MessageEndEvent["message"], emit: (event: TelemetryEvent) => void) => {
    const source = message.role;
    if (source !== "assistant" && source !== "toolResult") return;
    const usage = message.usage;
    if (usage) {
      const { input, output, cacheRead, cacheWrite } = usage;
      const total = usage.cost?.total;
      record("flow.usage", { piSessionId, source, input, output, cacheRead, cacheWrite,
        ...(isUsageCostUsd(total) ? { costUsd: total } : {}) }, emit);
    }
    if (source === "toolResult") {
      const job = jobObservation(piSessionId, message);
      if (job) record("flow.job", job, emit);
    }
  };
}
