/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGraphState, reduceTelemetry, type GraphState } from "../../src/reducer";
import { FLOW_PRODUCER_ID, type TelemetryEvent } from "../../shared/protocol";
import App from "./App";
import * as state from "./state";

let root: Root, host: HTMLElement, graph: GraphState, workspace: string;
const reports = [{ id: "alpha", label: "First", activeSessions: 1, lastSeenAt: 1, attentionCount: 1 },
  { id: "beta", label: "Second", activeSessions: 1, lastSeenAt: 1, attentionCount: 1 }];
function put(type: string, payload: object, sessionId = "s", sequence?: number) {
  const producerId = type === "flow.usage" ? FLOW_PRODUCER_ID : "pi-persona";
  const seq = sequence ?? (graph.lastSeq[`${producerId}::${sessionId}`] ?? 0) + 1;
  graph = reduceTelemetry(graph, { version: 2, workspaceId: workspace, sessionId, producerId, producerVersion: "2",
    type, id: `e-${seq}`, ts: 1000, seq, payload } as TelemetryEvent);
}
function show() { act(() => root.render(<App />)); }
function click(name: string) {
  const button = [...host.querySelectorAll("button")].find(el => (el.getAttribute("aria-label") ?? el.textContent).startsWith(name));
  expect(button, name).toBeTruthy();
  act(() => button!.click());
}
const center = () => host.querySelector(".signal-panel");
const back = () => host.querySelector<HTMLButtonElement>(".attention-return");
const signalAction = (kind: string) => center()?.querySelector<HTMLButtonElement>(`[data-kind="${kind}"] .signal-primary`);
function filter(name: string) { return host.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!; }
function choose(name: string, value: string) {
  const select = filter(name);
  act(() => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  workspace = "alpha"; graph = createGraphState();
  put("instance.started", { displayName: "Pilot", status: "active" });
  put("agent.added", { id: "a", label: "Wren", kind: "subagent", status: "waiting" });
  vi.spyOn(state, "useDashboard").mockImplementation(() => ({ graph, connection: "live", cursor: graph.events.length,
    selectedWorkspaceId: workspace, workspaces: reports, selectWorkspace: (id: string) => { workspace = id; } }));
});
afterEach(() => {
  act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("opens a real inbox, keeps acknowledgments in this tab per workspace and never writes to Pi", () => {
  const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
  show(); click("Needs attention");
  expect(center()?.textContent).toContain("Waiting for supervisor");
  click("Acknowledge alert");
  expect(center()?.textContent).toContain("No active alerts");
  click("Acknowledged");
  expect(center()?.textContent).toContain("Wren");
  click("Restore alert"); click("Active"); click("Acknowledge alert");
  click("Open alerts in Second"); show();
  expect(workspace).toBe("beta");
  expect(center()?.textContent).toContain("Waiting for supervisor");
  click("Open alerts in First"); show();
  expect(center()?.textContent).toContain("No active alerts");
  put("agent.updated", { id: "a", patch: { status: "running" } });
  put("agent.updated", { id: "a", patch: { status: "waiting" } }); show();
  expect(center()?.textContent).toContain("Waiting for supervisor");
  click("History");
  expect(center()?.textContent).toContain("Wren");
  expect(fetch).not.toHaveBeenCalled();
});

it("opens only the rejected route, and Locate and Inspect target the owning session", () => {
  const message = { channel: "exocom", from: "s", to: "other", kind: "ask", size: 12, expectsReply: true };
  put("message.sent", { ...message, id: "m1", status: "delivered" });
  put("message.sent", { ...message, id: "m2", status: "rejected" });
  show(); click("Needs attention");
  const actOnRoute = (name: string) => {
    const button = [...center()!.querySelectorAll<HTMLButtonElement>('[data-kind="message"] button')].find(el => el.textContent === name);
    expect(button).toBeTruthy();
    act(() => button!.click());
  };
  actOnRoute("Traffic");
  expect(host.querySelectorAll(".route")).toHaveLength(1);
  expect(host.querySelector(".route")?.textContent).toContain("m2");
  click("Back to signals");
  expect(document.activeElement).toBe(signalAction("message"));
  actOnRoute("Locate");
  expect(host.querySelector('.node-instance[aria-pressed="true"]')?.textContent).toContain("Pilot");
  click("Needs attention"); actOnRoute("Inspect");
  expect(host.querySelector(".inspector h2")?.textContent).toBe("Pilot");

  click("Needs attention"); actOnRoute("Traffic");
  click("Clear activity focus");
  put("message.sent", { ...message, id: "m2", status: "delivered" }); show();
  click("Back to signals");
  expect(signalAction("message")).toBeNull();
  expect(document.activeElement).toBe(center());
});

it("distinguishes a one-off error, a repeated failure and a frozen replay", () => {
  const failed = { name: "read", status: "failed", agentId: "a" };
  put("tool.finished", { ...failed, callId: "t1" }); show(); click("Needs attention");
  expect(center()?.textContent).not.toContain("Repeated tool failures");
  click("History"); expect(center()?.textContent).toContain("Tool failed"); click("Active");
  put("tool.finished", { ...failed, callId: "t2" }); show();
  expect(center()?.textContent).toContain("Repeated tool failures");
  click("REVIEW");
  expect(center()?.textContent).toContain("Recorded");
  expect(center()?.querySelector('[aria-label^="Acknowledge alert"]')).toBeNull();
  expect(center()?.querySelector('[aria-label^="Open alerts in"]')).toBeNull();
});

it("returns from exact Trace calls to a History signal beyond the first page", () => {
  const call = { name: "read", status: "failed", agentId: "a" };
  put("tool.finished", { ...call, callId: "t1" });
  put("tool.finished", { ...call, callId: "t2" });
  put("tool.finished", { ...call, callId: "recovery", status: "done" });
  for (let i = 0; i < 20; i++) put("tool.finished", { ...call, name: `other-${i}`, callId: `noise-${i}` });
  show(); click("Needs attention"); click("History");
  expect(center()?.textContent).not.toContain("Repeated tool failures");
  click("Show more");
  const repeated = () => [...center()!.querySelectorAll("article")].find(row => row.textContent?.includes("Repeated tool failures"));
  expect(repeated()?.textContent).toContain("2 recorded read errors for this owner");
  expect(repeated()?.textContent).toContain("Compare the failed calls.");
  act(() => repeated()!.querySelector<HTMLButtonElement>(".signal-primary")!.click());
  expect([...host.querySelectorAll<HTMLButtonElement>("button.trace-row")].map(row => row.title.split(" · ")[1])).toEqual([
    "pi-persona::s::t2", "pi-persona::s::t1",
  ]);
  expect(document.activeElement).toBe(back());
  click("Back to signals");
  expect(center()?.querySelector('[aria-pressed="true"]')?.textContent).toContain("History");
  expect(host.querySelector('.view-tabs [aria-pressed="true"]')?.textContent).toBe("Map");
  expect(document.activeElement).toBe(repeated()?.querySelector(".signal-primary"));
});

it("returns from scoped Usage to the acknowledged signal without keeping its temporary instance filter", () => {
  put("instance.updated", { persona: "ops", contextPercent: 92 });
  put("instance.started", { displayName: "Pilot", persona: "ops", status: "active" }, "other");
  const tokens = { source: "assistant", output: 0, cacheRead: 0, cacheWrite: 0 };
  put("flow.usage", { ...tokens, piSessionId: "s", input: 17 }, "observer");
  put("flow.usage", { ...tokens, piSessionId: "other", input: 701 }, "observer", 3);
  show(); choose("Persona", "ops"); click("intercom"); click("Usage");
  host.querySelector<HTMLElement>(".usage-ledger")!.scrollTop = 500;
  click("Needs attention");
  act(() => center()!.querySelector<HTMLButtonElement>('[data-kind="context"] .signal-tick')!.click());
  click("Acknowledged");
  const openUsage = () => act(() => signalAction("context")!.click());
  openUsage();
  const usage = () => host.querySelector('[aria-label="Pi usage breakdown"]')?.textContent;
  expect(host.querySelector<HTMLElement>(".usage-ledger")!.scrollTop).toBe(0);
  expect(filter("Stream").value).toBe("pi-persona::s");
  for (const text of ["First / Pilot · pi-persona/s", "Live", "Persona: ops", "intercom filters messages only", "92%", "17", "Sequence gaps"]) {
    expect(usage()).toContain(text);
  }
  expect(usage()).not.toContain("701");
  click("Back to signals");
  expect(filter("Stream").value).toBe("");
  expect(filter("Persona").value).toBe("ops");
  expect(host.querySelector('[aria-label="Message channel filter"] [aria-pressed="true"]')?.textContent).toBe("intercom");
  expect(center()?.querySelector('[aria-pressed="true"]')?.textContent).toContain("Acknowledged");
  expect(document.activeElement).toBe(signalAction("context"));

  openUsage(); click("REVIEW");
  expect(back()).toBeNull();
  expect(filter("Stream").value).toBe("");
  expect(usage()).toContain("Review");
  expect(usage()).toContain("701");
  click("Previous event");
  expect(usage()).not.toContain("Sequence gaps");
  expect(usage()).not.toContain("701");
  click("Recorded signals"); openUsage();
  click("exocom");
  expect(back()).toBeNull();
  expect(filter("Stream").value).toBe("");
  expect(usage()).toContain("exocom filters messages only");
});

it("reviews a sample found through an alert without keeping its stream as a filter", () => {
  put("instance.updated", { contextPercent: 92 });
  put("flow.usage", { piSessionId: "s", source: "assistant", input: 17, output: 0, cacheRead: 0, cacheWrite: 0 }, "observer");
  show(); click("Needs attention");
  act(() => signalAction("context")!.click());
  act(() => host.querySelector<HTMLElement>(".series-bar")!.click());
  click("Review sample");
  expect(filter("Stream").value).toBe("pi-persona::s");
  // The signals panel described the live moment, so the way back is the view, not the panel.
  click("Back to Map");
  expect(center()).toBeNull();
  expect(filter("Stream").value).toBe("");
});

it("drops a pending return and exact activity focus when switching workspace", () => {
  const call = { name: "read", status: "failed", agentId: "a" };
  put("tool.finished", { ...call, callId: "t1" });
  put("tool.finished", { ...call, callId: "t2" });
  show(); click("Needs attention");
  act(() => signalAction("tools")!.click());
  expect(back()).not.toBeNull();
  expect(host.querySelector(".activity-focus")).not.toBeNull();
  choose("Workspace", "beta");
  graph = createGraphState();
  put("instance.started", { displayName: "Other workspace", status: "active" });
  show();
  expect(back()).toBeNull();
  expect(host.querySelector(".activity-focus")).toBeNull();
  expect(filter("Stream").value).toBe("");
  expect(host.querySelector('.view-tabs [aria-pressed="true"]')?.textContent).toBe("Map");
});
