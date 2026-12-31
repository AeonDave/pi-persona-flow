import type { UsageBreakdown } from "./breakdown";
import { count, usd } from "./format";
import { priceLabels } from "./report";

/** Where the amounts came from. No origin makes a total an invoice. */
export function CostOrigin({ breakdown }: { breakdown: UsageBreakdown }) {
  const { origins, interrupted } = breakdown;
  return <>
    {origins.length > 0 && <p className="cost-origin">{origins.map(origin => <span key={origin}>{priceLabels[origin]} <b>{usd(breakdown[origin])}</b></span>)}</p>}
    {interrupted > 0 && <p className="cost-origin">{count.format(interrupted)} {interrupted === 1 ? "response" : "responses"} failed or aborted. Any reported usage is included.</p>}
  </>;
}
