/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGraphState, entityKey, fallbackInstance } from "../../src/reducer";
import type { UsageObservation } from "../../shared/protocol";
import { UsageView } from "./Usage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLElement;
const scope = { workspace: "Demo", instance: "", persona: "", channel: "all" as const, review: false, atLimit: false, hasKnownGaps: false };
const assistant: UsageObservation = { piSessionId: "atlas", source: "assistant", input: 5000, output: 2000, cacheRead: 80000, cacheWrite: 3000, costUsd: .08 };
const other: UsageObservation = { piSessionId: "orion", source: "assistant", input: 14000, output: 6000, cacheRead: 0, cacheWrite: 0, costUsd: .30 };
const tool: UsageObservation = { piSessionId: "atlas", source: "toolResult", input: 2000, output: 1000, cacheRead: 6000, cacheWrite: 1000 };
function groupBy(value: string) {
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Group usage by"]')!;
  act(() => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
const rows = () => [...host.querySelectorAll<HTMLDetailsElement>(".usage-row")];
const action = (scope: Element, text: string) => [...scope.querySelectorAll("button")].find(button => button.textContent!.includes(text));
const select = vi.fn();
const onReview = vi.fn();
const points = (samples: UsageObservation[]) => samples.map((sample, index) => ({
  key: String(index), sample, ts: index, replayable: true,
}));
function show(samples: UsageObservation[]) {
  act(() => root.render(<UsageView graph={createGraphState()} points={points(samples)} onReview={onReview} scope={scope} onSelect={select} />));
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  select.mockClear();
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("uses one set of samples for both groupings, including standalone sessions without an inspector", () => {
  show([other, assistant, tool]);
  const summary = () => host.querySelector(".usage-summary")!.textContent;
  expect(summary()).toContain("120,000");
  expect(summary()).toContain("$0.3800 · partial");
  expect(summary()).toContain("2 of 3 samples");
  const comparison = () => host.querySelector(".usage-insight")?.textContent;
  expect(comparison()).toContain("atlas accounts for 83.3% of tokens");
  expect(comparison()).toContain("orion has the highest reported USD amount");
  expect(comparison()).toContain("Missing amounts could change the ranking");
  expect(rows()).toHaveLength(2);
  const first = rows()[0]!;
  expect(first.textContent).toContain("atlas");
  expect(first.textContent).toContain("83.3%");
  expect(first.textContent).toContain("1 / 2");
  act(() => first.querySelector("summary")!.click());
  expect(first.open).toBe(true);
  expect(first.textContent).toContain("86,000");
  expect(action(first, "Inspect")).toBeUndefined();
  const sort = host.querySelector<HTMLSelectElement>('[aria-label="Sort usage by"]')!;
  act(() => { sort.value = "cost"; sort.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(rows()[0]!.textContent).toContain("orion");
  expect(rows()[0]!.textContent).toContain("78.9%");
  expect(comparison()).toContain("atlas accounts for 83.3% of tokens");
  groupBy("source");
  expect(comparison()).toBeUndefined();
  expect(rows().map(row => row.querySelector("strong")?.textContent)).toEqual(["Assistant", "Tool results"]);
  expect(rows()[1]!.textContent).toContain("Not reported");
  expect(rows()[1]!.textContent).not.toContain("0%");
  expect(summary()).toContain("120,000");
  expect(summary()).toContain("$0.3800 · partial");
});

it("leads from a row to its own samples in the chart, and back to all of them", () => {
  show([other, assistant, tool]);
  const bars = () => host.querySelectorAll(".series-bar").length;
  expect(bars()).toBe(3);
  act(() => action(rows()[0]!, "Show 2 samples in chart")!.click());
  expect(bars()).toBe(2);
  expect(host.querySelector(".usage-filter")!.textContent).toContain("Chart: atlas");
  expect(document.activeElement).toBe(host.querySelector(".usage-chart"));
  // Only the chart is narrowed: totals and rows still describe the whole scope.
  expect(host.querySelector(".usage-summary")!.textContent).toContain("120,000");
  expect(rows()).toHaveLength(2);
  // Regrouping keeps the identity that was picked, not a position in the new rows.
  groupBy("source");
  expect(bars()).toBe(2);
  show([other]);
  expect(bars()).toBe(0);
  expect(host.querySelector(".usage-filter")!.textContent).toContain("no samples in this scope");
  act(() => action(host.querySelector(".usage-filter")!, "Show all samples")!.click());
  expect(bars()).toBe(1);
  expect(host.querySelector(".usage-filter")).toBeNull();
});

it("says why fewer tokens can report more USD, and compares efficiency in each row", () => {
  show([other, assistant]);
  const insight = host.querySelector(".usage-insight")!.textContent;
  // Two facts side by side: output share and model prices also move the average.
  expect(insight).toContain("orion averages $15.00 per 1M tokens, atlas $0.89.");
  expect(insight).toContain("90.9% of atlas’s input came from cache.");
  const all = host.querySelector(".usage-ledger")!;
  const order = [...all.querySelectorAll(".usage-insight, .usage-summary, .usage-series")].map(el => el.classList[0]);
  expect(order).toEqual(["usage-insight", "usage-summary", "usage-series"]);
  const [atlas, orion] = rows();
  expect(atlas!.textContent).toContain("Input from cache 90.9%");
  expect(atlas!.textContent).toContain("Average per 1M tokens $0.89");
  expect(orion!.textContent).toContain("Input from cache 0%");
  show([tool]);
  expect(rows()[0]!.textContent).not.toContain("Average per 1M tokens");
  // One row holding every sample has nothing to narrow.
  expect(action(rows()[0]!, "in chart")).toBeUndefined();
  expect(host.textContent).not.toMatch(/saved|savings/i);
});

it("reports ended runs that have no usage receipt instead of treating them as free", () => {
  const graph = createGraphState();
  const add = (id: string, status: "done" | "working") => {
    const key = entityKey("pi-persona", "atlas", id);
    graph.agents[key] = { key, id, producerId: "pi-persona", sessionId: "atlas", label: id, kind: "subagent", status, startedAt: 1, updatedAt: 1, ...(status === "done" ? { endedAt: 1 } : {}) };
  };
  add("async:run-1", "done"); add("async:run-2", "done"); add("async:run-3", "working");
  const collected: UsageObservation = { ...tool, receipt: { kind: "run", via: "intercom", runId: "run-1" } };
  const render = (samples: UsageObservation[]) => act(() => root.render(<UsageView graph={graph} points={points(samples)} onReview={onReview} scope={scope} onSelect={select} />));
  render([collected]);
  expect(host.textContent).toContain("1 finished delegated run has no usage receipt here");
  render([]);
  expect(host.textContent).toContain("2 finished delegated runs have no usage receipt here");
});

it("states what uncollected runs spent without adding it, and leads to them", () => {
  const graph = createGraphState();
  const counters = { output: 0, cacheRead: 0, cacheWrite: 0 };
  const add = (id: string, attempts?: object[]) => {
    const key = entityKey("pi-persona", "atlas", id);
    graph.agents[key] = { key, id, producerId: "pi-persona", sessionId: "atlas", label: `Label ${id}`, kind: "subagent", status: "done", startedAt: 1, updatedAt: 1, endedAt: 1, ...(attempts ? { attempts } : {}) } as never;
    return key;
  };
  const known = add("async:run-1", [{ attempt: 1, status: "failed", failureKind: "provider", model: "x/m", input: 900, ...counters, costUsd: .5 }]);
  add("async:run-2");
  add("async:run-3", [{ attempt: 1, status: "failed", failureKind: "timeout", model: "x/m", input: 7, ...counters }, { attempt: 2, status: "done", model: "y/m", input: 3, ...counters }]);
  const collected: UsageObservation = { ...tool, input: 10, output: 0, cacheRead: 0, cacheWrite: 0, receipt: { kind: "run", via: "intercom", runId: "run-3" } };
  act(() => root.render(<UsageView graph={graph} points={points([collected])} onReview={onReview} scope={scope} onSelect={select} />));
  const notice = host.querySelector(".usage-uncollected")!;
  expect(notice.textContent).toContain("2 finished delegated runs have no usage receipt here");
  expect(notice.textContent).toContain("Attempts of 1 of them report 900 tokens · $0.5000");
  expect(notice.textContent).toContain("Not added to the totals");
  expect(host.querySelector(".usage-summary")!.textContent).not.toContain("900");
  act(() => action(notice, "Label async:run-1")!.click());
  expect(select).toHaveBeenCalledWith({ type: "agent", key: known });
  groupBy("run");
  const row = rows()[0]!;
  expect([...row.querySelectorAll(".attempt")].map(item => item.textContent)).toEqual(["1failed · timeoutx/m7 tokensNo USD", "2doney/m3 tokensNo USD"]);
  expect(row.textContent).toContain("Already counted in the result above");
  expect(row.textContent).not.toContain("can include retries");
  expect([...row.querySelectorAll("p")].filter(item => !item.textContent!.trim())).toHaveLength(0);
  // Members explain a council's total; that it covers all of them still has to be said.
  graph.agents = { ...graph.agents, [entityKey("pi-persona", "atlas", "async:run-3")]: { ...graph.agents[entityKey("pi-persona", "atlas", "async:run-3")]!, kind: "council" } };
  act(() => root.render(<UsageView graph={{ ...graph }} points={points([collected])} onReview={onReview} scope={scope} onSelect={select} />));
  expect(rows()[0]!.textContent).toContain("Total for every council member");
  graph.agents[known]!.attempts![0]!.attempt = 2;
  act(() => root.render(<UsageView graph={{ ...graph, agents: { ...graph.agents } }} points={points([collected])} onReview={onReview} scope={scope} onSelect={select} />));
  expect(host.querySelector(".usage-uncollected")!.textContent).toContain("report at least 900 tokens");
});

it("explains the share of observed tokens without claiming cache savings or a request hit rate", () => {
  show([assistant, other, tool]);
  expect(host.querySelector(".token-explanation")?.textContent).toContain("Cache reads account for 71.7% of observed tokens");
  show([{ ...assistant, input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }]);
  expect(host.querySelector(".token-explanation")).toBeNull();
  show([{ ...assistant, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }]);
  expect(host.querySelector(".token-explanation")).toBeNull();
  expect(host.querySelector(".usage-summary")?.textContent).toContain("Zero reported");
});

it("shows the answering model, price origin and reasoning without a fifth counter or a borrowed attribution", () => {
  const route = { provider: "openrouter", model: "z-ai/glm-5.3:free", basis: "response" as const };
  show([{ ...assistant, route, reasoning: 1500, costSource: "provider" }, { ...other, outcome: "error", costSource: "catalog" }, tool]);
  const summary = host.querySelector(".usage-summary")!;
  expect(summary.textContent).toContain("incl. 1,500 reasoning · 1 of 3 samples");
  expect(summary.textContent).toContain("Provider-reported $0.0800");
  expect(summary.textContent).toContain("Catalog-priced $0.3000");
  expect(summary.textContent).toContain("1 response failed or aborted");
  expect(summary.textContent).toContain("120,000");
  expect(summary.querySelectorAll(".token-bar i")).toHaveLength(4);
  groupBy("model");
  expect(rows().map(row => row.querySelector("strong")?.textContent)).toEqual(["openrouter / z-ai/glm-5.3:free", "Assistant", "Tool results"]);
  expect(rows()[2]!.textContent).toContain("Not attributed to a model");
});

it("opens a collected run by its exact agent key and says what a run receipt cannot tell", () => {
  const graph = createGraphState();
  const key = entityKey("pi-persona", "atlas", "async:run-1");
  graph.agents[key] = { key, id: "async:run-1", producerId: "pi-persona", sessionId: "atlas", label: "Wren", kind: "subagent", status: "done", startedAt: 1, updatedAt: 1 };
  const run = (piSessionId: string) => ({ ...tool, piSessionId, receipt: { kind: "run", via: "intercom", runId: "run-1" } as const });
  const render = () => act(() => root.render(<UsageView graph={graph} points={points([assistant, run("atlas"), run("atlas"), run("orion")])} onReview={onReview} scope={scope} onSelect={select} />));
  render();
  groupBy("run");
  const [, shared, foreign] = rows();
  expect(shared!.textContent).toContain("2 results share this ID");
  expect(shared!.textContent).toContain("can include retries on other models");
  expect(shared!.textContent).not.toContain("council");
  expect(action(foreign!, "Inspect")).toBeUndefined();
  expect(foreign!.textContent).toContain("one worker or a whole council");
  act(() => action(shared!, "Inspect run")!.click());
  expect(select).toHaveBeenCalledWith({ type: "agent", key });
  // Collecting a council yields the same receipt as one worker; only its node tells them apart.
  graph.agents = { [key]: { ...graph.agents[key]!, kind: "council" } };
  render();
  expect(rows()[1]!.querySelector("small")!.textContent).toContain("Council total");
  expect(rows()[1]!.textContent).toContain("Total for every council member");
  expect(rows()[1]!.textContent).not.toContain("retries on other models");
});

it("never picks an arbitrary leader for a tie or treats missing amounts as zero", () => {
  const tied = { ...other, input: 84000 };
  for (const samples of [[assistant, tied], [assistant, { ...other, costUsd: .08 }], [assistant, { ...other, costUsd: .080000000001 }], [{ ...assistant, costUsd: undefined }, other], [assistant, { ...other, costUsd: undefined }]]) {
    show(samples);
    expect(host.querySelector(".usage-insight")).toBeNull();
  }
});

it("keeps empty, missing, zero, and tiny reported amounts distinct", () => {
  show([]);
  expect(host.textContent).toContain("No usage reported");
  expect(host.querySelector(".usage-summary")).toBeNull();
  show([tool]);
  expect(host.textContent).toContain("Not reported");
  expect(host.textContent).not.toContain("$0.0000");
  show([{ ...tool, costUsd: 0 }]);
  expect(host.textContent).toContain("$0.0000");
  expect(host.textContent).toContain("1 of 1");
  expect(host.textContent).not.toContain("partial");
  show([{ ...tool, costUsd: .000001 }]);
  expect(host.textContent).toContain("<$0.0001");
});

it("does not round a small contributor away or invent a share of a zero total", () => {
  show([{ ...assistant, input: 1, output: 0, cacheRead: 0, cacheWrite: 0 }, other]);
  expect(rows()[0]!.textContent).toContain(">99.9%");
  expect(rows()[1]!.textContent).toContain("<0.1%");
  show([{ ...assistant, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 }]);
  expect(host.querySelector(".usage-share")).toBeNull();
});

it("sorts before pagination and keeps reported amounts and missing counts visible in the expanded list", () => {
  const samples = Array.from({ length: 31 }, (_, i) => ({ ...tool, piSessionId: `session-${i}`, input: i }));
  show(samples);
  expect(rows()).toHaveLength(30);
  expect(rows()[0]!.textContent).toContain("session-30");
  const sort = host.querySelector<HTMLSelectElement>('[aria-label="Sort usage by"]')!;
  act(() => { sort.value = "missing"; sort.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(rows()[0]!.textContent).toContain("1 missing");
  act(() => host.querySelector<HTMLButtonElement>(".history-more")!.click());
  expect(rows()).toHaveLength(31);
  expect(host.querySelector(".history-more")).toBeNull();
  expect(rows()[30]!.textContent).toContain("0 / 1");
});

it("keeps context separate from usage, with the selected scope and window evidence even when no samples exist", () => {
  const graph = createGraphState();
  const instance = entityKey("pi-persona", "atlas");
  graph.instances[instance] = { ...fallbackInstance("pi-persona", "atlas", 1), displayName: "Atlas", contextPercent: 92 };
  const filtered = { ...scope, instance, persona: "dev", channel: "exocom" as const, review: true, atLimit: true, hasKnownGaps: true };
  const render = (samples: UsageObservation[]) => act(() => root.render(<UsageView graph={graph} points={points(samples)} onReview={onReview} scope={filtered} onSelect={select} />));
  render([]);
  for (const word of ["Demo", "Review", "Atlas", "dev", "92%", "90%", "messages only", "limit", "gaps", "No usage reported"]) {
    expect(host.textContent).toContain(word);
  }
  act(() => root.render(<UsageView graph={createGraphState()} points={[]} onReview={onReview} scope={filtered} onSelect={select} />));
  expect(host.textContent).toContain("No session matches these filters");
  render([assistant]);
  act(() => rows()[0]!.querySelector("summary")!.click());
  act(() => action(rows()[0]!, "Inspect session")!.click());
  expect(select).toHaveBeenCalledWith({ type: "instance", key: instance });
  show([assistant]);
  expect(host.textContent).not.toContain("92%");
});
