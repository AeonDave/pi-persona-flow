import { isKnownTelemetryEvent } from "../../../shared/protocol";
import { entityKey, terminalTool, type GraphState } from "../../../src/reducer";
import type { traceRows } from "../observations";

export type TraceRow = ReturnType<typeof traceRows>[number];

const ENDED = new Set(["done", "failed", "stopped", "removed"]);

/** One worker run: producer, session, agent id and the seq of the agent.added that proves it. */
type Run = readonly [producerId: string, sessionId: string, agentId: string, seq: number];
/** The latest retained start of a call. Without `run`, no run is proven to own it. */
type Call = { run: Run | undefined; name: string; finished: boolean };

/** Which run each call provably belongs to, in one pass over the log in ingestion order. */
function callRuns(events: GraphState["events"]): Map<number, Run> {
  const streams = new Map<string, { seq: number; runs: Map<string, Run> }>();
  const calls = new Map<string, Call>();
  const byPosition = new Map<number, Run>();
  const ambiguous = new Set<string>();
  for (const [index, event] of events.entries()) {
    const { producerId, sessionId, seq } = event;
    const streamKey = entityKey(producerId, sessionId);
    let stream = streams.get(streamKey);
    if (!stream) streams.set(streamKey, stream = { seq, runs: new Map() });
    else {
      // A missing frame may have ended any run on this stream. Every event type counts.
      if (seq !== stream.seq + 1) stream.runs.clear();
      stream.seq = seq;
    }
    if (!isKnownTelemetryEvent(event)) continue;
    const { runs } = stream;
    switch (event.type) {
      case "instance.started":
      case "instance.stopped":
      case "agent.cleared":
        runs.clear();
        break;
      case "agent.added": {
        const { id, status } = event.payload;
        if (ENDED.has(status)) runs.delete(id);
        else runs.set(id, [producerId, sessionId, id, seq]);
        break;
      }
      case "agent.updated":
        if (ENDED.has(event.payload.patch.status ?? "")) runs.delete(event.payload.id);
        break;
      case "agent.removed":
        runs.delete(event.payload.id);
        break;
      case "tool.started": {
        const { callId, agentId, name } = event.payload;
        const key = entityKey(producerId, sessionId, callId);
        const previous = calls.get(key);
        // A subsequent finish cannot prove which overlapping start it closed.
        // Leave this identity ungrouped while the conflict is retained.
        if (previous && !previous.finished) ambiguous.add(key);
        const run = ambiguous.has(key) ? undefined : runs.get(agentId);
        if (run) byPosition.set(index, run);
        calls.set(key, { run, name, finished: false });
        break;
      }
      case "tool.finished": {
        const { callId, agentId, name } = event.payload;
        const key = entityKey(producerId, sessionId, callId);
        const call = calls.get(key);
        if (!call) break;
        // A result arriving outside its start's run, or contradicting it, leaves the call unproven.
        if (call.run && call.run === runs.get(agentId) && call.name === name) {
          call.finished = true;
          byPosition.set(index, call.run);
        } else calls.delete(key);
        break;
      }
    }
  }
  return byPosition;
}

/** Only the explicit result this row ends on is an outcome; folded status is not. */
export function explicitResult(graph: GraphState, row: TraceRow) {
  const event = graph.events[row.last];
  return event && isKnownTelemetryEvent(event) && event.type === "tool.finished"
    && entityKey(event.producerId, event.sessionId, event.payload.callId) === row.entity.key
    && (event.payload.status === "done" || event.payload.status === "failed") ? event.payload : undefined;
}

export type ToolStats = {
  total: number; failed: number; done: number; running: number; unknown: number; measured: number;
  averageMs?: number; longestMs?: number;
};
export type ToolEntry = { name: string; stats: ToolStats };

const emptyStats = (): ToolStats => ({ total: 0, failed: 0, done: 0, running: 0, unknown: 0, measured: 0 });

/** Counts one call and returns the duration it measured, if it reported a usable one. */
function tally(stats: ToolStats, result: ReturnType<typeof explicitResult>, running: boolean): number | undefined {
  stats.total++;
  if (!result) {
    if (running) stats.running++;
    else stats.unknown++;
    return undefined;
  }
  if (result.status === "done") stats.done++;
  else stats.failed++;
  const duration = result.durationMs;
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration < 0) return undefined;
  stats.measured++;
  // Running mean: finite measurements cannot overflow into an infinite average.
  const mean = stats.averageMs ?? 0;
  stats.averageMs = mean + (duration - mean) / stats.measured;
  return duration;
}

export const knownOutcomes = (stats: ToolStats) => stats.done + stats.failed;
const failureRate = (stats: ToolStats) => knownOutcomes(stats) ? stats.failed / knownOutcomes(stats) : undefined;

export type ToolSort = "calls" | "failures" | "duration";
const sortValues: Record<ToolSort, (stats: ToolStats) => number | undefined> =
  { calls: stats => stats.total, failures: failureRate, duration: stats => stats.averageMs };

/** Highest first. A tool without the evidence to rank goes last, never in as a zero. */
export function sortTools(tools: readonly ToolEntry[], by: ToolSort): ToolEntry[] {
  const value = (tool: ToolEntry) => sortValues[by](tool.stats) ?? -1;
  return [...tools].sort((a, b) => value(b) - value(a) || b.stats.total - a.stats.total || a.name.localeCompare(b.name));
}

/** The only first place, or nothing when it is shared. */
function soleFirst(tools: readonly ToolEntry[], compare: (a: ToolStats, b: ToolStats) => number): ToolEntry | undefined {
  let first: ToolEntry | undefined;
  let tied = false;
  for (const tool of tools) {
    const order = first ? compare(tool.stats, first.stats) : 1;
    if (order > 0) { first = tool; tied = false; }
    else if (order === 0) tied = true;
  }
  return tied ? undefined : first;
}

export type ToolObservation =
  | { kind: "failures"; name: string; failed: number; known: number }
  | { kind: "slowest"; name: string; averageMs: number; measured: number };

/** At most one failure-rate and one duration observation, each only on enough evidence. */
export function compareTools(tools: readonly ToolEntry[]): ToolObservation[] {
  const observations: ToolObservation[] = [];
  // Cross-multiplied counts compare rates exactly. Filtering out tools without a failure cannot change the leader.
  const failing = soleFirst(tools.filter(({ stats }) => knownOutcomes(stats) >= 5 && stats.failed >= 1),
    (a, b) => a.failed * knownOutcomes(b) - b.failed * knownOutcomes(a));
  if (failing) observations.push({ kind: "failures", name: failing.name, failed: failing.stats.failed, known: knownOutcomes(failing.stats) });
  const timed = tools.filter(({ stats }) => stats.measured >= 3);
  // Equal samples in another order leave running means a rounding step apart: still a tie.
  const slowest = timed.length < 2 ? undefined : soleFirst(timed, (a, b) => {
    const difference = a.averageMs! - b.averageMs!;
    return Math.abs(difference) <= 1e-9 * Math.max(a.averageMs!, b.averageMs!) ? 0 : difference;
  });
  if (slowest) observations.push({ kind: "slowest", name: slowest.name, averageMs: slowest.stats.averageMs!, measured: slowest.stats.measured });
  return observations;
}

/** Statistics, per-tool statistics and repeated-call groups for the tool rows of `traceRows(graph)`, or any subset. */
export function buildToolReport(graph: GraphState, rows: readonly TraceRow[]) {
  const calls = callRuns(graph.events);
  const groups = new Map<string, TraceRow[]>();
  const stats = emptyStats();
  const tools = new Map<string, ToolStats>();
  for (const row of rows) {
    if (row.entity.type !== "tool") continue;
    const { key } = row.entity;
    const result = explicitResult(graph, row);
    const tool = graph.tools[key];
    const running = !result && !!tool && !terminalTool(tool);
    let own = tools.get(row.label);
    if (!own) tools.set(row.label, own = emptyStats());
    tally(stats, result, running);
    const duration = tally(own, result, running);
    if (duration !== undefined) own.longestMs = Math.max(own.longestMs ?? 0, duration);

    const run = calls.get(row.last);
    const groupKey = run ? `run:${JSON.stringify([...run, row.label])}` : `call:${JSON.stringify([key, graph.events[row.last]?.seq])}`;
    const group = groups.get(groupKey);
    if (group) group.push(row);
    else groups.set(groupKey, [row]);
  }
  return { stats, groups: [...groups].map(([key, members]) => ({ key, rows: members })),
    tools: [...tools].map(([name, toolStats]): ToolEntry => ({ name, stats: toolStats })) };
}
