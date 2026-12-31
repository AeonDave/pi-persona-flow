/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGraphState, reduceTelemetry, type GraphState } from "../../../src/reducer";
import type { TelemetryEvent } from "../../../shared/protocol";
import { TraceView } from "../Activity";

let host: HTMLElement, root: ReturnType<typeof createRoot>, graph: GraphState;
const select = vi.fn();
function put(producerId: string, type: string, payload: object) {
  const seq = (graph.lastSeq[`${producerId}::s`] ?? 0) + 1;
  graph = reduceTelemetry(graph, { version: 2, workspaceId: "0123456789abcdef01234567", sessionId: "s", producerId,
    producerVersion: "1", type, id: `e-${seq}`, ts: 1000, seq, payload } as TelemetryEvent);
}
function show(focus?: { entity: { type: "agent"; key: string } }) {
  act(() => root.render(<TraceView graph={graph} scoped={false} onSelect={select} focus={focus} />));
}
function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(b => b.textContent === label);
  expect(button, label).toBeTruthy();
  act(() => button!.click());
}
function openTools() { show(); click("Tools"); }
function recorded(producer: string, count: number) {
  put(producer, "instance.started", { displayName: "Same", status: "active" });
  put(producer, "agent.added", { id: "a", label: "Worker", kind: "subagent", status: "running" });
  for (let i = 0; i < count; i++) {
    const call = { agentId: "a", name: "read", callId: `r${i}` };
    put(producer, "tool.started", { ...call, status: "running" });
    put(producer, "tool.finished", { ...call, status: i < 2 ? "failed" : "done", ...(i < 2 ? { durationMs: 200 * i } : {}) });
  }
}
const rows = () => [...host.querySelectorAll<HTMLButtonElement>("button.trace-row")];
const stats = () => host.querySelector('[aria-label="Tool statistics"]')?.textContent;
const picker = () => host.querySelector<HTMLSelectElement>('[aria-label="Tool owner"]')!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  graph = createGraphState(); select.mockClear();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("uses only known outcomes and durations, filters exact owners and expands the selected run to its original calls", () => {
  recorded("p", 5);
  put("p", "tool.started", { callId: "pending", agentId: "a", name: "edit", status: "running" });
  recorded("q", 1);
  openTools();
  expect(stats()).toContain("3 / 6");
  expect(picker().options).toHaveLength(3);
  expect(new Set([...picker().options].map(option => option.textContent)).size).toBe(3);
  act(() => { picker().value = "p::s::a"; picker().dispatchEvent(new Event("change", { bubbles: true })); });
  expect(stats()).toContain("2 / 5");
  expect(stats()).toContain("100ms");
  expect(stats()).toContain("2 measured");
  expect(stats()).toContain("1 running");
  expect(rows()).toHaveLength(1);
  const group = host.querySelector<HTMLButtonElement>(".tool-group-toggle")!;
  expect(group.textContent).toContain("5 calls");
  act(() => group.click());
  expect(rows()).toHaveLength(6);
  act(() => rows().at(-1)!.click());
  expect(select).toHaveBeenCalledWith({ type: "tool", key: "p::s::r0" });
  put("p", "instance.stopped", { reason: "closed" }); show();
  expect(stats()).toContain("1 no outcome");
  expect(stats()).toContain("2 / 5");
});

it("folds the reading help into one closed guide and drops the general hint above Tools only", () => {
  recorded("p", 2);
  show();
  expect(host.textContent).toContain("Latest observations first.");
  expect(host.querySelector(".trace-guide")).toBeNull();
  click("Tools");
  expect(host.querySelectorAll("details.trace-guide")).toHaveLength(1);
  const guide = host.querySelector<HTMLDetailsElement>("details.trace-guide")!;
  expect(guide.open).toBe(false);
  expect(guide.querySelector("summary")?.textContent).toBe("How to read these results");
  for (const help of [
    "Latest observations first. Bars join recorded events, not elapsed time.",
    "Only reported results and durations count. Expand repeated calls from the same run to inspect them.",
  ]) {
    expect(guide.textContent).toContain(help);
    expect(host.textContent!.split(help), "shown once, inside the guide").toHaveLength(2);
  }
  click("All");
  expect(host.textContent).toContain("Latest observations first.");
});

it("never opens the latest call's inspector for an earlier invocation of the same ID", () => {
  recorded("p", 1);
  put("p", "agent.added", { id: "b", label: "New", kind: "subagent", status: "running" });
  const call = { agentId: "b", name: "write", callId: "r0" };
  put("p", "tool.started", { ...call, status: "running" });
  put("p", "tool.finished", { ...call, status: "done", durationMs: 300 });
  openTools();
  expect(stats()).toContain("1 / 2");
  expect(rows()).toHaveLength(1);
  expect(rows()[0]!.textContent).toContain("write");
  act(() => { picker().value = "p::s::a"; picker().dispatchEvent(new Event("change", { bubbles: true })); });
  expect(stats()).toContain("1 / 1");
  expect(rows()).toHaveLength(0);
  expect(host.querySelector(".prior-call")?.textContent).toContain("read");
  expect(host.querySelector(".prior-call")?.textContent).not.toContain("New");
});

it("intersects attention focus, bounds the expanded DOM and does not manufacture a rate for unfinished calls", () => {
  recorded("p", 65); recorded("q", 1);
  show({ entity: { type: "agent", key: "p::s::a" } }); click("Tools");
  expect(stats()).toContain("2 / 65");
  act(() => host.querySelector<HTMLButtonElement>(".tool-group-toggle")!.click());
  expect(rows().length).toBeGreaterThan(0);
  expect(rows().length).toBeLessThan(65);
  act(() => host.querySelector<HTMLButtonElement>(".tool-group .history-more")!.click());
  expect(rows().length).toBeGreaterThan(30);
  graph = createGraphState();
  put("z", "tool.started", { callId: "a", agentId: "u", name: "edit", status: "running" });
  show();
  expect(stats()).toContain("No known outcomes");
  expect(stats()).toContain("No measurements");
  expect(stats()).not.toContain("0%");
});

const comparison = () => host.querySelector<HTMLElement>('section[aria-label="Compare tools"]');
const compared = () => [...host.querySelectorAll<HTMLButtonElement>("button.compare-row")];
const comparedNames = () => compared().map(row => row.querySelector(".compare-name")!.textContent);
const cells = (name: string) => [...compared()[comparedNames().indexOf(name)]!.children].map(cell => cell.textContent);
function choose(label: string, value: string) {
  const select = host.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!;
  act(() => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
function calls(name: string, agentId: string, outcomes: [status: string, durationMs?: number][]) {
  outcomes.forEach(([status, durationMs], index) => {
    const call = { agentId, name, callId: `${name}-${agentId}-${index}` };
    put("p", "tool.started", { ...call, status: "running" });
    if (status !== "running") put("p", "tool.finished", { ...call, status, ...(durationMs === undefined ? {} : { durationMs }) });
  });
}
function twoTools() {
  put("p", "agent.added", { id: "a", label: "Worker", kind: "subagent", status: "running" });
  put("p", "agent.added", { id: "b", label: "Other", kind: "subagent", status: "running" });
  calls("bash", "a", [["failed", 100], ["failed", 200], ["failed", 300], ["done"], ["done"]]);
  calls("grep", "a", [["done", 2100], ["done", 2100], ["done", 2100]]);
  calls("edit", "b", [["running"]]);
}

it("offers a comparison only for two tools in scope, with dashes instead of zeros and plain sentences", () => {
  recorded("p", 3); openTools();
  expect(comparison()).toBeNull();
  graph = createGraphState(); twoTools(); show();
  expect(comparison()!.querySelector("h3")?.textContent).toBe("Compare tools");
  expect(comparison()!.querySelector(".compare-head")?.textContent).toBe("ToolCallsFailed / knownMeanLongest");
  expect(comparedNames()).toEqual(["bash", "grep", "edit"]);
  expect(cells("bash")).toEqual(["bash", "5", "3 / 5", "200ms", "300ms"]);
  expect(cells("edit")).toEqual(["edit", "1", "—", "—", "—"]);
  expect(compared()[comparedNames().indexOf("edit")]!.getAttribute("aria-label")).toBe("edit: 1 call, no known outcomes, duration not measured");
  expect(compared()[comparedNames().indexOf("bash")]!.getAttribute("aria-label")).toBe("bash: 5 calls, 3 failed of 5 known outcomes, mean 200ms, longest 300ms");
  expect(comparison()!.textContent).toContain("bash has the highest failure rate: 3 of 5 known outcomes.");
  expect(comparison()!.textContent).toContain("grep is the slowest on average: 2.1s over 3 measured calls.");
  choose("Sort tools by", "duration");
  expect(comparedNames()).toEqual(["grep", "bash", "edit"]);
  choose("Tool owner", "p::s::b");
  expect(comparison()).toBeNull();
});

it("filters statistics and calls to the pressed tool and clears on a second press", () => {
  twoTools(); openTools();
  const press = (name: string) => act(() => compared()[comparedNames().indexOf(name)]!.click());
  expect(compared().map(row => row.getAttribute("aria-pressed"))).toEqual(["false", "false", "false"]);
  press("grep");
  expect(compared()[comparedNames().indexOf("grep")]!.getAttribute("aria-pressed")).toBe("true");
  expect(stats()).toContain("0 / 3");
  expect(host.querySelector(".tool-group-toggle")?.textContent).toContain("grep");
  expect(host.querySelectorAll(".tool-group-toggle")).toHaveLength(1);
  expect(rows()).toHaveLength(0);
  expect(comparedNames()).toHaveLength(3);
  // An owner without the pressed tool must not be left behind an invisible filter.
  choose("Tool owner", "p::s::b");
  expect(rows()).toHaveLength(1);
  expect(rows()[0]!.textContent).toContain("edit");
  choose("Tool owner", "");
  expect(stats()).toContain("0 / 3");
  press("grep");
  expect(stats()).toContain("3 / 8");
  expect(compared().every(row => row.getAttribute("aria-pressed") === "false")).toBe(true);
});

it("bounds the comparison and never hides the pressed tool", () => {
  put("p", "agent.added", { id: "a", label: "Worker", kind: "subagent", status: "running" });
  for (let i = 0; i < 12; i++) calls(`tool${String(i).padStart(2, "0")}`, "a", Array.from({ length: 12 - i }, () => ["done", i + 1]));
  openTools();
  expect(compared()).toHaveLength(8);
  click("Show more tools · 8 of 12");
  expect(compared()).toHaveLength(12);
  // A fresh view, back at the first page: press the first row, then sort it off that page.
  act(() => root.unmount()); root = createRoot(host);
  openTools();
  act(() => compared()[0]!.click());
  choose("Sort tools by", "duration");
  expect(comparedNames()).toContain("tool00");
  expect(compared()).toHaveLength(9);
  expect(compared().filter(row => row.getAttribute("aria-pressed") === "true")).toHaveLength(1);
});
