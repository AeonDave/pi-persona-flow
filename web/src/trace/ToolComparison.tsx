import { useState } from "react";
import { ArrowDownUp, ChevronDown } from "lucide-react";
import { formatDuration } from "../presentation";
import { compareTools, knownOutcomes, sortTools, type ToolEntry, type ToolObservation, type ToolSort } from "./tool-report";

const toolPage = 8;
const duration = (ms: number | undefined) => ms === undefined ? "—" : formatDuration(ms);

function sentence(observation: ToolObservation) {
  return observation.kind === "failures"
    ? `${observation.name} has the highest failure rate: ${observation.failed} of ${observation.known} known outcomes.`
    : `${observation.name} is the slowest on average: ${formatDuration(observation.averageMs)} over ${observation.measured} measured calls.`;
}

export function ToolComparison({ tools, selected, onSelect }: {
  tools: readonly ToolEntry[]; selected: string; onSelect: (name: string) => void;
}) {
  const [sort, setSort] = useState<ToolSort>("calls");
  const [limit, setLimit] = useState(toolPage);
  const sorted = sortTools(tools, sort);
  // The pressed row is the only way to lift its filter, so paging never hides it.
  const shown = sorted.filter((tool, index) => index < limit || tool.name === selected);
  const observations = compareTools(tools);
  return <section className="tool-comparison" aria-label="Compare tools">
    <div className="compare-title"><h3>Compare tools</h3>
      <label className="select-wrap"><ArrowDownUp size={15} />
        <select aria-label="Sort tools by" value={sort} onChange={event => setSort(event.target.value as ToolSort)}>
          <option value="calls">Calls</option><option value="failures">Failure rate</option><option value="duration">Mean duration</option>
        </select>
        <ChevronDown size={14} />
      </label>
    </div>
    {observations.length > 0 && <div className="compare-notes">
      {observations.map(observation => <p key={observation.kind}>{sentence(observation)}</p>)}
      <small>Rates need 5 known outcomes; averages need 3 measured calls.</small>
    </div>}
    <div className="compare-head" aria-hidden="true"><span>Tool</span><span>Calls</span><span>Failed / known</span><span>Mean</span><span>Longest</span></div>
    {shown.map(({ name, stats }) => {
      const known = knownOutcomes(stats);
      const summary = [`${stats.total} ${stats.total === 1 ? "call" : "calls"}`,
        known ? `${stats.failed} failed of ${known} known outcomes` : "no known outcomes",
        stats.averageMs === undefined ? "duration not measured" : `mean ${duration(stats.averageMs)}, longest ${duration(stats.longestMs)}`];
      return <button key={name} className="compare-row" aria-pressed={name === selected} aria-label={`${name}: ${summary.join(", ")}`}
        onClick={() => onSelect(name === selected ? "" : name)}>
        <span className="compare-name">{name}</span><span>{stats.total}</span>
        <span data-failed={stats.failed > 0}>{known ? `${stats.failed} / ${known}` : "—"}</span>
        <span>{duration(stats.averageMs)}</span><span>{duration(stats.longestMs)}</span>
      </button>;
    })}
    {sorted.length > shown.length && <button className="history-more" onClick={() => setLimit(limit + toolPage)}>Show more tools · {shown.length} of {sorted.length}</button>}
  </section>;
}
