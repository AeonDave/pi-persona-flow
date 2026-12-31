/** @vitest-environment jsdom */
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TelemetryEvent } from "../../shared/protocol";
import { createGraphState, reduceTelemetry } from "../../src/reducer";
import App from "./App";
import * as dashboardState from "./state";

function graph(...names: string[]) {
  return names.reduce((state, name) => reduceTelemetry(state, {
    version: 2, producerId: "pi-persona", producerVersion: "1.10.5", id: `start-${name}`, seq: 1,
    ts: 1000, sessionId: name, workspaceId: "0123456789abcdef01234567", type: "instance.started",
    payload: { displayName: name, status: "active" },
  }), createGraphState());
}

const alpha = { id: "alpha", label: "Alpha", activeSessions: 4, lastSeenAt: 1000 };
const beta = { id: "beta", label: "Beta", activeSessions: 6, lastSeenAt: 1000 };
const graphs = { alpha: graph("Alpha 1", "Alpha 2"), beta: graph("Beta 1") };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(workspaces: dashboardState.DashboardState["workspaces"]) {
  vi.spyOn(dashboardState, "useDashboard").mockImplementation(() => {
    const [selectedWorkspaceId, selectWorkspace] = useState(workspaces[0]?.id ?? "");
    return {
      graph: graphs[selectedWorkspaceId as keyof typeof graphs] ?? createGraphState(),
      cursor: 0, connection: "live", workspaces, selectedWorkspaceId, selectWorkspace,
    };
  });
  act(() => root.render(<App />));
}

function choose(label: string, value: string) {
  const select = host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

it("shows the catalog-wide Pi session total independently of workspace and graph filters", () => {
  mount([alpha, beta]);
  const total = () => host.querySelector("header .session-count")?.textContent;
  const stats = () => host.querySelector(".stats")?.textContent;
  const instances = () => host.querySelector<HTMLSelectElement>('select[aria-label="Stream"]')!;

  expect(total()).toBe("10 Pi sessions attached across all workspaces");
  expect(host.querySelector("header .session-word")?.textContent).toBe(" sessions");
  expect(stats()).toContain("2Streams");
  expect(instances().textContent).toContain("Alpha 2");
  expect(instances().textContent).not.toContain("Beta 1");
  choose("Stream", instances().options[1]!.value);
  expect(stats()).toContain("1Stream");
  expect(stats()).not.toContain("1Streams");
  expect(total()).toBe("10 Pi sessions attached across all workspaces");

  choose("Workspace", beta.id);
  expect(instances().value).toBe("");
  expect(instances().textContent).toContain("Beta 1");
  expect(instances().textContent).not.toContain("Alpha 1");
  expect(stats()).toContain("1Stream");
  expect(stats()).not.toContain("1Streams");
  expect(total()).toBe("10 Pi sessions attached across all workspaces");
});

it("separates the live connection, attached sessions and unfiltered workspace streams during review", () => {
  mount([alpha, beta]);
  const health = () => host.querySelector('[aria-label="Telemetry health"]')?.textContent;
  expect(health()).toContain("Browser connected");
  expect(health()).toContain("10 across all workspaces");
  expect(health()).toContain("4 in Alpha");
  expect(health()).toContain("2 reporting");
  const picker = host.querySelector<HTMLSelectElement>('select[aria-label="Stream"]')!;
  choose("Stream", picker.options[1]!.value);
  expect(health()).toContain("2 reporting");
  act(() => [...host.querySelectorAll("button")].find(b => b.textContent === "REVIEW")!.click());
  expect(health()).toContain("At replay cursor");
  expect(health()).toContain("10 across all workspaces");
  expect(health()).toContain("2 recorded");
  expect(health()).not.toContain("2 reporting");
  expect(health()).not.toContain("silent");
});

it("keeps live transport status separate from stale and explicitly closed streams in the same workspace", () => {
  const view = graph("online", "quiet", "closed");
  view.instances["pi-persona::quiet"]!.status = "stale";
  view.instances["pi-persona::closed"]!.status = "stopped";
  vi.spyOn(dashboardState, "useDashboard").mockReturnValue({ graph: view, cursor: 3, connection: "live",
    workspaces: [alpha, beta], selectedWorkspaceId: "alpha", selectWorkspace() {} });
  act(() => root.render(<App />));
  const health = host.querySelector('[aria-label="Telemetry health"]')!;
  expect(health.textContent).toContain("Browser connected");
  expect(health.textContent).toContain("1 reporting · 1 silent · 1 closed");
  expect(health.textContent).not.toContain("Beta");
  expect(health.textContent).not.toContain("failed");
});

// `size` of everything the statistics row counts: streams, agents, running tools and observed peers.
function work(size: number) {
  let state = createGraphState();
  for (let index = 0; index < size; index++) {
    const session = `s${index}`;
    const add = (seq: number, type: string, payload: object) => {
      state = reduceTelemetry(state, { version: 2, producerId: "pi-persona", producerVersion: "1", id: `${session}-${seq}`, seq,
        ts: 1000, sessionId: session, workspaceId: "0123456789abcdef01234567", type, payload } as TelemetryEvent);
    };
    add(1, "instance.started", { displayName: session, status: "active" });
    add(2, "agent.added", { id: "a", label: "Worker", kind: "subagent", status: "running" });
    add(3, "tool.started", { callId: "t", agentId: "a", name: "read", status: "running" });
    add(4, "peers.snapshot", { peers: [{ sessionId: `peer${index}`, displayName: "Peer", contextPercent: 0, status: "active", sent: 0, received: 0 }] });
  }
  return state;
}

it.each([
  [0, ["0Streams", "0Agents", "0Tools running", "0Peers"]],
  [1, ["1Stream", "1Agent", "1Tool running", "1Peer"]],
  [2, ["2Streams", "2Agents", "2Tools running", "2Peers"]],
])("names each statistic in the singular only for a count of one (%i)", (size, expected) => {
  vi.spyOn(dashboardState, "useDashboard").mockReturnValue({ graph: work(size), cursor: 0, connection: "live",
    workspaces: [{ ...alpha, activeSessions: 1 }], selectedWorkspaceId: "alpha", selectWorkspace() {} });
  act(() => root.render(<App />));
  expect([...host.querySelectorAll(".stats > div")].map(item => item.textContent)).toEqual(expected);
  expect(host.querySelector("header .session-word")?.textContent).toBe(" session");
});

it("does not claim zero before the catalog is available", () => {
  mount([]);
  expect(host.querySelector("header .session-count")).toBeNull();
  expect(host.querySelector('[aria-label="Telemetry health"]')?.textContent).toContain("Session counts unavailable");
});

it("shows a real zero for a catalog workspace with no attached sessions", () => {
  mount([{ ...alpha, activeSessions: 0 }]);
  expect(host.querySelector("header .session-count")?.textContent).toBe("0 Pi sessions attached across all workspaces");
  expect(host.querySelector(".stats")?.textContent).toContain("2Streams");
});
