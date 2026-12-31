import { entityKey, type GraphState } from "../../../src/reducer";
import { compareSessions } from "./insight";
import type { UsageReport } from "./report";

/** A session's display name, with its ID only when another session shares the name. */
export function sessionLabel(instances: GraphState["instances"], id: string) {
  const name = instances[entityKey("pi-persona", id)]?.displayName;
  if (!name) return id;
  const duplicate = Object.values(instances).some(other => other.producerId === "pi-persona" && other.sessionId !== id && other.displayName === name);
  return duplicate ? `${name} (${id})` : name;
}

/** Who drives volume and who drives the reported amount. It states facts side by side and never
 * a cause: output share and model prices move an average as much as the cache does. */
export function SessionInsight({ report, instances }: { report: UsageReport; instances: GraphState["instances"] }) {
  const leaders = compareSessions(report);
  if (!leaders) return null;
  const volume = sessionLabel(instances, leaders.volumeId), amount = sessionLabel(instances, leaders.amountId);
  return <p className="usage-insight">
    <b>{volume}</b> accounts for {leaders.tokenShare} of tokens. <b>{amount}</b> has the highest reported USD amount.
    {leaders.rates && ` ${amount} averages ${leaders.rates.amount} per 1M tokens, ${volume} ${leaders.rates.volume}.`}
    {leaders.rates && leaders.cached && ` ${leaders.cached} of ${volume}’s input came from cache.`}
    {leaders.partial && " Missing amounts could change the ranking."}
  </p>;
}
