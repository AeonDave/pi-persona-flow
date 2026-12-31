import { expect, it } from "vitest";
import type { UsageObservation } from "../../../shared/protocol";
import { createGraphState, entityKey, type AgentView, type AttemptView, type GraphState } from "../../../src/reducer";
import { attemptsByNode, reconcile, uncollected } from "./attempts";

const attempt = (number: number, input: number, extra: Partial<AttemptView> = {}): AttemptView =>
  ({ attempt: number, status: "done", input, output: 0, cacheRead: 0, cacheWrite: 0, ...extra });
function graphOf(...nodes: [id: string, parent: string | undefined, attempts?: AttemptView[], extra?: Partial<AgentView>][]): GraphState {
  const graph = createGraphState();
  for (const [id, parent, attempts, extra] of nodes) {
    const key = entityKey("pi-persona", "s", id);
    graph.agents[key] = { key, id, producerId: "pi-persona", sessionId: "s", label: id, kind: "subagent", status: "done", startedAt: 1, updatedAt: 2, endedAt: 2,
      ...(parent ? { parentKey: entityKey("pi-persona", "s", parent) } : {}), ...(attempts ? { attempts } : {}), ...extra };
  }
  return graph;
}
const key = (id: string) => entityKey("pi-persona", "s", id);
const receipt = (runId: string, input: number, costUsd?: number): UsageObservation => ({ piSessionId: "s", source: "toolResult", input, output: 0, cacheRead: 0, cacheWrite: 0,
  receipt: { kind: "run", via: "intercom", runId }, ...(costUsd === undefined ? {} : { costUsd }) });

it("gives a run its members' attempts, but never those of a run launched inside it", () => {
  const { agents } = graphOf(
    ["async:run-1", undefined], ["async:run-1/critic", "async:run-1", [attempt(1, 10), attempt(2, 5)]], ["async:run-1/judge", "async:run-1", [attempt(1, 7)]],
    ["async:run-2", "async:run-1", [attempt(1, 100)]], ["strategy:x", undefined], ["strategy:x/a", "strategy:x", [attempt(1, 3)]]);
  const calls = attemptsByNode(agents);
  expect(calls.get(key("async:run-1"))!.totals).toMatchObject({ tokens: 22, samples: 3 });
  expect(calls.get(key("async:run-1/critic"))!.rows.map(row => row.attempt.attempt)).toEqual([1, 2]);
  expect(calls.get(key("async:run-2"))!.totals.tokens).toBe(100);
  expect(calls.get(key("strategy:x"))!.totals.tokens).toBe(3);
});

it("survives a parent cycle and counts attempts that were not retained", () => {
  const { agents } = graphOf(["a", "b", [attempt(3, 1), attempt(5, 1)]], ["b", "a"]);
  const calls = attemptsByNode(agents);
  expect(calls.get(key("a"))!.missing).toBe(3);
  expect(calls.get(key("b"))!.rows).toHaveLength(2);
});

it("does not call a total partial because of an attempt that used nothing", () => {
  const of = (...attempts: AttemptView[]) => attemptsByNode(graphOf(["async:run-1", undefined, attempts]).agents).get(key("async:run-1"))!;
  const refused = of(attempt(1, 0, { status: "failed", failureKind: "unknown-model" }), attempt(2, 10, { costUsd: .1 }));
  expect(refused.rows).toHaveLength(2);
  expect(refused.totals).toMatchObject({ tokens: 10, priced: 1, samples: 1 });
  expect(of(attempt(1, 5), attempt(2, 10, { costUsd: .1 })).totals).toMatchObject({ priced: 1, samples: 2 });
});

it("compares attempts with the receipt without ever adding the two", () => {
  const calls = attemptsByNode(graphOf(["async:run-1", undefined, [attempt(1, 100, { costUsd: .1 }), attempt(2, 40, { costUsd: .2 })]]).agents).get(key("async:run-1"))!;
  expect(reconcile(calls, [])).toBe("unreported");
  // Binary fractions: .1 + .2 is not .3, and must not look like a discrepancy.
  expect(reconcile(calls, [receipt("run-1", 140, .3)])).toBe("included");
  expect(reconcile(calls, [receipt("run-1", 140, .5)])).toBe("different");
  expect(reconcile(calls, [receipt("run-1", 100, .3)])).toBe("different");
  // A receipt cannot price what an attempt could not: absence is not a difference.
  expect(reconcile(calls, [receipt("run-1", 140)])).toBe("included");
  const partial = attemptsByNode(graphOf(["async:run-1", undefined, [attempt(2, 40)]]).agents).get(key("async:run-1"))!;
  expect(reconcile(partial, [receipt("run-1", 140)])).toBe("incomplete");
});

it("treats pruned members as missing, and claims nothing for a node whose attempts are all gone", () => {
  const calls = attemptsByNode(graphOf(["async:run-1", undefined, undefined, { attemptsDropped: 2 }], ["async:run-1/judge", "async:run-1", [attempt(1, 7)]],
    ["async:run-2", undefined, undefined, { attemptsDropped: 1 }]).agents);
  expect(calls.get(key("async:run-1"))!.missing).toBe(2);
  expect(calls.get(key("async:run-1/judge"))!.missing).toBe(0);
  expect(reconcile(calls.get(key("async:run-1"))!, [receipt("run-1", 7)])).toBe("incomplete");
  expect(calls.has(key("async:run-2"))).toBe(false);
});

it("totals what uncollected runs report, and says for how many it knows", () => {
  const graph = graphOf(["async:run-1", undefined, [attempt(1, 100, { costUsd: .5 })]], ["async:run-2", undefined],
    ["async:run-3", undefined, [attempt(1, 9)]], ["async:run-4", undefined, [attempt(1, 1000)], { status: "running", endedAt: undefined }]);
  const found = uncollected(graph, [receipt("run-3", 9)]);
  expect(found.runs.map(run => run.id)).toEqual(["async:run-1", "async:run-2"]);
  expect(found).toMatchObject({ known: 1, missing: 0, totals: { tokens: 100, cost: .5 } });
  graph.agents[key("async:run-1")]!.attempts![0]!.attempt = 3;
  expect(uncollected(graph, [])).toMatchObject({ missing: 2 });
});
