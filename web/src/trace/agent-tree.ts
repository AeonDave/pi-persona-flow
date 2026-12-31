import { entityKey, type AgentView, type GraphState } from "../../../src/reducer";
import { explicitResult, type TraceRow } from "./tool-report";

export type AgentNode = {
  key: string;
  label: string;
  /** Accessible name; carries the key only when label and session collide. */
  name: string;
  session: string;
  kind: string;
  status: string;
  /** Recorded start to recorded end; absent while the agent has not ended. */
  duration?: number;
  /** Its own tool rows, latest first. */
  calls: TraceRow[];
  failed: number;
  children: AgentNode[];
  /** Latest retained event of the whole subtree, in ingestion order; -1 when none is retained. */
  latest: number;
};

export const TREE_PAGE = 30;

/** The parent an agent names, if it is in scope and belongs to the same stream. */
function parentOf(agent: AgentView, agents: GraphState["agents"]): AgentView | undefined {
  const parent = agent.parentKey === undefined ? undefined : agents[agent.parentKey];
  return parent && parent.producerId === agent.producerId && parent.sessionId === agent.sessionId ? parent : undefined;
}

/**
 * The agents behind `rows` (all of `traceRows(graph)`, or a focused subset), linked by `parentKey` only.
 * With `ancestors`, a known parent without a row of its own still heads its subtree; a focused subset
 * passes false, so a parent outside the focus leaves its child a root.
 */
export function buildAgentTree(graph: GraphState, rows: readonly TraceRow[], ancestors: boolean) {
  const nodes = new Map<string, AgentNode>();
  const ensure = (agent: AgentView) => {
    let node = nodes.get(agent.key);
    if (!node) {
      const session = graph.instances[entityKey(agent.producerId, agent.sessionId)]?.displayName ?? agent.sessionId;
      const { key, label, kind, status, startedAt, endedAt } = agent;
      nodes.set(key, node = { key, label, name: `${label} · ${session}`, session, kind, status,
        duration: endedAt !== undefined && endedAt >= startedAt ? endedAt - startedAt : undefined,
        calls: [], failed: 0, children: [], latest: -1 });
    }
    return node;
  };
  for (const row of rows) {
    const call = row.entity.type === "tool";
    // A call belongs to the owner its own row records, never to whoever reused its ID later.
    const key = call ? row.ownerKey : row.entity.key;
    const agent = key === undefined ? undefined : graph.agents[key];
    if (!agent) continue;
    const node = ensure(agent);
    node.latest = Math.max(node.latest, row.last);
    if (!call) continue;
    node.calls.push(row);
    if (explicitResult(graph, row)?.status === "failed") node.failed++;
  }

  const parents = new Map<string, string>();
  // A Map iterator also visits entries added while it runs, which is what walks the ancestors.
  for (const key of nodes.keys()) {
    const parent = parentOf(graph.agents[key]!, graph.agents);
    if (!parent) continue;
    if (ancestors) ensure(parent);
    if (ancestors || nodes.has(parent.key)) parents.set(key, parent.key);
  }

  // No link inside a parent cycle is more credible than another: every member becomes a root.
  const walked = new Map<string, number>();
  let walk = 0;
  for (const start of nodes.keys()) {
    const path: string[] = [];
    let key: string | undefined = start;
    walk++;
    while (key !== undefined && !walked.has(key)) {
      walked.set(key, walk);
      path.push(key);
      key = parents.get(key);
    }
    if (key !== undefined && walked.get(key) === walk) {
      for (const member of path.slice(path.indexOf(key))) parents.delete(member);
    }
  }

  const roots: AgentNode[] = [];
  for (const node of nodes.values()) {
    const parent = parents.get(node.key);
    if (parent === undefined) roots.push(node);
    else nodes.get(parent)!.children.push(node);
  }
  // Parents before children, without recursion; read backwards it folds activity up each subtree.
  const ordered = [...roots];
  for (let index = 0; index < ordered.length; index++) {
    for (const child of ordered[index]!.children) ordered.push(child);
  }
  const recent = (a: AgentNode, b: AgentNode) => b.latest - a.latest || a.key.localeCompare(b.key);
  const names = new Map<string, number>();
  for (let index = ordered.length - 1; index >= 0; index--) {
    const node = ordered[index]!;
    for (const child of node.children) node.latest = Math.max(node.latest, child.latest);
    node.children.sort(recent);
    names.set(node.name, (names.get(node.name) ?? 0) + 1);
  }
  for (const node of ordered) if (names.get(node.name)! > 1) node.name = `${node.name} · ${node.key}`;
  return { roots: roots.sort(recent), size: nodes.size };
}

export type TreeLine =
  | { type: "agent"; node: AgentNode; depth: number; open: boolean }
  | { type: "call"; row: TraceRow; depth: number }
  | { type: "more"; id: string; of: "agents" | "subagents" | "calls"; depth: number; shown: number; total: number };

/** The visible lines, top to bottom: an open agent lists its subagents, then its own calls.
 * Every list is paged on its own; `limits` holds the pages a reader asked for, by `more.id`. */
export function flattenAgentTree(roots: readonly AgentNode[], isOpen: (key: string) => boolean,
  limits: Readonly<Record<string, number>> = {}): TreeLine[] {
  const lines: TreeLine[] = [];
  // Pending work, last in first out: an explicit stack so a deep chain cannot overflow.
  const pending: (TreeLine | { type: "visit"; node: AgentNode; depth: number })[] = [];
  const agents = (nodes: readonly AgentNode[], id: string, of: "agents" | "subagents", depth: number) => {
    const shown = Math.min(nodes.length, limits[id] ?? TREE_PAGE);
    if (nodes.length > shown) pending.push({ type: "more", id, of, depth, shown, total: nodes.length });
    for (let index = shown - 1; index >= 0; index--) pending.push({ type: "visit", node: nodes[index]!, depth });
  };
  agents(roots, "agents", "agents", 0);
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (next.type !== "visit") { lines.push(next); continue; }
    const { node, depth } = next;
    const open = isOpen(node.key);
    lines.push({ type: "agent", node, depth, open });
    if (!open) continue;
    const id = `calls:${node.key}`;
    const shown = Math.min(node.calls.length, limits[id] ?? TREE_PAGE);
    if (node.calls.length > shown) pending.push({ type: "more", id, of: "calls", depth: depth + 1, shown, total: node.calls.length });
    for (let index = shown - 1; index >= 0; index--) pending.push({ type: "call", row: node.calls[index]!, depth: depth + 1 });
    agents(node.children, `subagents:${node.key}`, "subagents", depth + 1);
  }
  return lines;
}
