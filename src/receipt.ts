import { projectRunReceipt, type RunReceipt } from "../shared/usage.ts";

const SETTLED = new Set(["done", "failed", "cancelled", "stopped"]);

/** Which Persona work a tool result's usage covers, read from its structured receipt only.
 * A run receipt never names a model or a worker: one tracked run can span several attempts,
 * and a collected council has the same receipt as a single worker. */
export function runReceipt(message: unknown, field: (value: unknown, key: string) => unknown): RunReceipt | undefined {
  const via = field(message, "toolName");
  if (via !== "delegate" && via !== "intercom" && via !== "flow" && via !== "council") return;
  // A script reaches its workers through nested calls, so a flow result always records them.
  if (via === "flow") return projectRunReceipt({ kind: "aggregate", via });
  // Elsewhere Pi has added other tools' usage to this result: it is no longer one receipt's.
  if (field(message, "nestedCalls") !== undefined) return;
  const details = field(message, "details");
  if (via === "intercom") {
    if (field(details, "action") !== "result" || field(details, "ok") !== true || !SETTLED.has(field(details, "status") as string)) return;
    return projectRunReceipt({ kind: "run", via, runId: field(details, "runId") });
  }
  if (via === "delegate") {
    const runs = field(details, "settledRuns");
    if (!Array.isArray(runs) || !runs.length) return;
    if (runs.length === 1) return projectRunReceipt({ kind: "run", via, runId: field(runs[0], "id") });
  }
  return projectRunReceipt({ kind: "aggregate", via });
}
