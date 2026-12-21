/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGraphState, reduceTelemetry, type GraphState } from "../../src/reducer";
import type { TelemetryEvent } from "../../shared/protocol";
import App from "./App";
import * as state from "./state";

let root: Root, host: HTMLElement, graph: GraphState, workspace: string;
const reports = [{ id: "alpha", label: "First", activeSessions: 1, lastSeenAt: 1, attentionCount: 1 },
  { id: "beta", label: "Second", activeSessions: 1, lastSeenAt: 1, attentionCount: 1 }];
function put(type: string, payload: object) {
  const seq = graph.events.length + 1;
  graph = reduceTelemetry(graph, { version: 2, workspaceId: workspace, sessionId: "s", producerId: "pi-persona", producerVersion: "2",
    type, id: `e-${seq}`, ts: 1000, seq, payload } as TelemetryEvent);
}
function show() { act(() => root.render(<App />)); }
function click(name: string) {
  const button = [...host.querySelectorAll("button")].find(el => (el.getAttribute("aria-label") ?? el.textContent).startsWith(name));
  expect(button, name).toBeTruthy();
  act(() => button!.click());
}
const center = () => host.querySelector('[aria-label="Attention center"]');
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
  click("Needs attention"); actOnRoute("Locate");
  expect(host.querySelector('.node-instance[aria-pressed="true"]')?.textContent).toContain("Pilot");
  click("Needs attention"); actOnRoute("Inspect");
  expect(host.querySelector(".inspector h2")?.textContent).toBe("Pilot");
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
