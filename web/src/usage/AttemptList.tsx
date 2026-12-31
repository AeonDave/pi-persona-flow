import { useState } from "react";
import type { UsageObservation } from "../../../shared/protocol";
import type { AgentView } from "../../../src/reducer";
import { aggregateUsage } from "../observations";
import type { EntityId } from "../presentation";
import { reconcile, type NodeAttempts } from "./attempts";
import { count, price, usd } from "./format";
import "./attempts.css";

const step = 8;

function note(calls: NodeAttempts, node: AgentView, receipts: readonly UsageObservation[]) {
  switch (reconcile(calls, receipts)) {
    case "included": return "Already counted in the result above.";
    case "incomplete": return "The result above has the full total.";
    case "different": {
      const reported = aggregateUsage(receipts);
      return `The result above reports ${count.format(reported.tokens)} tokens · ${price(reported)}. The two are not added.`;
    }
    case "unreported": return node.endedAt === undefined ? "So far. The result reports the total once it is collected."
      : "No result names this run here. Its spend may be missing from Usage, or already inside a batch total.";
  }
}

/** Every engine call behind one node. `receipts` are the results that report it: give them for a run only. */
export function AttemptList({ calls, node, receipts, onSelect }: {
  calls: NodeAttempts; node: AgentView; receipts?: readonly UsageObservation[]; onSelect: (entity: EntityId) => void;
}) {
  const [limit, setLimit] = useState(step);
  const { rows, totals, missing } = calls;
  return <section className="attempts" aria-label="Attempts">
    <div className="attempts-head"><span className="eyebrow">Attempts · {rows.length}</span>
      <span>{count.format(totals.tokens)} tokens · {price(totals)}</span></div>
    <ol>{rows.slice(0, limit).map(({ agent, attempt }) => {
      const { status, failureKind, model, costUsd } = attempt;
      return <li className="attempt" key={`${agent.key} ${attempt.attempt}`}>
        <span className="attempt-number">{attempt.attempt}</span>
        <span className="attempt-outcome"><i className="status-dot" data-status={status} aria-hidden="true" />{status}{failureKind && ` · ${failureKind.replaceAll("-", " ")}`}</span>
        {agent.key !== node.key && <button className="text-button" title={agent.key} onClick={() => onSelect({ type: "agent", key: agent.key })}>{agent.label}</button>}
        <span className="attempt-model">{model ?? "Model not reported"}</span>
        <span>{count.format(aggregateUsage([attempt]).tokens)} tokens</span>
        <span>{costUsd === undefined ? "No USD" : usd(costUsd)}</span>
      </li>;
    })}</ol>
    {rows.length > limit && <button className="history-more" onClick={() => setLimit(limit + step)}>Show more · {limit} of {rows.length}</button>}
    {missing > 0 && <p>{count.format(missing)} earlier {missing === 1 ? "attempt was" : "attempts were"} not retained.</p>}
    {receipts && <p>{note(calls, node, receipts)}</p>}
  </section>;
}
