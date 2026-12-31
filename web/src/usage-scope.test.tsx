/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGraphState, reduceTelemetry, type GraphState } from "../../src/reducer";
import type { TelemetryEvent } from "../../shared/protocol";
import App from "./App";
import * as state from "./state";

let root: Root, host: HTMLElement, graph: GraphState;
const workspaces = [{ id: "alpha", label: "First", activeSessions: 1, lastSeenAt: 1, attentionCount: 0 }];
function put(type: string, payload: object, producerId: string, sessionId: string) {
  const seq = graph.events.filter(event => event.producerId === producerId && event.sessionId === sessionId).length + 1;
  graph = reduceTelemetry(graph, { version: 2, workspaceId: "alpha", sessionId, producerId, producerVersion: "2",
    type, id: `e-${graph.events.length + 1}`, ts: 1000, seq, payload } as TelemetryEvent);
}
function instance(producerId: string, sessionId: string, persona: string) {
  put("instance.started", { displayName: `${producerId} ${sessionId}`, persona, status: "active" }, producerId, sessionId);
}
function recordUsage(piSessionId: string, input: number, costUsd: number) {
  put("flow.usage", { piSessionId, source: "assistant", input, output: 0, cacheRead: 0, cacheWrite: 0, costUsd },
    "pi-persona-flow", "observer");
}
function show() { act(() => root.render(<App />)); }
function click(name: string) {
  const button = [...host.querySelectorAll("button")].find(el => el.textContent === name);
  expect(button, name).toBeTruthy();
  act(() => button!.click());
}
function choosePersona(persona: string) {
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Persona"]')!;
  act(() => { select.value = persona; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
const text = (selector: string) => host.querySelector(selector)?.textContent;
const summary = () => text(".usage-ledger .usage-summary");
const note = () => text(".usage-ledger .usage-scope");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  graph = createGraphState();
  vi.spyOn(state, "useDashboard").mockImplementation(() => ({ graph, connection: "live", cursor: graph.events.length,
    selectedWorkspaceId: "alpha", workspaces, selectWorkspace() {} }));
});
afterEach(() => {
  act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

it("counts standalone usage until a persona filter, which follows Persona streams only; channel changes the note alone", () => {
  instance("pi-persona", "atlas", "dev");
  instance("pi-persona", "nova", "ops");
  // Same session id and matching persona, but not a pi-persona stream: nova's usage must stay out.
  instance("other-producer", "nova", "dev");
  recordUsage("atlas", 1000, .1);
  recordUsage("nova", 200, .02);
  recordUsage("solo", 30, .003);
  show(); click("Usage");
  for (const value of ["1,230", "$0.1230", "3 of 3 samples"]) expect(summary()).toContain(value);

  choosePersona("dev");
  for (const value of ["1,000", "$0.1000", "1 of 1 sample"]) expect(summary()).toContain(value);
  expect(note()).toContain("Persona: dev");
  expect(note()).not.toContain("messages only");

  const scoped = summary();
  for (const channel of ["exocom", "intercom"]) {
    click(channel);
    expect(note()).toContain(`${channel} filters messages only`);
    expect(summary()).toBe(scoped);
  }
});

it("jumps by sample identity, not the filtered offset, and never includes a later sample during replay", () => {
  instance("pi-persona", "atlas", "dev");
  recordUsage("not-in-scope", 7, .07);
  recordUsage("atlas", 32, .03);
  put("instance.updated", { contextPercent: 51 }, "pi-persona", "atlas");
  recordUsage("atlas", 400, .09);
  show(); click("Usage"); choosePersona("dev");
  const bars = () => [...host.querySelectorAll<HTMLButtonElement>(".series-bar")];
  expect(bars()).toHaveLength(2);
  act(() => bars()[0]!.click());
  recordUsage("atlas", 100, .10); show();
  click("Review sample");
  expect(host.querySelector<HTMLInputElement>('[type="range"]')?.value).toBe("2");
  expect(bars()).toHaveLength(1);
  expect(summary()).toContain("$0.0300");
  expect(summary()).toContain("1 of 1 sample");
  recordUsage("atlas", 600, .2); show();
  expect(bars()).toHaveLength(1);
  click("LIVE");
  expect(bars()).toHaveLength(4);
});

it("keeps a direct session jump exact if its sample precedes the Persona stream, without borrowing later labels", () => {
  recordUsage("not-in-scope", 7, .07);
  recordUsage("atlas", 320, .03);
  instance("pi-persona", "atlas", "dev");
  show(); click("Usage");
  const picker = host.querySelector<HTMLSelectElement>('[aria-label="Stream"]')!;
  act(() => { picker.value = "pi-persona::atlas"; picker.dispatchEvent(new Event("change", { bubbles: true })); });
  act(() => host.querySelector<HTMLButtonElement>(".series-bar")!.click());
  click("Review sample");
  expect(summary()).toContain("320");
  expect(summary()).not.toContain("327");
  expect(note()).toContain("pi-persona::atlas");
  expect(note()).not.toContain("pi-persona atlas");
  expect(text('[aria-label="Sample detail"]')).toContain("atlas");
});

it("reports an unavailable persona scope instead of pretending there are no samples", () => {
  recordUsage("atlas", 320, .03);
  instance("pi-persona", "atlas", "dev");
  show(); click("Usage"); choosePersona("dev");
  act(() => host.querySelector<HTMLButtonElement>(".series-bar")!.click());
  click("Review sample");
  expect(text(".usage-ledger")).toContain("Cannot verify the selected persona");
  expect(text(".usage-ledger")).not.toContain("No usage reported");
  expect(summary()).toBeFalsy();
  choosePersona("");
  expect(summary()).toContain("320");
});

it("does not revive an old worker or count an unfinished tool when its session resumes", () => {
  const owner = "pi-persona", id = "atlas";
  instance(owner, id, "dev");
  put("agent.added", { id: "old", kind: "subagent", label: "Old worker", status: "running" }, owner, id);
  put("tool.started", { callId: "read1", agentId: "old", name: "read", status: "running" }, owner, id);
  show();
  expect(host.querySelector(".node-agent")).not.toBeNull();
  expect(text(".stats")).toContain("1Tool running");
  put("instance.stopped", { reason: "closed" }, owner, id);
  instance(owner, id, "dev");
  show();
  expect(host.querySelector(".node-agent")).toBeNull();
  expect(text(".stats")).toContain("0Tools running");
  click("Trace");
  expect(text(".stats")).toContain("0Tools running");
  expect(text(".ledger")).toContain("no outcome");
});

it("freezes the Usage summary in Review while samples arrive and catches up in Live", () => {
  recordUsage("solo", 30, .003);
  show(); click("Usage"); click("REVIEW");
  const frozen = summary();
  expect(frozen).toContain("1 of 1 sample");
  expect(text(".usage-ledger")).toContain("Review");

  recordUsage("solo", 200, .02); show();
  expect(summary()).toBe(frozen);
  expect(text(".usage-ledger")).toContain("Review");

  click("LIVE");
  for (const value of ["230", "$0.0230", "2 of 2 samples"]) expect(summary()).toContain(value);
  expect(note()).toContain("All sessions");
  expect(text(".usage-ledger")).not.toContain("Review");
});
