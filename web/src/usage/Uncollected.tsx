import { useState } from "react";
import type { UsageObservation } from "../../../shared/protocol";
import type { GraphState } from "../../../src/reducer";
import type { EntityId } from "../presentation";
import { uncollected, type NodeAttempts } from "./attempts";
import { count, price } from "./format";

const step = 6;

/** Finished runs no result reports here. What their attempts say is stated, never added. */
export function Uncollected({ graph, samples, attempts, onSelect }: {
  graph: GraphState; samples: readonly UsageObservation[]; attempts: ReadonlyMap<string, NodeAttempts>; onSelect: (entity: EntityId) => void;
}) {
  const [limit, setLimit] = useState(step);
  const { runs, known, missing, totals } = uncollected(graph, samples, attempts);
  if (!runs.length) return null;
  const one = runs.length === 1;
  const whose = known < runs.length ? `Attempts of ${count.format(known)} of them` : one ? "Its attempts" : "Their attempts";
  return <div className="usage-uncollected">
    <p className="usage-warning">{count.format(runs.length)} finished delegated {one ? "run has" : "runs have"} no usage receipt here. {known
      ? `${whose} report ${missing ? "at least " : ""}${count.format(totals.tokens)} tokens · ${price(totals)}. Not added to the totals: a batch result may already include it.`
      : `${one ? "Its" : "Their"} spend may be missing, or already inside a batch total. A result still to be collected appears here once collected in Pi.`}</p>
    <div className="stream-links" role="group" aria-label="Runs without a usage receipt">
      {runs.slice(0, limit).map(run => <button key={run.key} title={run.key} onClick={() => onSelect({ type: "agent", key: run.key })}>{run.label}</button>)}
      {runs.length > limit && <button onClick={() => setLimit(limit + step)}>Show more · {limit} of {runs.length}</button>}
    </div>
  </div>;
}
