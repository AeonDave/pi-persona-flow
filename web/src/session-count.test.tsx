/** @vitest-environment jsdom */
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
  const instances = () => host.querySelector<HTMLSelectElement>('select[aria-label="Instance"]')!;

  expect(total()).toBe("10 Pi sessions attached across all workspaces");
  expect(stats()).toContain("2Streams");
  expect(instances().textContent).toContain("Alpha 2");
  expect(instances().textContent).not.toContain("Beta 1");
  choose("Instance", instances().options[1]!.value);
  expect(stats()).toContain("1Streams");
  expect(total()).toBe("10 Pi sessions attached across all workspaces");

  choose("Workspace", beta.id);
  expect(instances().value).toBe("");
  expect(instances().textContent).toContain("Beta 1");
  expect(instances().textContent).not.toContain("Alpha 1");
  expect(stats()).toContain("1Streams");
  expect(total()).toBe("10 Pi sessions attached across all workspaces");
});

it("does not claim zero before the catalog is available", () => {
  mount([]);
  expect(host.querySelector("header .session-count")).toBeNull();
});

it("shows a real zero for a catalog workspace with no attached sessions", () => {
  mount([{ ...alpha, activeSessions: 0 }]);
  expect(host.querySelector("header .session-count")?.textContent).toBe("0 Pi sessions attached across all workspaces");
  expect(host.querySelector(".stats")?.textContent).toContain("2Streams");
});
