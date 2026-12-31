/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { createGraphState, reduceTelemetry, type GraphState } from "../../src/reducer";
import type { TelemetryEvent } from "../../shared/protocol";
import { TraceView, TrafficView } from "./Activity";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
const root = createRoot(host);
afterEach(() => { act(() => root.render(null)); });
const a = "p::s::a", b = "q::s::a", t = "p::s::t", u = "q::s::t";
const graph = {
  instances: { "p::s": { displayName: "P" }, "q::s": { displayName: "Q" } },
  agents: { [a]: { key: a, producerId: "p", sessionId: "s", label: "Agent P", kind: "worker", status: "running" }, [b]: { key: b, producerId: "q", sessionId: "s", label: "Agent Q", kind: "worker", status: "running" } },
  tools: { [t]: { key: t, producerId: "p", sessionId: "s", agentKey: a, name: "tool P", status: "running" }, [u]: { key: u, producerId: "q", sessionId: "s", agentKey: b, name: "tool Q", status: "running" } },
  events: [
    { producerId: "p", sessionId: "s", type: "agent.added", payload: { id: "a" } },
    { producerId: "q", sessionId: "s", type: "agent.added", payload: { id: "a" } },
    { producerId: "p", sessionId: "s", type: "tool.started", payload: { callId: "t" } },
    { producerId: "q", sessionId: "s", type: "tool.started", payload: { callId: "t" } },
  ],
  messages: [
    { key: "m1", id: "one", producerId: "p", sessionId: "s", channel: "intercom", from: "a", to: "supervisor", fromKey: a, toKey: "p::s::supervisor", kind: "send", status: "delivered", ts: 1, size: 1 },
    { key: "m2", id: "two", producerId: "q", sessionId: "s", channel: "intercom", from: "a", to: "supervisor", fromKey: b, toKey: "q::s::supervisor", kind: "send", status: "delivered", ts: 2, size: 1 },
    { key: "m3", id: "bare", producerId: "p", sessionId: "s", channel: "intercom", from: "a", to: "supervisor", fromKey: "a", toKey: "supervisor", kind: "send", status: "delivered", ts: 3, size: 1 },
  ], peers: {},
} as unknown as GraphState;
const select = vi.fn();
const trace = (focus?: { entity: { type: "agent" | "tool" | "instance"; key: string }; toolKeys?: readonly string[] }) => act(() => root.render(createElement(TraceView, { graph, onSelect: select, scoped: false, focus })));
const traffic = (focus?: { entity: { type: "agent" | "instance"; key: string }; messageKey?: string }, onClearFocus = vi.fn()) => act(() => root.render(createElement(TrafficView, { graph, onSelect: select, focus, onClearFocus })));

it("focuses trace by exact agent, grouped tool keys and stream without fallback", () => {
  trace({ entity: { type: "agent", key: a } });
  expect(host.textContent).toContain("Agent P"); expect(host.textContent).toContain("tool P");
  expect(host.textContent).not.toContain("Agent Q"); expect(host.textContent).not.toContain("tool Q");
  trace({ entity: { type: "tool", key: t }, toolKeys: [u] });
  expect(host.textContent).toContain("0 rows");
  trace({ entity: { type: "tool", key: t }, toolKeys: [t, u] });
  expect(host.textContent).toContain("tool P"); expect(host.textContent).not.toContain("tool Q");
  trace({ entity: { type: "instance", key: "p::s" } });
  expect(host.textContent).toContain("Agent P"); expect(host.textContent).not.toContain("Agent Q");
  trace({ entity: { type: "agent", key: "missing" } });
  expect(host.textContent).toContain("0 rows");
});

it("focuses traffic exactly, intersects search, and invokes clear", () => {
  const clear = vi.fn();
  traffic({ entity: { type: "agent", key: a } }, clear);
  expect(host.textContent).toContain("1 observation");
  const input = host.querySelector<HTMLInputElement>('input[type=search]')!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "absent"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(host.textContent).toContain("0 observations");
  act(() => host.querySelector<HTMLButtonElement>('[aria-label="Clear activity focus"]')!.click());
  expect(clear).toHaveBeenCalledOnce();
  act(() => root.render(null));
  traffic({ entity: { type: "instance", key: "p::s" } });
  expect(host.textContent).toContain("2 observations");
  traffic({ entity: { type: "instance", key: "p::s" }, messageKey: "m2" });
  expect(host.textContent).toContain("0 observations");
  traffic({ entity: { type: "instance", key: "q::s" }, messageKey: "m2" });
  expect(host.textContent).toContain("1 observation"); expect(host.textContent).toContain("Q");
  traffic({ entity: { type: "instance", key: "p::s" }, messageKey: "missing" });
  expect(host.textContent).toContain("0 observations");
});

it("traces a call the session closed on without a failure, a duration or a longer bar", () => {
  const push = (g: GraphState, seq: number, type: string, payload: object) => reduceTelemetry(g, { version: 2, id: `t-${seq}`, producerId: "p",
    producerVersion: "1", sessionId: "s", workspaceId: "0123456789abcdef01234567", ts: seq * 1000, seq, type, payload } as TelemetryEvent);
  let closed = push(createGraphState(), 1, "tool.started", { callId: "t", agentId: "a", name: "read", status: "running" });
  closed = push(closed, 2, "instance.stopped", { reason: "closed" });
  act(() => root.render(createElement(TraceView, { graph: closed, onSelect: select, scoped: false })));
  const row = host.querySelector("button.trace-row")!;
  expect(row.lastElementChild!.textContent).toBe(" no outcome—");
  expect(row.getAttribute("title")).toContain("#1 → #1");
  expect(row.querySelector("[data-status=failed]")).toBeNull();
});
