import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { entityKey, type GraphState } from "../../../src/reducer";
import type { EntityId } from "../presentation";
import { AttemptList } from "./AttemptList";
import type { NodeAttempts } from "./attempts";
import { usageBreakdown } from "./breakdown";
import { CostOrigin } from "./CostOrigin";
import { cachedInput, ratePerMillion } from "./efficiency";
import { runAgentKey } from "./receipts";
import { count, percentLabel, price, rate, share } from "./format";
import type { UsageGroup, UsageReport, UsageRow, UsageSort } from "./report";
import { sessionLabel } from "./SessionInsight";
import { TokenSplit } from "./TokenSplit";

interface Props {
  report: UsageReport;
  group: UsageGroup;
  sort: UsageSort;
  graph: GraphState;
  attempts: ReadonlyMap<string, NodeAttempts>;
  onSelect: (entity: EntityId) => void;
  onSamples: (id: string, label: string) => void;
}

const pageSize = 30;
const headings: Record<UsageGroup, string> = {
  session: "Pi session", model: "Provider / model", source: "Source", price: "Price origin", run: "Delegated run",
};

const agentOf = (graph: GraphState, run: UsageRow["run"]) =>
  run && graph.agents[runAgentKey(run.piSessionId, run)];

function runNote(kind: string | undefined) {
  if (kind === "council") return "Total for every council member and round. It is not divided between them.";
  if (kind) return "One run can include retries on other models.";
  return "Its map node is not available: this can be one worker or a whole council, including retries on other models.";
}

function RowDetails({ row, label, total, graph, attempts, onSelect, onSamples }: { row: UsageRow; label: string; total: number } & Pick<Props, "graph" | "attempts" | "onSelect" | "onSamples">) {
  const cached = cachedInput(row.totals), perMillion = ratePerMillion(row.samples);
  const breakdown = usageBreakdown(row.samples);
  const session = entityKey("pi-persona", row.run?.piSessionId ?? row.id);
  const agent = agentOf(graph, row.run);
  const calls = agent && attempts.get(agent.key);
  return <div className="usage-details">
    <TokenSplit totals={row.totals} breakdown={breakdown} />
    {(cached !== undefined || perMillion !== undefined) && <p className="cost-origin">
      {cached !== undefined && <span>Input from cache <b>{percentLabel(cached)}</b></span>}
      {perMillion !== undefined && <span>Average per 1M tokens <b>{rate(perMillion)}</b>{row.totals.priced < row.totals.samples && " · samples with USD only"}</span>}
    </p>}
    <CostOrigin breakdown={breakdown} />
    <div className="usage-actions">
    {row.samples.length < total && <button className="text-button" onClick={() => onSamples(row.id, label)}>Show {count.format(row.samples.length)} {row.samples.length === 1 ? "sample" : "samples"} in chart</button>}
    {(!row.label || row.run) && graph.instances[session] && <button className="text-button" onClick={() => onSelect({ type: "instance", key: session })}>Inspect session</button>}
    {agent && <button className="text-button" onClick={() => onSelect({ type: "agent", key: agent.key })}>Inspect run</button>}
    </div>
    {row.id === "toolResult" && <p>Usage reported by tool executions can include several workers. It is not the size of the text returned to Pi.</p>}
    {agent && calls && <AttemptList calls={calls} node={agent} receipts={row.samples} onSelect={onSelect} />}
    {/* The attempts show a worker's retries; only the note says that a council's total covers everyone. */}
    {row.run && (!calls || agent?.kind === "council") && <p>{runNote(agent?.kind)}</p>}
    {row.run && row.samples.length > 1 && <p>{row.samples.length} results share this ID and may be different runs.</p>}
  </div>;
}

export function UsageRows({ report, group, sort, graph, attempts, onSelect, onSamples }: Props) {
  const { instances } = graph;
  const [limit, setLimit] = useState(pageSize);
  const measure = sort === "tokens" ? "tokens" : "reported USD";
  const bySession = group === "session";
  return <>
    <div className="usage-columns usage-head" aria-hidden="true">
      <span>{headings[group]}</span><span>Tokens</span><span>Reported USD</span><span>With USD / samples</span>
    </div>
    {report.rows.slice(0, limit).map(row => {
      const { id, totals, run } = row;
      const label = row.label ?? (instances[entityKey("pi-persona", id)]?.displayName || id);
      const hint = [run && sessionLabel(instances, run.piSessionId), agentOf(graph, run)?.kind === "council" && "Council total", row.hint, bySession && label !== id && id].filter(Boolean).join(" · ");
      const part = share(totals, report.totals, sort);
      const missing = totals.samples - totals.priced;
      return <details key={id} className="usage-row">
        <summary className="usage-columns">
          <span className="usage-name"><ChevronRight size={14} /><strong>{label}</strong>
            {hint && <small>{hint}</small>}</span>
          <span>{count.format(totals.tokens)}<span className="usage-unit"> tokens</span></span>
          <span className="usage-price"><span className="sr-only">Reported USD: </span>{price(totals)}</span>
          <span className="usage-coverage" data-missing={missing > 0}>
            <span>With USD: </span>{count.format(totals.priced)} / {count.format(totals.samples)}
            {sort === "missing" && <small>{count.format(missing)} missing</small>}
          </span>
          {part && <span className="usage-share"><i><i style={{ width: `${part.ratio * 100}%` }} /></i>
            <span>{part.label} of {measure}</span></span>}
        </summary>
        <RowDetails row={row} label={label} total={report.totals.samples} graph={graph} attempts={attempts} onSelect={onSelect} onSamples={onSamples} />
      </details>;
    })}
    {report.rows.length > limit && <button className="history-more" onClick={() => setLimit(limit + pageSize)}>Show more · {limit} of {report.rows.length} {bySession ? "sessions" : "rows"}</button>}
  </>;
}
