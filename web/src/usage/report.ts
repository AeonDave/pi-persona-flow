import type { UsageObservation } from "../../../shared/protocol";
import { aggregateUsage } from "../observations";
import { priceOrigin, type PriceOrigin } from "./breakdown";

export type UsageGroup = "session" | "model" | "source" | "price" | "run";
export type UsageSort = "tokens" | "cost" | "missing";
export type UsageTotals = ReturnType<typeof aggregateUsage>;
export interface UsageRow {
  id: string;
  totals: UsageTotals;
  /** The row's own observations, for details that totals cannot carry. */
  samples: readonly UsageObservation[];
  label?: string;
  hint?: string;
  run?: { piSessionId: string; runId: string };
}
export interface UsageReport {
  totals: UsageTotals;
  rows: UsageRow[];
}
type RowKey = Omit<UsageRow, "totals" | "samples">;

export const sourceLabels: Record<UsageObservation["source"], string> = {
  assistant: "Assistant", toolResult: "Tool results", compaction: "Compaction", branchSummary: "Branch summaries",
};
export const priceLabels: Record<PriceOrigin, string> = {
  provider: "Provider-reported", catalog: "Catalog-priced", unknown: "Unknown price origin", missing: "No USD amount",
};

// Model ids are JSON tuples: provider or model text cannot forge a separator, and a
// routed tuple (three items) never equals an unattributed one (one item).
function modelKey({ source, route }: UsageObservation): RowKey {
  if (source !== "assistant" || !route) {
    return { id: JSON.stringify([source]), label: sourceLabels[source], hint: "Not attributed to a model" };
  }
  const { provider, model, basis } = route;
  return {
    id: JSON.stringify([provider, model, basis]),
    label: `${provider} / ${model}`,
    hint: basis === "response" ? "Model named in the response" : "Requested model",
  };
}

export const runRowId = (piSessionId: string, runId: string) => JSON.stringify([piSessionId, runId]);

// Persona bills a run once, on the result that collects it. A batch or script total
// covers several runs and is never divided between them. A run can itself be a whole
// council: only the agent it names in the graph can tell, never the receipt.
function runKey({ source, receipt, piSessionId }: UsageObservation): RowKey {
  if (source !== "toolResult") return { id: "own", label: "Pi's own responses", hint: "Not delegated; includes summaries" };
  if (receipt?.kind === "run") {
    const { runId, via } = receipt;
    return { id: runRowId(piSessionId, runId), label: runId, hint: `Collected with ${via}`, run: { piSessionId, runId } };
  }
  return receipt ? { id: receipt.via, label: `${receipt.via} totals`, hint: "May cover several runs; not divided" }
    : { id: "tools", label: "Other tool results", hint: "No run identity reported" };
}

const rowKeys: Record<UsageGroup, (sample: UsageObservation) => RowKey> = {
  session: sample => ({ id: sample.piSessionId }),
  source: ({ source }) => ({ id: source, label: sourceLabels[source] }),
  model: modelKey,
  run: runKey,
  price: sample => {
    const id = priceOrigin(sample);
    return { id, label: priceLabels[id] };
  },
};

// Higher ranks first. Reported costs are never negative (protocol boundary), so -1 keeps
// a row with no amount below every reported one, including a reported zero.
const ranks: Record<UsageSort, (totals: UsageTotals) => number> = {
  tokens: totals => totals.tokens,
  cost: totals => totals.priced ? totals.cost : -1,
  missing: totals => totals.samples - totals.priced,
};

/** The row a sample belongs to, so a row can lead back to its own observations. */
export function rowId(sample: UsageObservation, group: UsageGroup) {
  return rowKeys[group](sample).id;
}

export function buildUsageReport(samples: readonly UsageObservation[], group: UsageGroup, sort: UsageSort): UsageReport {
  const groups = new Map<string, { key: RowKey; members: UsageObservation[] }>();
  for (const sample of samples) {
    const key = rowKeys[group](sample);
    const found = groups.get(key.id);
    if (found) found.members.push(sample);
    else groups.set(key.id, { key, members: [sample] });
  }
  const rank = ranks[sort];
  // Ties use code-unit order, not the locale. Map keys make ids unique.
  const rows = Array.from(groups.values(), ({ key, members }) => ({ ...key, totals: aggregateUsage(members), samples: members }))
    .sort((a, b) => rank(b.totals) - rank(a.totals) || (a.id < b.id ? -1 : 1));
  return { totals: aggregateUsage(samples), rows };
}
