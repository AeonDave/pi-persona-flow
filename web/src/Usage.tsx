import { useMemo, useState } from "react";
import { ChartNoAxesColumn, Coins } from "lucide-react";
import type { UsageObservation } from "../../shared/protocol";
import { entityKey, type GraphState } from "../../src/reducer";
import { aggregateUsage, counters, usageBySession } from "./observations";
import type { EntityId } from "./presentation";

const labels = { input: "Input", output: "Output", cacheRead: "Cache read", cacheWrite: "Cache write" };
const number = new Intl.NumberFormat("en-US");
type Totals = ReturnType<typeof aggregateUsage>;

function price({ priced, cost, samples }: Totals) {
  if (!priced) return "Not reported";
  const amount = cost > 0 && cost < .0001 ? "<$0.0001" : `$${cost.toFixed(4)}`;
  return priced < samples ? `${amount} · partial` : amount;
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function UsageChip({ samples }: { samples: UsageObservation[] }) {
  const totals = aggregateUsage(samples);
  return <span className="usage-chip" title={`${number.format(totals.tokens)} observed tokens · ${price(totals)} · ${totals.priced} of ${samples.length} priced`}>
    {compact.format(totals.tokens)} tok{totals.priced > 0 && ` · ${price(totals)}`}
  </span>;
}

export function UsageSummary({ samples }: { samples: UsageObservation[] }) {
  const totals = useMemo(() => aggregateUsage(samples), [samples]);
  if (!samples.length) return null;
  return <section className="usage-summary" aria-label="Observed Pi usage">
    <div className="eyebrow"><ChartNoAxesColumn size={15} />Observed tokens</div>
    <div className="amount"><b>{number.format(totals.tokens)}</b><span><Coins size={14} />{price(totals)}</span></div>
    <div className="token-bar" aria-hidden="true">{counters.map(key => <i key={key} data-counter={key} style={{ flexGrow: totals[key] }} />)}</div>
    <dl>{counters.map(key => <div data-counter={key} key={key}><dt>{labels[key]}</dt><dd>{number.format(totals[key])}</dd></div>)}</dl>
    <small>USD reported for {totals.priced} of {samples.length} samples</small>
  </section>;
}

function Breakdown({ label, samples, onOpen }: { label: string; samples: UsageObservation[]; onOpen?: () => void }) {
  const totals = aggregateUsage(samples);
  return <div className="usage-row">
    {onOpen ? <button className="text-button" title={label} onClick={onOpen}>{label}</button> : <strong title={label}>{label}</strong>}
    <span>{samples.length}</span><b>{number.format(totals.tokens)}</b><span>{price(totals)}</span>
  </div>;
}

export function UsageView({ samples, graph, onSelect }: {
  samples: UsageObservation[]; graph: GraphState; onSelect: (entity: EntityId) => void;
}) {
  const [limit, setLimit] = useState(30);
  const sessions = usageBySession(samples);
  return <div className="ledger" aria-label="Pi usage breakdown">
    <div className="ledger-title"><h2>Pi usage</h2><span>Retained samples</span></div>
    <UsageSummary samples={samples} />
    {!samples.length ? <p className="empty-small">No usage reported in this scope. Usage is available for new messages while Flow is attached, not from Persona’s historical logs.</p> : <>
      <div className="usage-row eyebrow"><span>Source</span><span>Samples</span><span>Tokens</span><span>USD</span></div>
      {(["assistant", "toolResult"] as const).map(source => {
        const group = samples.filter(sample => sample.source === source);
        return group.length > 0 && <Breakdown key={source} label={source === "assistant" ? "Assistant" : "Tool results"} samples={group} />;
      })}
      <div className="usage-row eyebrow"><span>Pi session</span><span>Samples</span><span>Tokens</span><span>USD</span></div>
      {[...sessions].slice(0, limit).map(([id, group]) => {
        const key = entityKey("pi-persona", id);
        const instance = graph.instances[key];
        return <Breakdown key={id} samples={group} label={instance ? `${instance.displayName} · ${id}` : id}
          onOpen={instance ? () => onSelect({ type: "instance", key }) : undefined} />;
      })}
      {sessions.size > limit && <button className="history-more" onClick={() => setLimit(limit + 30)}>Show more · {limit} of {sessions.size} sessions</button>}
    </>}
    <p className="empty-small">Pi reports usage on assistant messages and some tool results. Tool results can include delegated work. Unreported background costs are not estimated. These are two views of the same samples, not an invoice.</p>
  </div>;
}
