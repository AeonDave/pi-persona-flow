import type { UsageObservation } from "../../../shared/protocol";
import { entityKey, type AgentView, type GraphState } from "../../../src/reducer";

const RUN_ROOT = /^async:(run-[0-9a-z]+)$/;

type RunReceipt = Extract<NonNullable<UsageObservation["receipt"]>, { kind: "run" }>;

export function runAgentKey(piSessionId: string, { runId }: Pick<RunReceipt, "runId">) {
  return entityKey("pi-persona", piSessionId, `async:${runId}`);
}

/** The node a receipt names exactly. Aggregates name none. */
function receiptKey({ piSessionId, receipt }: UsageObservation) {
  return receipt?.kind === "run" ? runAgentKey(piSessionId, receipt) : undefined;
}

/** The run a node stands for; undefined for anything nested inside a run. */
export function runIdOf(agent: AgentView) {
  return agent.producerId === "pi-persona" ? RUN_ROOT.exec(agent.id)?.[1] : undefined;
}

/** Persona continues its run counter across reloads and forks, past every ID a stored result
 * names, so an ID with a receipt is not issued again within its session. */
export function receiptsOf(agent: AgentView, samples: readonly UsageObservation[]) {
  return samples.filter(sample => receiptKey(sample) === agent.key);
}

/** Delegated runs that ended without a result naming their usage: collected later, never,
 * or inside a batch total that lists no runs. Their spend is unknown here, not zero. */
export function runsWithoutReceipt(graph: GraphState, samples: readonly UsageObservation[]): AgentView[] {
  const named = new Set(samples.map(receiptKey));
  return Object.values(graph.agents).filter(agent => runIdOf(agent) && agent.endedAt !== undefined && !named.has(agent.key));
}
