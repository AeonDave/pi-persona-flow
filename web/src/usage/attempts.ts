import type { UsageObservation } from "../../../shared/protocol";
import type { AgentView, AttemptView, GraphState } from "../../../src/reducer";
import { aggregateUsage, counters } from "../observations";
import { runIdOf, runsWithoutReceipt } from "./receipts";
import type { UsageTotals } from "./report";

export interface NodeAttempts {
  rows: { agent: AgentView; attempt: AttemptView }[];
  totals: UsageTotals;
  /** Attempts known to have existed, from their ordinals or from pruned members, but not retained. */
  missing: number;
}

/** An attempt refused before the model answered has nothing to price, so its missing amount hides none. */
function total(attempts: readonly AttemptView[]) {
  return aggregateUsage(attempts.filter(item => item.costUsd !== undefined || counters.some(counter => item[counter] > 0)));
}

/** Attempts by node. A council also gets those of its members, up to the run that pays for them.
 * A run launched inside another keeps its own: its spend is reported on its own result. */
export function attemptsByNode(agents: GraphState["agents"]): ReadonlyMap<string, NodeAttempts> {
  const rows = new Map<string, NodeAttempts["rows"]>(), missing = new Map<string, number>();
  for (const agent of Object.values(agents)) {
    const { attempts = [], attemptsDropped = 0 } = agent;
    if (!attempts.length && !attemptsDropped) continue;
    const ordinals = new Set(attempts.map(item => item.attempt));
    const lost = attemptsDropped + Math.max(0, ...ordinals) - ordinals.size;
    const seen = new Set<string>();
    for (let node: AgentView | undefined = agent; node && !seen.has(node.key); node = node.parentKey ? agents[node.parentKey] : undefined) {
      seen.add(node.key);
      const list = rows.get(node.key) ?? [];
      if (!rows.has(node.key)) rows.set(node.key, list);
      for (const attempt of attempts) list.push({ agent, attempt });
      missing.set(node.key, (missing.get(node.key) ?? 0) + lost);
      if (runIdOf(node)) break;
    }
  }
  // A node whose attempts are all gone has nothing to break down.
  return new Map(Array.from(rows).filter(([, list]) => list.length).map(([key, list]) => [key, { rows: list, totals: total(list.map(row => row.attempt)), missing: missing.get(key)! }]));
}

/** How the attempts of one run relate to the results that report it. They are never added together. */
export type Reconciliation = "unreported" | "included" | "different" | "incomplete";

export function reconcile({ totals, missing }: NodeAttempts, receipts: readonly UsageObservation[]): Reconciliation {
  if (!receipts.length) return "unreported";
  if (missing) return "incomplete";
  const reported = aggregateUsage(receipts);
  // Amounts are sums of binary fractions. A receipt without an amount cannot contradict one.
  const sameCost = reported.priced < reported.samples || Math.abs(reported.cost - totals.cost) < 1e-6;
  return reported.tokens === totals.tokens && sameCost ? "included" : "different";
}

/** Ended runs no receipt names, with what their attempts report. Kept out of every total:
 * a batch result can already contain the same spend without naming its runs. */
export function uncollected(graph: GraphState, samples: readonly UsageObservation[], calls = attemptsByNode(graph.agents)) {
  const runs = runsWithoutReceipt(graph, samples);
  const known = runs.flatMap(run => calls.get(run.key) ?? []);
  return { runs, known: known.length, missing: known.reduce((sum, run) => sum + run.missing, 0), totals: total(known.flatMap(run => run.rows.map(row => row.attempt))) };
}
