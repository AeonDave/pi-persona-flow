/** Point-in-time observations, not active task state. No labels or log content. */
const outcomes = ["running", "exit", "error", "timeout", "cancelled", "ended"] as const;
type Outcome = typeof outcomes[number];
type Receipt = { deadline: number; outcome?: never } | { outcome: Outcome; deadline?: never };
export type JobObservation = { piSessionId: string; tool: "script" | "monitor" | "timer"; id: string } & Receipt;

export function projectJob(value: unknown): JobObservation | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { piSessionId, tool, id, deadline, outcome } = value as Record<string, unknown>;
  if (typeof piSessionId !== "string" || !/^[A-Za-z0-9][\w.:@-]{0,127}$/.test(piSessionId)) return;
  if (tool !== "timer" && tool !== "script" && tool !== "monitor") return;
  if (typeof id !== "string" || !id.startsWith(tool + "-") ||
      !/^(?:timer|(?:monitor|script)-[0-9a-f]{8})-[1-9]\d{0,14}$/.test(id)) return;
  if (deadline !== undefined) {
    if (outcome !== undefined || typeof deadline !== "number" || !Number.isSafeInteger(deadline) || deadline < 0 || deadline > 8.64e15) return;
    return { piSessionId, tool, id, deadline };
  }
  if (tool !== "timer" && outcomes.includes(outcome as Outcome)) return { piSessionId, tool, id, outcome: outcome as Outcome };
}
