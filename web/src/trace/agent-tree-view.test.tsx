/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGraphState, reduceTelemetry, type GraphState } from "../../../src/reducer";
import type { TelemetryEvent } from "../../../shared/protocol";
import { TraceView } from "../Activity";

let host: HTMLElement, root: ReturnType<typeof createRoot>, graph: GraphState;
const select = vi.fn();
function put(type: string, payload: object) {
  const seq = (graph.lastSeq["p::s"] ?? 0) + 1;
  graph = reduceTelemetry(graph, { version: 2, workspaceId: "0123456789abcdef01234567", sessionId: "s", producerId: "p",
    producerVersion: "1", type, id: `e-${seq}`, ts: seq * 1000, seq, payload } as TelemetryEvent);
}
type Focus = { entity: { type: "agent" | "tool" | "instance"; key: string }; toolKeys?: readonly string[] };
function show(focus?: Focus) { act(() => root.render(<TraceView graph={graph} scoped={false} onSelect={select} focus={focus} />)); }
const button = (label: string) => [...host.querySelectorAll("button")].find(item => item.textContent === label)!;
const press = (element: HTMLElement) => act(() => element.click());
const agents = () => [...host.querySelectorAll<HTMLButtonElement>("button.agent-row")];
const agentNames = () => agents().map(row => row.querySelector("b")!.textContent);
const toggles = () => [...host.querySelectorAll<HTMLButtonElement>("button.agent-toggle")];
const calls = () => [...host.querySelectorAll<HTMLButtonElement>("button.trace-row")];
const title = () => host.querySelector(".ledger-title span")!.textContent;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  graph = createGraphState(); select.mockClear();
  put("instance.started", { displayName: "North", status: "active" });
  put("agent.added", { id: "main", label: "Main", kind: "main", status: "running" });
  put("agent.added", { id: "kid", label: "Scout", kind: "subagent", status: "running", parentId: "main" });
  put("tool.started", { callId: "m1", agentId: "main", name: "bash", status: "running" });
  put("tool.finished", { callId: "m1", agentId: "main", name: "bash", status: "failed", durationMs: 4 });
  put("tool.started", { callId: "k1", agentId: "kid", name: "grep", status: "running" });
  put("tool.started", { callId: "lost", agentId: "nobody", name: "edit", status: "running" });
  put("agent.removed", { id: "kid", status: "done" });
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("shows a collapsed tree under Agents and reveals subagents and own calls on demand", () => {
  show();
  expect(calls()).toHaveLength(5); // two agent rows and three calls
  press(button("Agents"));
  expect(title()).toBe("2 agents");
  expect(host.querySelector('[aria-label="Agent tree"]')).toBeTruthy();
  expect(agentNames()).toEqual(["Main"]);
  expect(agents()[0]!.textContent).toContain("running");
  expect(agents()[0]!.textContent).toContain("North · main · 1 call · 1 failed · 1 subagent · —");
  expect(agents()[0]!.querySelector("[data-failed]")?.textContent).toBe("1 failed");
  expect(calls()).toHaveLength(0);
  const toggle = toggles()[0]!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(toggle.getAttribute("aria-label")).toBe("Show subagents and calls of Main · North");
  press(toggle);
  expect(toggles()[0]!.getAttribute("aria-expanded")).toBe("true");
  expect(agentNames()).toEqual(["Main", "Scout"]);
  expect(agents()[1]!.textContent).toContain("done");
  expect(agents()[1]!.textContent).toContain("North · subagent · 1 call · 0 subagents · 5.0s");
  expect(agents()[1]!.querySelector("[data-failed]")).toBeNull();
  expect([...host.querySelectorAll('[role="listitem"]')].map(item => item.getAttribute("aria-level"))).toEqual(["1", "2", "2"]);
  expect(calls().map(row => row.querySelector("b")!.textContent)).toEqual(["bash"]);
  press(toggles()[1]!);
  expect(calls().map(row => row.querySelector("b")!.textContent)).toEqual(["grep", "bash"]);
  expect(host.textContent).not.toContain("edit");
  press(agents()[1]!);
  expect(select).toHaveBeenLastCalledWith({ type: "agent", key: "p::s::kid" });
  press(calls()[1]!);
  expect(select).toHaveBeenLastCalledWith({ type: "tool", key: "p::s::m1" });
  press(toggles()[0]!);
  expect(agentNames()).toEqual(["Main"]);
  expect(calls()).toHaveLength(0);
});

it("keeps the initial view flat and chronological, unowned calls included", () => {
  show();
  expect(button("All").getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector('[aria-label="Agent tree"]')).toBeNull();
  expect(calls().map(row => row.querySelector("b")!.textContent)).toEqual(["Scout", "edit", "grep", "bash", "Main"]);
});

it("opens the precise focus inside the tree and scopes it to the focused evidence", () => {
  show({ entity: { type: "tool", key: "p::s::k1" } });
  press(button("Agents"));
  expect(title()).toBe("1 agent");
  expect(agentNames()).toEqual(["Scout"]);
  expect(calls().map(row => row.querySelector("b")!.textContent)).toEqual(["grep"]);
  press(toggles()[0]!);
  expect(calls()).toHaveLength(0);
  act(() => root.unmount()); root = createRoot(host);
  show({ entity: { type: "agent", key: "p::s::main" } });
  press(button("Agents"));
  expect(agentNames()).toEqual(["Main"]);
  expect(calls().map(row => row.querySelector("b")!.textContent)).toEqual(["bash"]);
  act(() => root.unmount()); root = createRoot(host);
  show({ entity: { type: "tool", key: "p::s::lost" } });
  press(button("Agents"));
  expect(title()).toBe("0 agents");
  expect(host.textContent).toContain("No agents in this view. Calls without a known agent stay in All and Tools.");
  press(button("All"));
  expect(calls()).toHaveLength(1);
});

it("pages a long call list under its agent", () => {
  for (let i = 0; i < 40; i++) put("tool.started", { callId: `x${i}`, agentId: "main", name: "read", status: "running" });
  show(); press(button("Agents")); press(toggles()[0]!);
  expect(calls()).toHaveLength(30);
  press(button("Show more calls · 30 of 41"));
  expect(calls()).toHaveLength(41);
});

it("says when counts cover only a precise focus, and treats a stream focus as the whole stream", () => {
  const hint = "Counts cover the focused evidence only.";
  show({ entity: { type: "agent", key: "p::s::main" } });
  press(button("Agents"));
  expect(host.textContent).toContain(hint);
  act(() => root.unmount()); root = createRoot(host);
  // Main's own events have rolled out of the retained log; it is still Scout's known parent in this stream.
  graph = { ...graph, events: graph.events.filter(event => !["main", "m1"].includes(String((event.payload as { id?: string; callId?: string }).id
    ?? (event.payload as { callId?: string }).callId))) };
  show({ entity: { type: "instance", key: "p::s" } });
  press(button("Agents"));
  expect(agentNames()).toEqual(["Main"]);
  expect(toggles()[0]!.getAttribute("aria-expanded")).toBe("false");
  expect(host.textContent).not.toContain(hint);
});
