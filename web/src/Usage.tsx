import { useMemo, useRef, useState } from "react";
import { ArrowDownWideNarrow, ChartNoAxesColumn, ChevronDown, Coins, Layers } from "lucide-react";
import { isKnownTelemetryEvent, type UsageObservation } from "../../shared/protocol";
import { CONTEXT_ALERT_PERCENT, entityKey, type AgentView, type GraphState } from "../../src/reducer";
import { aggregateUsage } from "./observations";
import type { EntityId } from "./presentation";
import type { Filters } from "./state";
import { usageBreakdown } from "./usage/breakdown";
import { CostOrigin } from "./usage/CostOrigin";
import { count, coverage, period, price } from "./usage/format";
import { explainTokens } from "./usage/insight";
import { attemptsByNode } from "./usage/attempts";
import { runIdOf } from "./usage/receipts";
import { Uncollected } from "./usage/Uncollected";
import { SessionInsight } from "./usage/SessionInsight";
import { buildUsageReport, rowId, runRowId, type UsageGroup, type UsageSort, type UsageTotals } from "./usage/report";
import { TokenSplit } from "./usage/TokenSplit";
import { UsageRows } from "./usage/UsageRows";
import { UsageSeries } from "./usage/UsageSeries";
import type { UsagePoint } from "./usage/select";

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function UsageChip({ samples }: { samples: UsageObservation[] }) {
  const totals = aggregateUsage(samples);
  return <span className="usage-chip" title={`${count.format(totals.tokens)} observed tokens · ${price(totals)} · ${coverage(totals)}`}>
    {compact.format(totals.tokens)} tok{totals.priced > 0 && ` · ${price(totals)}`}
  </span>;
}

function Summary({ samples, totals, explain = false }: { samples: readonly UsageObservation[]; totals: UsageTotals; explain?: boolean }) {
  const breakdown = useMemo(() => usageBreakdown(samples), [samples]);
  const explanation = explain && explainTokens(totals);
  return <section className="usage-summary" aria-label="Observed Pi usage">
    <div className="usage-figures">
      <div><div className="eyebrow"><ChartNoAxesColumn size={15} />Observed tokens</div>
        <b>{count.format(totals.tokens)}</b></div>
      <div><div className="eyebrow"><Coins size={15} />Reported USD</div>
        <b className="usage-price">{price(totals)}</b></div>
    </div>
    <TokenSplit totals={totals} breakdown={breakdown} />
    <small className="usage-coverage" data-missing={totals.priced < totals.samples}>{coverage(totals)} · not an invoice</small>
    {explain && <CostOrigin breakdown={breakdown} />}
    {totals.priced > 0 && totals.cost === 0 && <p className="usage-warning">Zero reported. A missing model rate can also produce zero.</p>}
    {explanation && <p className="token-explanation">{explanation}</p>}
  </section>;
}

export function UsageSummary({ samples, onOpen }: { samples: UsageObservation[]; onOpen?: () => void }) {
  const totals = useMemo(() => aggregateUsage(samples), [samples]);
  return samples.length ? <>
    <Summary samples={samples} totals={totals} />
    {onOpen && <button className="history-more" onClick={onOpen}>See where tokens and costs go</button>}
  </> : null;
}

interface UsageScope extends Pick<Filters, "instance" | "persona" | "channel"> {
  workspace: string;
  review: boolean;
  atLimit: boolean;
  hasKnownGaps: boolean;
}

function ScopeNote({ scope, graph, observed }: { scope: UsageScope; graph: GraphState; observed?: string }) {
  const selected = scope.instance ? graph.instances[scope.instance] : undefined;
  const context = selected?.contextPercent;
  const sessionScope = selected ? `${selected.displayName} · ${selected.producerId}/${selected.sessionId}`
    : scope.instance && scope.persona ? "No session matches these filters"
    : scope.instance ? scope.instance : scope.persona ? "Matching sessions" : "All sessions";
  return <>
    <div className="ledger-title"><h2>Pi usage</h2><span>{scope.review ? "Review" : "Live"} · Retained samples</span></div>
    <div className="usage-scope">
      {scope.workspace} / {sessionScope}
      {scope.persona && ` · Persona: ${scope.persona}`}
      {observed && ` · Observed ${observed}`}
      {scope.channel !== "all" && ` · ${scope.channel} filters messages only`}
    </div>
    {context !== undefined && <p className="usage-context" data-high={context >= CONTEXT_ALERT_PERCENT}>
      <b>{context}% context used</b> · Alert at {CONTEXT_ALERT_PERCENT}%. Last reported for this session, not cumulative tokens.
    </p>}
    {(scope.atLimit || scope.hasKnownGaps) && <p className="usage-warning">
      {scope.atLimit && "Workspace event limit reached. Earlier data may be missing. "}
      {scope.hasKnownGaps && "Sequence gaps in the workspace log. Missing usage cannot be quantified."}
    </p>}
  </>;
}

function ReadingGuide() {
  return <details className="usage-guide">
    <summary>How to read tokens and costs</summary>
    <p><b>Input</b> excludes cache. <b>Output</b> includes reasoning when reported. <b>Cache read</b> counts reused input and <b>cache write</b> counts input stored for reuse. The sum measures processing across calls, not context occupancy.</p>
    <p><b>Reported USD</b> is Pi’s amount. <b>Provider-reported</b> came with the response. <b>Catalog-priced</b> is Pi’s list rate, which can be zero when no rate is configured. Older Pi versions and tool results do not report an origin. Missing amounts are excluded, not treated as zero.</p>
    <p><b>Prompt size</b> is everything sent for one response, cached or not. It grows as the context fills and drops after a compaction. <b>Average per 1M tokens</b> uses only samples with an amount and mixes cheap cache reads with other tokens.</p>
    <p><b>Model</b> comes from each response, not from the model selected now. <b>Reasoning</b> is already part of output. Compactions and branch summaries report usage without a model.</p>
    <p><b>Delegated run</b> uses the receipt of the result that collected it. A collected council is one run: its amount covers every member. <b>Attempts</b> are the engine calls behind a run, with the model, outcome and usage of each. They explain that amount and are never added to it. Older pi-persona versions do not report them, and Flow does not estimate them.</p>
  </details>;
}

export function UsageView({ points, graph, scope, run, onSelect, onReview }: {
  points: readonly UsagePoint[]; graph: GraphState; scope: UsageScope;
  /** Start from this delegated run's own samples. */
  run?: AgentView;
  onSelect: (entity: EntityId) => void; onReview: (key: string) => void;
}) {
  const samples = useMemo(() => points.map(point => point.sample), [points]);
  const observed = useMemo(() => period(points.map(point => point.ts)), [points]);
  const runId = run && runIdOf(run);
  const [group, setGroup] = useState<UsageGroup>(runId ? "run" : "session");
  const [sort, setSort] = useState<UsageSort>("tokens");
  const report = useMemo(() => buildUsageReport(samples, group, sort), [samples, group, sort]);
  // A row leads to its own observations. The filter keeps the row's identity, not its position.
  const inScope = JSON.stringify([scope.instance, scope.persona]);
  const [only, setOnly] = useState<{ group: UsageGroup; id: string; label: string; scope: string } | undefined>(() =>
    run && runId ? { group: "run", id: runRowId(run.sessionId, runId), label: runId, scope: inScope } : undefined);
  // Forgotten during render: a row picked in another scope would empty this chart.
  if (only && only.scope !== inScope) setOnly(undefined);
  const charted = useMemo(() => only ? points.filter(point => rowId(point.sample, only.group) === only.id) : points, [points, only]);
  const chart = useRef<HTMLDivElement>(null);
  const showSamples = (id: string, label: string) => {
    setOnly({ group, id, label, scope: inScope });
    chart.current?.scrollIntoView?.({ block: "start" });
    chart.current?.focus({ preventScroll: true });
  };
  const attempts = useMemo(() => attemptsByNode(graph.agents), [graph.agents]);
  const current = graph.events.at(-1);
  const scopeUnavailable = scope.review && scope.persona && current && isKnownTelemetryEvent(current) &&
    current.type === "flow.usage" && !graph.instances[entityKey("pi-persona", current.payload.piSessionId)];
  return <div className="ledger usage-ledger" aria-label="Pi usage breakdown">
    <ScopeNote scope={scope} graph={graph} observed={observed} />
    {scopeUnavailable && <p className="usage-warning">Cannot verify the selected persona for this sample at the cursor. Clear the persona filter to inspect unfiltered usage.</p>}
    {!samples.length && !scopeUnavailable && <p className="empty-small">No usage reported in this scope. Flow observes new messages while attached, not earlier session logs.</p>}
    {samples.length > 0 && <>
      {group === "session" && <SessionInsight report={report} instances={graph.instances} />}
      <Summary samples={samples} totals={report.totals} explain />
      <div ref={chart} tabIndex={-1} aria-label="Usage samples" role="group" className="usage-chart">
        {only && <p className="usage-filter">Chart: <b>{only.label}</b>{!charted.length && ` · no samples ${scope.review ? "at this position" : "in this scope"}`}
          <button className="text-button" onClick={() => setOnly(undefined)}>Show all samples</button></p>}
        <UsageSeries key={only && JSON.stringify([only.group, only.id])} points={charted} onReview={onReview} graph={graph} onSelect={onSelect} />
      </div>
      <div className="usage-controls">
        <label className="select-wrap"><Layers size={15} />
          <select aria-label="Group usage by" value={group} onChange={event => setGroup(event.target.value as UsageGroup)}>
            <option value="session">By session</option><option value="model">By model</option><option value="source">By source</option>
            <option value="price">By price origin</option><option value="run">By delegated run</option>
          </select><ChevronDown size={14} />
        </label>
        <label className="select-wrap"><ArrowDownWideNarrow size={15} />
          <select aria-label="Sort usage by" value={sort} onChange={event => setSort(event.target.value as UsageSort)}>
            <option value="tokens">Sort: tokens</option><option value="cost">Sort: reported USD</option><option value="missing">Sort: missing amounts</option>
          </select><ChevronDown size={14} />
        </label>
      </div>
      <UsageRows key={group} report={report} group={group} sort={sort} graph={graph} attempts={attempts} onSelect={onSelect} onSamples={showSamples} />
    </>}
    <Uncollected graph={graph} samples={samples} attempts={attempts} onSelect={onSelect} />
    <ReadingGuide />
  </div>;
}
