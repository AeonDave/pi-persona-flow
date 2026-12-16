import { projectJob, type JobObservation } from "../shared/job.ts";

/** Only Persona v2's explicit, structured receipts. Cancel/stop responses lack
 * the target ID; never parse the arguments, tool output, wake text or label. */
export function jobObservation(piSessionId: string, message: unknown): JobObservation | undefined {
  if (!message || typeof message !== "object") return;
  const result = message as Record<string, unknown>;
  const tool = result.toolName;
  if (result.role !== "toolResult" || (tool !== "monitor" && tool !== "script" && tool !== "timer") || result.isError !== false) return;
  const details = result.details;
  if (!details || typeof details !== "object" || Array.isArray(details)) return;
  const row = details as Record<string, unknown>;
  if (row.ok !== true || (tool === "timer" && row.action !== "arm")) return;
  return projectJob({ piSessionId, tool, id: row.id, outcome: row.outcome,
    deadline: tool === "timer" ? row.fireAtEpochMs : row.expiresAtEpochMs });
}
