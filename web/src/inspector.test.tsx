/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import type { TelemetryEvent } from "../../shared/protocol";
import { createGraphState, entityKey, reduceTelemetry } from "../../src/reducer";
import { Inspector } from "./Inspector";
import { findNodes } from "./Navigator";
import { toolStats, type EntityId } from "./presentation";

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
  it("shows what a delegated run cost from its receipt, and never a missing receipt as free", () => {
    let graph = reduceTelemetry(createGraphState(), event(1, "alpha", "instance.started", { displayName: "A", status: "active" }));
    for (const [index, id] of ["async:run-1", "async:run-2", "async:run-1/reviewer"].entries()) {
      graph = reduceTelemetry(graph, event(2 + index, "alpha", "agent.added", { id, label: id, kind: "subagent", status: "done" }));
    }
    graph = reduceTelemetry(graph, { ...event(1, "observer", "flow.usage", {
      piSessionId: "alpha", source: "toolResult", input: 700, output: 50, cacheRead: 0, cacheWrite: 0, costUsd: .5,
      receipt: { kind: "run", via: "intercom", runId: "run-1" },
    }), producerId: "pi-persona-flow" } as TelemetryEvent);
    const content = renderInspector(graph, { type: "agent", key: entityKey("pi-persona", "alpha", "async:run-1") });
    expect(content.querySelector(".usage-summary")!.textContent).toContain("750");
    expect(content.textContent).toContain("$0.5000");
    const show = (id: string) => act(() => root!.render(createElement(Inspector, {
      graph, selected: { type: "agent", key: entityKey("pi-persona", "alpha", id) }, onClose: () => {}, onSelect: () => {} })));
    show("async:run-2");
    expect(content.querySelector(".usage-summary")).toBeNull();
    expect(content.textContent).toContain("No usage receipt for this run");
    // A nested worker is not the run: its share is unknown and is not hinted at.
    show("async:run-1/reviewer");
    expect(content.textContent).not.toMatch(/usage receipt|\$/);
  });

  it("breaks a run down into its attempts, and explains the result instead of adding to it", () => {
    let graph = reduceTelemetry(createGraphState(), event(1, "alpha", "instance.started", { displayName: "A", status: "active" }));
    const add = (seq: number, type: string, payload: object) => { graph = reduceTelemetry(graph, event(seq, "alpha", type, payload)); };
    const counters = { output: 0, cacheRead: 0, cacheWrite: 0 };
    add(2, "agent.added", { id: "async:run-1", label: "Wren", kind: "subagent", status: "running" });
    add(3, "agent.attempt", { agentId: "async:run-1", attempt: 1, status: "failed", failureKind: "unknown-model", model: "x/m", input: 100, ...counters, costUsd: .25 });
    add(4, "agent.attempt", { agentId: "async:run-1", attempt: 2, status: "done", model: "y/m", input: 40, ...counters });
    const run = { type: "agent" as const, key: entityKey("pi-persona", "alpha", "async:run-1") };
    const content = renderInspector(graph, run);
    const show = (selected: EntityId = run) => act(() => root!.render(createElement(Inspector, { graph, selected, onClose: () => {}, onSelect: () => {} })));
    const list = () => content.querySelector('[aria-label="Attempts"]')!.textContent!;
    expect([...content.querySelectorAll(".attempt")].map(row => row.textContent)).toEqual([
      "1failed · unknown modelx/m100 tokens$0.2500", "2doney/m40 tokensNo USD"]);
    expect(list()).toContain("So far");
    add(5, "agent.removed", { id: "async:run-1", status: "done" }); show();
    expect(list()).toContain("No result names this run here");
    // A batch or flow result can be in the totals and contain this run without naming it.
    expect(list()).not.toContain("Not in the Usage totals");
    expect(content.textContent).not.toContain("No usage receipt for this run");
    graph = reduceTelemetry(graph, { ...event(1, "observer", "flow.usage", { piSessionId: "alpha", source: "toolResult", input: 140, ...counters, costUsd: .25,
      receipt: { kind: "run", via: "intercom", runId: "run-1" } }), producerId: "pi-persona-flow" } as TelemetryEvent);
    show();
    expect(content.querySelector(".usage-summary")!.textContent).toContain("140");
    expect(list()).toContain("Already counted in the result above");
  });

  it("shows whose attempt it was on a council, and only its own on a member", () => {
    let graph = reduceTelemetry(createGraphState(), event(1, "alpha", "instance.started", { displayName: "A", status: "active" }));
    const add = (seq: number, type: string, payload: object) => { graph = reduceTelemetry(graph, event(seq, "alpha", type, payload)); };
    add(2, "agent.added", { id: "async:run-1", label: "Council", kind: "council", status: "running" });
    for (const [index, name] of ["critic", "judge"].entries()) {
      add(3 + index * 2, "agent.added", { id: `async:run-1/${name}`, label: name, kind: "subagent", status: "running", parentId: "async:run-1" });
      add(4 + index * 2, "agent.attempt", { agentId: `async:run-1/${name}`, attempt: index + 1, status: "done", input: 10, output: 0, cacheRead: 0, cacheWrite: 0 });
    }
    let selection: EntityId | undefined;
    const key = (id: string) => entityKey("pi-persona", "alpha", id);
    const content = renderInspector(graph, { type: "agent", key: key("async:run-1") });
    act(() => root!.render(createElement(Inspector, { graph, selected: { type: "agent", key: key("async:run-1") }, onClose: () => {}, onSelect: entity => { selection = entity; } })));
    expect(content.querySelectorAll(".attempt")).toHaveLength(2);
    expect(content.textContent).toContain("1 earlier attempt was not retained");
    act(() => [...content.querySelectorAll<HTMLButtonElement>(".attempt button")].find(button => button.textContent === "judge")!.click());
    expect(selection).toEqual({ type: "agent", key: key("async:run-1/judge") });
    act(() => root!.render(createElement(Inspector, { graph, selected: selection, onClose: () => {}, onSelect: () => {} })));
    expect(content.querySelectorAll(".attempt")).toHaveLength(1);
    expect(content.querySelector(".attempt button")).toBeNull();
  });

  it("says in words that a silent producer keeps its last state and that context is nearly full", () => {
    let graph = reduceTelemetry(createGraphState(), event(1, "alpha", "instance.started", { displayName: "A", status: "active", contextPercent: 92 }));
    graph = reduceTelemetry(graph, event(2, "alpha", "agent.added", { id: "w", label: "W", kind: "subagent", status: "running" }));
    const content = renderInspector(graph, { type: "instance", key: "pi-persona::alpha" });
    expect(content.textContent).toContain("Nearly full");
    expect(content.textContent).not.toContain("no longer reporting");
    const instance = graph.instances["pi-persona::alpha"]!;
    graph = { ...graph, instances: { "pi-persona::alpha": { ...instance, status: "stale", contextPercent: 20 } } };
    const show = (selected: EntityId) => act(() => root!.render(createElement(Inspector, { graph, selected, onClose: () => {}, onSelect: () => {} })));
    show({ type: "instance", key: "pi-persona::alpha" });
    expect(content.textContent).toContain("no longer reporting");
    expect(content.textContent).not.toContain("Nearly full");
    show({ type: "agent", key: "pi-persona::alpha::w" });
    expect(content.textContent).toContain("no longer reporting");
    expect(content.querySelector(".inspector-status")!.textContent).toContain("running");
  });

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

  it("keeps a call the session closed on apart from the failed ones", () => {
    const call = (index: number, status: string) => ({ callId: `c${index}`, agentId: "owl", name: "read", status });
    let graph = reduceTelemetry(createGraphState(), event(1, "alpha", "agent.added", { id: "owl", label: "Owl", kind: "subagent", status: "running" }));
    for (let index = 0; index < 6; index += 1) graph = reduceTelemetry(graph, event(index + 2, "alpha", "tool.started", call(index, "running")));
    ["failed", "failed", "done", "done", "done"].forEach((status, index) => {
      graph = reduceTelemetry(graph, event(index + 8, "alpha", "tool.finished", call(index, status)));
    });
    const open = graph;
    graph = reduceTelemetry(graph, event(13, "alpha", "instance.stopped", { reason: "closed" }));
    expect(toolStats(Object.values(open.tools))).toEqual({ total: 6, failed: 2, running: 1, noOutcome: 0 });
    expect(toolStats(Object.values(graph.tools))).toEqual({ total: 6, failed: 2, running: 0, noOutcome: 1 });

    const owl = { type: "agent", key: "pi-persona::alpha::owl" } as const;
    const content = renderInspector(open, owl);
    expect(content.textContent).toContain("6 · 1 live · 2 failed");
    expect(content.textContent).not.toContain("no outcome");
    const show = (selected: EntityId) => act(() => {
      root!.render(createElement(Inspector, { graph, selected, onClose: () => {}, onSelect: () => {} }));
    });
    show(owl);
    expect(content.textContent).toContain("6 · 0 live · 2 failed · 1 no outcome");
    const field = (label: string) => [...content.querySelectorAll(".detail-list dt")].find(dt => dt.textContent === label)?.nextElementSibling?.textContent;
    show({ type: "tool", key: "pi-persona::alpha::c5" });
    expect(content.querySelector(".inspector-status b")?.textContent).toBe("no outcome");
    expect(field("Outcome")).toBe("Not recorded. The session closed before this call reported a result.");
    expect(field("Duration")).toBe("—");
    show({ type: "tool", key: "pi-persona::alpha::c0" });
    expect(content.querySelector(".inspector-status b")?.textContent).toBe("failed");
    expect(field("Outcome")).toBeUndefined();
  });

  it("counts a call in flight as live even when its producer calls that state no outcome", () => {
    const graph = reduceTelemetry(createGraphState(), event(1, "alpha", "tool.started", { callId: "c", agentId: "main", name: "read", status: "no outcome" }));
    expect(toolStats(Object.values(graph.tools))).toEqual({ total: 1, failed: 0, running: 1, noOutcome: 0 });
    const content = renderInspector(graph, { type: "tool", key: "pi-persona::alpha::c" });
    expect(content.textContent).not.toContain("Not recorded");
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
