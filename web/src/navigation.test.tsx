/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGraphState, markStale, reduceTelemetry, type GraphState } from "../../src/reducer";
import { FLOW_PRODUCER_ID, type TelemetryEvent } from "../../shared/protocol";
import App from "./App";
import * as state from "./state";

let root: Root, host: HTMLElement, graph: GraphState, wide: boolean;
const lastSeq = new Map<string, number>();
function put(type: string, payload: object, sessionId = "atlas", skip = 0) {
  const producerId = type.startsWith("flow.") ? FLOW_PRODUCER_ID : "pi-persona";
  const seq = (lastSeq.get(producerId + sessionId) ?? 0) + 1 + skip;
  lastSeq.set(producerId + sessionId, seq);
  graph = reduceTelemetry(graph, { version: 2, workspaceId: "w", sessionId, producerId, producerVersion: "3.2.1",
    type, id: `e-${seq}`, ts: 1000 * seq, seq, payload } as TelemetryEvent);
}
const usage = (piSessionId: string, extra = {}) => put("flow.usage", { piSessionId, source: "assistant", input: 100, output: 20,
  cacheRead: 0, cacheWrite: 0, costUsd: .01, ...extra }, `observer-${piSessionId}`);
function show() { act(() => root.render(<App />)); }
const named = (text: string, scope: Element = host) => [...scope.querySelectorAll<HTMLElement>("button")]
  .find(el => (el.getAttribute("aria-label") ?? el.textContent!).trim().startsWith(text));
function click(text: string, scope?: Element) {
  const button = named(text, scope);
  expect(button, text).toBeTruthy();
  act(() => button!.click());
}
const inspector = () => host.querySelector(".inspector")!;
const links = () => inspector().querySelector(".inspector-links")!;
const view = () => host.querySelector('.view-tabs [aria-pressed="true"]')!.textContent;

beforeEach(() => {
  wide = true;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: wide, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  lastSeq.clear(); graph = createGraphState();
  put("instance.started", { displayName: "Atlas", status: "active", exocomEnabled: true });
  put("instance.started", { displayName: "Orion", status: "active" }, "orion");
  put("agent.added", { id: "async:run-1", label: "Wren", kind: "subagent", status: "running" });
  put("agent.added", { id: "o", label: "Scout", kind: "subagent", status: "running" }, "orion");
  for (const [index, name] of ["read", "read", "bash"].entries()) {
    put("tool.finished", { callId: `c${index}`, agentId: "async:run-1", name, status: "done", durationMs: 5 });
  }
  put("tool.finished", { callId: "x", agentId: "o", name: "grep", status: "done" }, "orion");
  put("message.sent", { id: "m1", channel: "intercom", from: "async:run-1", to: "supervisor", kind: "note", size: 5, expectsReply: false, status: "delivered" });
  put("message.sent", { id: "m2", channel: "intercom", from: "o", to: "supervisor", kind: "note", size: 5, expectsReply: false, status: "delivered" }, "orion");
  usage("atlas"); usage("orion");
  vi.spyOn(state, "useDashboard").mockImplementation(() => ({ graph, connection: "live", cursor: graph.events.length,
    selectedWorkspaceId: "w", workspaces: [{ id: "w", label: "Demo", activeSessions: 2, lastSeenAt: 1, attentionCount: 0 }], selectWorkspace() {} }));
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("goes from any node to its own rows in every view, and back to where it started", () => {
  show();
  click("agent Wren");
  click("Trace", links());
  expect(view()).toBe("Trace");
  expect(host.querySelector(".activity-focus")!.textContent).toContain("Wren");
  expect(host.querySelector(".ledger")!.textContent).not.toContain("Scout");
  expect(document.activeElement).toBe(named("Back to Map"));
  // A second hop keeps the origin instead of stacking a history of its own.
  click("Traffic", links());
  expect(host.querySelectorAll(".route")).toHaveLength(1);
  click("Back to Map");
  expect(view()).toBe("Map");
  expect(inspector().querySelector("h2")!.textContent).toBe("Wren");
  expect(document.activeElement).toBe(named("Map"));

  click("instance Orion");
  click("Usage", links());
  expect(view()).toBe("Usage");
  expect(host.querySelector(".usage-scope")!.textContent).toContain("Orion");
  expect(host.querySelectorAll(".series-bar")).toHaveLength(1);
  click("Back to Map");
  click("Usage", host.querySelector(".view-tabs")!);
  // The hop narrowed that visit only; it never rewrote the reader's filters.
  expect(host.querySelectorAll(".series-bar")).toHaveLength(2);
});

it("closes the covering inspector on small screens, so the destination is visible", () => {
  wide = false;
  show();
  click("agent Wren"); click("Trace", links());
  expect(host.querySelector(".inspector")).toBeNull();
  click("Back to Map");
  expect(inspector().querySelector("h2")!.textContent).toBe("Wren");
});

it("offers only destinations that hold something for the node", () => {
  put("instance.started", { displayName: "Quiet", status: "active" }, "quiet");
  show();
  click("instance Quiet");
  expect(inspector().querySelector(".inspector-links")).toBeNull();
  click("instance Atlas");
  expect([...links().querySelectorAll("button")].map(button => button.textContent)).toEqual(["Trace", "Traffic", "Usage"]);
});

it("opens the calls behind a top tool, already compared with the others", () => {
  show();
  click("read", host.querySelector(".tool-mix")!);
  expect(view()).toBe("Trace");
  expect(host.querySelector('.compare-row[aria-pressed="true"]')!.textContent).toContain("read");
  expect(host.querySelector(".tool-statistics")!.textContent).toContain("Calls2");
  click("Back to Map");
  expect(view()).toBe("Map");
});

it("leads from a sample to its session and its delegated run", () => {
  usage("atlas", { source: "toolResult", receipt: { kind: "run", via: "intercom", runId: "run-1" } });
  show();
  click("Usage", host.querySelector(".view-tabs")!);
  act(() => [...host.querySelectorAll<HTMLElement>(".series-bar")].at(-1)!.click());
  const detail = host.querySelector(".series-detail")!;
  click("run-1", detail);
  expect(inspector().querySelector("h2")!.textContent).toBe("Wren");
  click("Atlas", detail);
  expect(inspector().querySelector("h2")!.textContent).toBe("Atlas");
});

it("names the silent streams and those with gaps, and opens them even when filtered out", () => {
  put("instance.heartbeat", { status: "active" }, "orion", 3);
  graph = markStale(graph, 10_000_000, 1);
  show();
  click("Trace", host.querySelector(".view-tabs")!);
  const filter = host.querySelector<HTMLSelectElement>('select[aria-label="Stream"]')!;
  act(() => { filter.value = filter.options[1]!.value; filter.dispatchEvent(new Event("change", { bubbles: true })); });
  const health = host.querySelector(".telemetry-health")!;
  expect(health.textContent).toContain("2 silent");
  expect(health.querySelector('[aria-label="Streams with sequence gaps"]')!.textContent).toBe("Orion");
  click("Orion", health.querySelector('[aria-label="Silent streams"]')!);
  expect(inspector().querySelector("h2")!.textContent).toBe("Orion");
  expect(inspector().textContent).toContain("no longer reporting");
  expect(inspector().textContent).toContain("Last reportedactive");
});

const stream = () => host.querySelector<HTMLSelectElement>('select[aria-label="Stream"]')!;
const slide = (position: number) => act(() => {
  const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(slider, String(position));
  slider.dispatchEvent(new Event("input", { bubbles: true }));
});

it("reviews a sample inside a visit without turning its scope into the reader's filter", () => {
  show();
  click("instance Orion"); click("Usage", links());
  act(() => host.querySelector<HTMLElement>(".series-bar")!.click());
  click("Review sample");
  expect(host.querySelector(".usage-scope")!.textContent).toContain("Orion");
  click("LIVE"); click("Back to Map");
  expect(stream().value).toBe("");
  expect(host.querySelectorAll(".node-instance")).toHaveLength(2);
});

it("keeps a visit and its scope while replay passes before the node existed", () => {
  show();
  click("instance Orion"); click("Usage", links()); click("REVIEW");
  slide(0);
  expect(named("Back to Map")).toBeTruthy();
  // Atlas already exists here: its data must not stand in for the missing session.
  expect(host.querySelector(".usage-scope")!.textContent).not.toContain("All sessions");
  slide(graph.events.length - 1);
  expect(host.querySelector(".usage-scope")!.textContent).toContain("Orion");
  expect(host.querySelectorAll(".series-bar")).toHaveLength(1);
});

it("opens a stream from Telemetry health and clears only the filters that hide it", () => {
  graph = markStale(graph, 10_000_000, 1);
  show();
  click("intercom", host.querySelector(".channel-filter")!);
  click("Trace", host.querySelector(".view-tabs")!);
  const health = () => host.querySelector('.telemetry-health [aria-label="Silent streams"]')!;
  click("Atlas", health()); click("Usage", links());
  click("Orion", health());
  expect(inspector().querySelector("h2")!.textContent).toBe("Orion");
  expect(host.querySelector('.channel-filter [aria-pressed="true"]')!.textContent).toBe("intercom");
  act(() => { stream().value = "pi-persona::atlas"; stream().dispatchEvent(new Event("change", { bubbles: true })); });
  click("Orion", health());
  expect(inspector().querySelector("h2")!.textContent).toBe("Orion");
  expect(stream().value).toBe("");
  expect(host.querySelector('.channel-filter [aria-pressed="true"]')!.textContent).toBe("intercom");
});

it("answers a second click on the same top tool", () => {
  show();
  click("read", host.querySelector(".tool-mix")!);
  click("All", host.querySelector('[aria-label="Trace type"]')!);
  click("read", host.querySelector(".tool-mix")!);
  expect(host.querySelector('.compare-row[aria-pressed="true"]')!.textContent).toContain("read");
});

it("forgets a chart row when the scope changes instead of blaming the position", () => {
  show();
  click("Usage", host.querySelector(".view-tabs")!);
  const row = [...host.querySelectorAll(".usage-row")].find(item => item.textContent!.includes("Atlas"))!;
  click("Show 1 sample in chart", row);
  expect(host.querySelector(".usage-filter")!.textContent).toContain("Atlas");
  act(() => { stream().value = "pi-persona::orion"; stream().dispatchEvent(new Event("change", { bubbles: true })); });
  expect(host.querySelector(".usage-filter")).toBeNull();
  expect(host.querySelectorAll(".series-bar")).toHaveLength(1);
});

it("keeps a stream's background jobs in its own Trace, and only those", () => {
  const job = (piSessionId: string, id: string) => put("flow.job", { piSessionId, tool: "timer", id, deadline: 9_000_000 }, `observer-${piSessionId}`);
  job("atlas", "timer-1"); job("orion", "timer-2");
  show();
  click("instance Orion"); click("Trace", links());
  click("Background", host.querySelector('[aria-label="Trace type"]')!);
  const jobs = host.querySelector(".job-receipts")!.textContent;
  expect(jobs).toContain("timer-2");
  expect(jobs).not.toContain("timer-1");
});

it("opens a run's own samples in Usage, and the session behind a run row", () => {
  usage("atlas", { source: "toolResult", receipt: { kind: "run", via: "intercom", runId: "run-1" } });
  show();
  click("agent Wren"); click("Usage", links());
  expect(host.querySelector(".usage-filter")!.textContent).toContain("run-1");
  expect(host.querySelectorAll(".series-bar")).toHaveLength(1);
  const row = [...host.querySelectorAll(".usage-row")].find(item => item.textContent!.includes("run-1"))!;
  click("Inspect session", row);
  expect(inspector().querySelector("h2")!.textContent).toBe("Atlas");
  // The page already shows this session's totals: the inspector does not repeat them.
  expect(inspector().querySelector(".usage-summary")).toBeNull();
  click("Back to Map");
  click("instance Atlas");
  expect(inspector().querySelector(".usage-summary")).not.toBeNull();
});

it("links message endpoints, observers and peers to the sessions they name", () => {
  put("peers.snapshot", { peers: [{ sessionId: "orion", displayName: "Orion peer", persona: "dev", model: "m", contextPercent: 3, status: "online", sent: 1, received: 2 }] });
  show();
  click("instance Atlas");
  click("Wren → Atlas", inspector());
  expect(inspector().querySelector("h2")!.textContent).toBe("Wren");
  click("Traffic", host.querySelector(".view-tabs")!);
  const route = [...host.querySelectorAll(".route")].find(item => item.textContent!.includes("m2"))!;
  click("Orion", route.querySelector("details")!);
  expect(inspector().querySelector("h2")!.textContent).toBe("Orion");
  const search = host.querySelector<HTMLInputElement>(".navigator input")!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Orion peer"); search.dispatchEvent(new Event("input", { bubbles: true })); });
  click("Orion peer", host.querySelector(".nav-list")!);
  expect(inspector().textContent).toContain("Seen byAtlas");
  click("Atlas", inspector().querySelector(".detail-list")!);
  expect(inspector().querySelector("h2")!.textContent).toBe("Atlas");
});

it("marks high context on the map like everywhere else", () => {
  put("instance.heartbeat", { contextPercent: 92 });
  put("instance.heartbeat", { contextPercent: 40 }, "orion");
  show();
  expect([...host.querySelectorAll<HTMLElement>(".node-context")].map(el => [el.textContent, el.dataset.high])).toEqual([["92%", "true"], ["40%", "false"]]);
});

it("finds peers and pages long lists instead of hiding streams", () => {
  put("peers.snapshot", { peers: [{ sessionId: "far", displayName: "Remote", persona: "dev", model: "m", contextPercent: 3, status: "online", sent: 1, received: 2 }] });
  for (let index = 0; index < 35; index++) put("instance.started", { displayName: `Many ${index}`, status: "active" }, `many-${index}`);
  show();
  expect(host.querySelectorAll(".nav-row")).toHaveLength(30);
  click("Show more", host.querySelector(".navigator")!);
  expect(host.querySelectorAll(".nav-row")).toHaveLength(37);
  const search = host.querySelector<HTMLInputElement>(".navigator input")!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "remote"); search.dispatchEvent(new Event("input", { bubbles: true })); });
  click("Remote", host.querySelector(".nav-list")!);
  expect(inspector().querySelector("h2")!.textContent).toBe("Remote");
});

it("shows every received session field in the inspector", () => {
  put("instance.stopped", { reason: "session_shutdown" });
  show();
  click("Trace", host.querySelector(".view-tabs")!);
  act(() => [...host.querySelectorAll<HTMLElement>(".nav-row")].find(row => row.textContent!.includes("Atlas"))!.click());
  expect(inspector().textContent).toContain("pi-persona 3.2.1");
  expect(inspector().textContent).toContain("Exocomenabled");
  expect(inspector().textContent).toContain("Closedsession_shutdown");
});
