/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { TelemetryEvent } from "../../shared/protocol";
import { createGraphState, reduceTelemetry } from "../../src/reducer";
import { Inspector } from "./Inspector";
import { findNodes } from "./Navigator";
import type { EntityId } from "./presentation";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLElement | undefined;

function renderInspector(graph: ReturnType<typeof createGraphState>, selected: EntityId): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => { root!.render(createElement(Inspector, { graph, selected, onClose: () => {}, onSelect: () => {} })); });
  return host;
}

afterEach(() => {
  if (root) act(() => { root!.unmount(); });
  host?.remove();
  root = undefined;
  host = undefined;
});

const event = (seq: number, sessionId: string, type: string, payload: unknown): TelemetryEvent => ({
  version: 2, producerId: "pi-persona", producerVersion: "1.10.5", id: `inspect-${sessionId}-${seq}`, seq,
  ts: seq * 1000, sessionId, workspaceId: "0123456789abcdef01234567", type, payload,
} as unknown as TelemetryEvent);

describe("inspector history and replay selection", () => {
  it("shows a selected stream's recent councils and the last validated round, not a fictional fix", () => {
    let graph = reduceTelemetry(createGraphState(), event(1, "alpha", "instance.started", { displayName: "A", status: "active" }));
    const added = { id: "c", label: "critic-loop", kind: "council", status: "running" };
    graph = reduceTelemetry(graph, event(2, "alpha", "agent.added", added));
    const prior = graph;
    graph = reduceTelemetry(graph, event(3, "alpha", "agent.removed", {
      id: "c", status: "failed", review: { status: "unverified", rounds: 2, checks: [{ open: 1, added: 1, fixed: 0, reopened: 0 }] },
    }));
    graph = reduceTelemetry(graph, event(1, "beta", "agent.added", added));
    graph = reduceTelemetry(graph, event(2, "beta", "agent.removed", {
      id: "c", status: "done", review: { status: "approved", rounds: 1, checks: [{ open: 0, added: 0, fixed: 0, reopened: 0 }] },
    }));
    const content = renderInspector(graph, { type: "instance", key: "pi-persona::alpha" });
    const row = content.querySelector<HTMLButtonElement>(".review-link");
    expect(row?.textContent).toContain("unverified");
    expect(row?.textContent).not.toContain("approved");
    let selection: EntityId | undefined;
    const show = (g: typeof graph, selected: EntityId) => act(() => {
      root!.render(createElement(Inspector, { graph: g, selected, onClose: () => {}, onSelect: e => { selection = e; } }));
    });
    show(graph, { type: "instance", key: "pi-persona::alpha" });
    act(() => { content.querySelector<HTMLButtonElement>(".review-link")!.click(); });
    expect(selection).toEqual({ type: "agent", key: "pi-persona::alpha::c" });
    show(graph, selection!);
    expect(content.textContent).toContain("failed");
    expect(content.textContent).toContain("unverified");
    expect(content.textContent).toContain("1 open");
    expect(content.textContent).toContain("No valid check for round 2");
    show(prior, selection!);
    expect(content.textContent).not.toContain("unverified");
    expect(content.querySelector(".critic-review")).toBeNull();
  });

  it("does not turn ordinary reviews into zero defects", () => {
    let graph = reduceTelemetry(createGraphState(), event(1, "alpha", "agent.added", { id: "c", label: "c", kind: "council", status: "running" }));
    graph = reduceTelemetry(graph, event(2, "alpha", "agent.removed", { id: "c", status: "done", review: { status: "approved", rounds: 2 } }));
    const content = renderInspector(graph, { type: "agent", key: "pi-persona::alpha::c" });
    expect(content.textContent).toContain("approved");
    expect(content.textContent).toContain("2 rounds");
    expect(content.textContent).not.toMatch(/0 open|No valid check/);
  });

  it("does not attach messages to a tool with a colliding endpoint id", () => {
    let graph = reduceTelemetry(createGraphState(), event(1, "alpha", "tool.started", { callId: "same", agentId: "main", name: "read", status: "running" }));
    graph = reduceTelemetry(graph, event(2, "alpha", "message.sent", { id: "msg", channel: "intercom", from: "same", to: "other", kind: "status", status: "delivered", size: 33 }));
    const content = renderInspector(graph, { type: "tool", key: "pi-persona::alpha::same" });
    expect(content.querySelector(".traffic-row")).toBeNull();
  });

  it("finds workers by alias, model or stable id and keeps duplicate names distinct", () => {
    let graph = createGraphState();
    for (const session of ["east", "west"]) {
      graph = reduceTelemetry(graph, event(1, session, "agent.added", {
        id: "async:run-2", label: "Meridian", model: "fixture/pearl", kind: "subagent", status: "running",
      }));
    }
    const aliases = findNodes(graph, "MERIdian");
    expect(aliases.map(row => row.entity.key)).toEqual(["pi-persona::east::async%3Arun-2", "pi-persona::west::async%3Arun-2"]);
    expect(findNodes(graph, "pearl")).toEqual(aliases);
    expect(findNodes(graph, "async:run-2")).toEqual(aliases);
    expect(findNodes(graph, "unknown")).toEqual([]);
  });

  it("shows a real zero context reading, not an invented one, and exposes the raw model", () => {
    const graph = reduceTelemetry(createGraphState(), event(1, "alpha", "instance.started", {
      displayName: "A", status: "active", model: "openrouter/provider/name:free",
    }));
    const selected = { type: "instance" as const, key: "pi-persona::alpha" };
    const content = renderInspector(graph, selected);
    expect(content.querySelector(".context-meter")).toBeNull();
    expect(content.textContent).toContain("openrouter/provider/name:free");
    const updated = reduceTelemetry(graph, event(2, "alpha", "instance.heartbeat", { contextPercent: 0 }));
    act(() => { root!.render(createElement(Inspector, { graph: updated, selected, onClose: () => {}, onSelect: () => {} })); });
    expect(content.querySelector(".context-meter")?.textContent).toContain("0%");
  });

  it("distinguishes live eviction from a node missing at a historical position", () => {
    const target = { type: "agent", key: "pi-persona::alpha::worker" } as const;
    const content = renderInspector(createGraphState(), target);
    act(() => { root!.render(createElement(Inspector, {
      graph: createGraphState(), selected: target, live: true, onClose: () => {}, onSelect: () => {},
    })); });
    expect(content.textContent).not.toContain("replay position");
    expect(content.textContent).toContain("Node unavailable");
    expect(content.textContent).toContain("no longer available");
  });

  it("explains when a selected node is absent at the replay position", () => {
    const content = renderInspector(createGraphState(), { type: "agent", key: "pi-persona::alpha::scout" });

    expect(content.textContent).toContain("This agent is not present at this replay position.");
    expect(content.textContent).not.toContain("Nothing selected");
  });

  it("exposes raw transport and reply correlation ids without message content", () => {
    let graph = reduceTelemetry(createGraphState(), event(1, "alpha", "instance.started", {
      displayName: "Alpha", status: "active",
    }));
    graph = reduceTelemetry(graph, event(2, "alpha", "message.sent", {
      id: "tool-call-stable-42", wireId: "wire-message-8f31", replyTo: "source-ask-91",
      channel: "exocom", from: "alpha", to: "beta", kind: "reply", status: "sent",
      expectsReply: false, size: 17,
    }));

    const content = renderInspector(graph, { type: "instance", key: "pi-persona::alpha" });
    const metadata = content.querySelector(".traffic-copy em");
    expect(metadata?.textContent).toContain("wire wire-messag");
    expect(metadata?.textContent).toContain("reply to source-ask");
    expect(metadata?.getAttribute("title")).toBe("Wire ID: wire-message-8f31\nReply to: source-ask-91");
    expect(content.textContent).not.toContain("message body");
  });

  it("states how many recent tool calls and traffic rows are shown", () => {
    let graph = reduceTelemetry(createGraphState(), event(1, "alpha", "instance.started", {
      displayName: "Alpha", status: "active",
    }));
    for (let index = 0; index < 15; index += 1) {
      graph = reduceTelemetry(graph, event(index + 2, "alpha", "tool.started", {
        callId: `call-${index}`, agentId: "main", name: `read-${index}`, status: "running",
      }));
    }
    for (let index = 0; index < 15; index += 1) {
      graph = reduceTelemetry(graph, event(index + 17, "alpha", "message.sent", {
        id: `message-${index}`, channel: "intercom", from: "alpha", to: "supervisor", kind: "status",
        status: "delivered", expectsReply: false, size: index,
      }));
    }

    const content = renderInspector(graph, { type: "instance", key: "pi-persona::alpha" });
    expect(content.textContent).toContain("TOOL CALLS · 12 of 15");
    expect(content.textContent).toContain("RECENT TRAFFIC · 5 of 15");
    expect(content.querySelectorAll(".tool-row")).toHaveLength(12);
    expect(content.querySelectorAll(".traffic-row")).toHaveLength(5);

    const moreTools = [...content.querySelectorAll("button")].find((button) => button.textContent === "Show 3 more tools");
    const moreTraffic = [...content.querySelectorAll("button")].find((button) => button.textContent === "Show 5 more traffic");
    expect(moreTools).toBeDefined();
    expect(moreTraffic).toBeDefined();
    act(() => { moreTools?.click(); moreTraffic?.click(); });
    expect(content.querySelectorAll(".tool-row")).toHaveLength(15);
    expect(content.querySelectorAll(".traffic-row")).toHaveLength(10);
    const lastTrafficPage = [...content.querySelectorAll("button")].find((button) => button.textContent === "Show 5 more traffic");
    expect(lastTrafficPage).toBeDefined();
    act(() => { lastTrafficPage?.click(); });
    expect(content.querySelectorAll(".traffic-row")).toHaveLength(15);
    expect(content.textContent).toContain("TOOL CALLS · 15");
    expect(content.textContent).toContain("RECENT TRAFFIC · 15");
    act(() => { root!.render(createElement(Inspector, { key: "replay:2", graph, selected: { type: "instance", key: "pi-persona::alpha" }, onClose: () => undefined, onSelect: () => undefined })); });
    expect(content.querySelectorAll(".tool-row")).toHaveLength(12);
    expect(content.querySelectorAll(".traffic-row")).toHaveLength(5);
  });
});
