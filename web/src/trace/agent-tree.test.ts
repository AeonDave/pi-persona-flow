import { describe, expect, it } from "vitest";
import type { TelemetryEvent } from "../../../shared/protocol";
import { createGraphState, reduceTelemetry, type GraphState } from "../../../src/reducer";
import { traceRows } from "../observations";
import { buildAgentTree, flattenAgentTree, TREE_PAGE, type AgentNode } from "./agent-tree";

type Step = [type: string, payload: object, producerId?: string];

/** Contiguous sequences per stream; wall clocks run backwards so time can never order anything. */
function record(...steps: Step[]): GraphState {
  const seqs = new Map<string, number>();
  return steps.reduce((graph, [type, payload, producerId = "p"], index) => {
    const seq = (seqs.get(producerId) ?? 0) + 1;
    seqs.set(producerId, seq);
    return reduceTelemetry(graph, { version: 2, id: `e${index}`, producerId, producerVersion: "1", sessionId: "s",
      workspaceId: "0123456789abcdef01234567", ts: 100_000 - index * 999, seq, type, payload } as TelemetryEvent);
  }, createGraphState());
}

const add = (id: string, parentId?: string, producerId?: string): Step =>
  ["agent.added", { id, label: id, kind: "subagent", status: "running", ...(parentId ? { parentId } : {}) }, producerId];
const start = (callId: string, agentId: string, producerId?: string): Step =>
  ["tool.started", { callId, agentId, name: "read", status: "running" }, producerId];
const finish = (callId: string, agentId: string, status = "done", producerId?: string): Step =>
  ["tool.finished", { callId, agentId, name: "read", status, durationMs: 5 }, producerId];

const tree = (graph: GraphState, rows = traceRows(graph), ancestors = true) => buildAgentTree(graph, rows, ancestors);
type Shape = [label: string, ...children: Shape[]];
const shape = (nodes: AgentNode[]): Shape[] => nodes.map(node => [node.label, ...shape(node.children)]);
const all = () => true;

describe("agent tree", () => {
  it("nests by parentKey and orders roots and siblings by the latest activity of the whole subtree", () => {
    const graph = record(add("main"), add("idle"), add("old", "main"), add("young", "main"), add("grandchild", "old"),
      start("1", "grandchild"));
    const { roots, size } = tree(graph);
    expect(shape(roots)).toEqual([["main", ["old", ["grandchild"]], ["young"]], ["idle"]]);
    expect(size).toBe(5);
    expect(roots[0]!.latest).toBe(5);
  });

  it("summarizes state, recorded duration, own calls, explicit failures and direct children", () => {
    const graph = record(add("main"), add("child", "main"), start("1", "main"), finish("1", "main", "failed"),
      start("2", "main"), finish("2", "main"), start("3", "main"), start("4", "child"), finish("4", "child", "failed"),
      ["agent.removed", { id: "child", status: "done" }]);
    const [main] = tree(graph).roots;
    expect(main).toMatchObject({ status: "running", failed: 1 });
    expect(main!.duration).toBeUndefined();
    expect(main!.calls.map(row => row.entity.key)).toEqual(["p::s::3", "p::s::2", "p::s::1"]);
    expect(main!.children).toHaveLength(1);
    expect(main!.children[0]).toMatchObject({ status: "done", failed: 1 });
    // Wall clocks run backwards here: an end before its start is not a duration.
    expect(main!.children[0]!.duration).toBeUndefined();
    const forward = { ...graph, agents: { ...graph.agents, "p::s::child": { ...graph.agents["p::s::child"]!, startedAt: 1, endedAt: 1201 } } };
    expect(tree(forward).roots[0]!.children[0]!.duration).toBe(1200);
    // A folded status is not an explicit failure.
    const folded = { ...graph, tools: { ...graph.tools, "p::s::3": { ...graph.tools["p::s::3"]!, status: "failed" } } };
    expect(tree(folded).roots[0]!.failed).toBe(1);
  });

  it("keeps same-named agents of different streams apart and tells them apart by key", () => {
    const graph = record(add("main"), add("main", undefined, "q"), add("kid", "main", "q"), start("1", "main", "q"));
    const { roots } = tree(graph);
    expect(shape(roots)).toEqual([["main", ["kid"]], ["main"]]);
    expect(roots.map(node => node.key)).toEqual(["q::s::main", "p::s::main"]);
    expect(new Set(roots.map(node => node.name)).size).toBe(2);
    expect(roots[1]!.calls).toEqual([]);
    const crossed = { ...graph, agents: { ...graph.agents, "p::s::main": { ...graph.agents["p::s::main"]!, parentKey: "q::s::main" } } };
    expect(tree(crossed).roots).toHaveLength(2);
  });

  it("re-roots an agent whose parent is unknown or outside the scope", () => {
    expect(shape(tree(record(add("kid", "never"))).roots)).toEqual([["kid"]]);
    const graph = record(add("main"), add("kid", "main"), start("1", "kid"));
    const own = traceRows(graph).filter(row => row.ownerKey === "p::s::kid" || row.entity.key === "p::s::kid");
    expect(shape(tree(graph, own, false).roots)).toEqual([["kid"]]);
    expect(tree(graph, [], false)).toEqual({ roots: [], size: 0 });
  });

  it("keeps a known ancestor whose own events are no longer retained, without inventing activity", () => {
    const graph = record(add("main"), add("mid", "main"), add("leaf", "mid"), start("1", "leaf"));
    const rolled = { ...graph, events: graph.events.slice(2) };
    const { roots } = tree(rolled);
    expect(shape(roots)).toEqual([["main", ["mid", ["leaf"]]]]);
    expect(roots[0]).toMatchObject({ latest: 1, calls: [] });
  });

  it("shows each member of a parent cycle once, as a root, with the rest of its subtree", () => {
    const cyclic = record(add("a"), add("b", "a"), add("c", "b"), add("leaf", "a"), add("self", "self"),
      ["agent.updated", { id: "a", patch: { parentId: "c" } }]);
    const { roots, size } = tree(cyclic);
    expect(size).toBe(5);
    expect(roots.map(node => node.label).sort()).toEqual(["a", "b", "c", "self"]);
    expect(roots.find(node => node.label === "a")!.children.map(node => node.label)).toEqual(["leaf"]);
    expect(flattenAgentTree(roots, all).filter(line => line.type === "agent")).toHaveLength(5);
  });

  it("walks a very deep chain without recursion", () => {
    const depth = 30_000;
    const agents = Object.fromEntries(Array.from({ length: depth }, (_, i) => [`p::s::${i}`, { key: `p::s::${i}`,
      producerId: "p", sessionId: "s", label: `${i}`, kind: "subagent", status: "running", startedAt: 0, updatedAt: 0,
      ...(i ? { parentKey: `p::s::${i - 1}` } : {}) }]));
    const graph = { ...createGraphState(), agents } as unknown as GraphState;
    const rows = [{ last: 7, entity: { type: "agent" as const, key: `p::s::${depth - 1}` }, label: "x", status: "running", owner: "s" }];
    const { roots, size } = tree(graph, rows);
    expect(size).toBe(depth);
    expect(roots[0]!.latest).toBe(7);
    const lines = flattenAgentTree(roots, all);
    expect(lines).toHaveLength(depth);
    expect(lines.at(-1)!.depth).toBe(depth - 1);
  });

  it("files every call once under its recorded owner and leaves unowned calls out", () => {
    const graph = record(add("a"), add("b"), start("1", "a"), finish("1", "a", "failed"), start("1", "b"), finish("1", "b"),
      start("2", "supervisor"), finish("2", "supervisor"));
    const rows = traceRows(graph);
    const { roots, size } = tree(graph, rows);
    expect(size).toBe(2);
    const calls = roots.flatMap(node => node.calls);
    expect(new Set(calls).size).toBe(calls.length);
    expect(calls).toHaveLength(2);
    expect(roots.find(node => node.label === "a")).toMatchObject({ failed: 1, calls: [{ prior: true }] });
    expect(roots.find(node => node.label === "b")).toMatchObject({ failed: 0, calls: [{ status: "done" }] });
  });
});

describe("agent tree lines", () => {
  const graph = record(add("main"), add("kid", "main"), start("1", "main"), start("2", "kid"));
  const { roots } = tree(graph);
  const read = (lines: ReturnType<typeof flattenAgentTree>) => lines.map(line => line.type === "agent" ? `${line.depth} ${line.node.label}`
    : line.type === "call" ? `${line.depth} call ${line.row.entity.key.split("::").at(-1)}` : `${line.depth} more ${line.of} ${line.shown}/${line.total}`);

  it("shows only open branches: subagents first, then the agent's own calls", () => {
    expect(read(flattenAgentTree(roots, () => false))).toEqual(["0 main"]);
    expect(read(flattenAgentTree(roots, key => key === "p::s::main"))).toEqual(["0 main", "1 kid", "1 call 1"]);
    expect(read(flattenAgentTree(roots, all))).toEqual(["0 main", "1 kid", "2 call 2", "1 call 1"]);
  });

  it("bounds roots, subagents and calls separately, each with its own continuation", () => {
    const many = (count: number, prefix: string, parentId?: string) => Array.from({ length: count }, (_, i) => add(`${prefix}${i}`, parentId));
    const big = record(...many(TREE_PAGE + 1, "root"), ...many(TREE_PAGE + 2, "kid", "root0"),
      ...Array.from({ length: TREE_PAGE + 3 }, (_, i) => start(`${i}`, "root0")));
    const forest = tree(big).roots;
    const open = (key: string) => key === "p::s::root0";
    const lines = flattenAgentTree(forest, open);
    const more = lines.filter(line => line.type === "more");
    expect(more.map(line => [line.of, line.depth, line.shown, line.total])).toEqual([
      ["subagents", 1, TREE_PAGE, TREE_PAGE + 2], ["calls", 1, TREE_PAGE, TREE_PAGE + 3], ["agents", 0, TREE_PAGE, TREE_PAGE + 1],
    ]);
    const limits = Object.fromEntries(more.map(line => [line.id, line.shown + TREE_PAGE]));
    const expanded = flattenAgentTree(forest, open, limits);
    expect(expanded.filter(line => line.type === "more")).toEqual([]);
    expect(expanded).toHaveLength(2 * TREE_PAGE + 3 + TREE_PAGE + 3);
  });
});
