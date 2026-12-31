import { counters } from "../observations";
import type { UsageBreakdown } from "./breakdown";
import { count } from "./format";
import type { UsageTotals } from "./report";

const labels = { input: "Input", output: "Output", cacheRead: "Cache read", cacheWrite: "Cache write" };

/** Reasoning is written under Output, never as a fifth segment: Output already counts it. */
export function TokenSplit({ totals, breakdown }: { totals: UsageTotals; breakdown: UsageBreakdown }) {
  const { reasoning, reasoningSamples } = breakdown;
  return <>
    <div className="token-bar" aria-hidden="true">
      {counters.map(key => <i key={key} data-counter={key} style={{ flexGrow: totals[key] }} />)}
    </div>
    <dl className="token-counts">{counters.map(key => <div data-counter={key} key={key}>
      <dt>{labels[key]}</dt><dd>{count.format(totals[key])}</dd>
      {key === "output" && reasoningSamples > 0 && <dd className="token-part">incl. {count.format(reasoning)} reasoning
        {reasoningSamples < totals.samples && ` · ${count.format(reasoningSamples)} of ${count.format(totals.samples)} samples`}</dd>}
    </div>)}</dl>
  </>;
}
