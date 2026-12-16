/** @vitest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { MessageDescriptor, TelemetryEvent } from "../../shared/protocol";
import { createGraphState, entityKey, reduceTelemetry } from "../../src/reducer";
import { GraphCanvas } from "./GraphCanvas";
import { computeLayout, type Layout, type TrafficLink } from "./layout";

function fixture() {
  let graph = createGraphState();
  const seqs = new Map<string, number>();
  function put(producerId: string, sessionId: string, type: TelemetryEvent["type"], payload: TelemetryEvent["payload"]) {
    const stream = entityKey(producerId, sessionId);
    const seq = (seqs.get(stream) ?? 0) + 1;
    seqs.set(stream, seq);
    graph = reduceTelemetry(graph, {
      version: 2, producerId, producerVersion: "1.10.5", id: `${stream}/${seq}`, seq, ts: seq * 1000,
      sessionId, workspaceId: "0123456789abcdef01234567", type, payload,
    } as TelemetryEvent);
  }
  return {
    started: (p: string, s: string) => put(p, s, "instance.started", { displayName: s, status: "active" }),
    agent: (p: string, s: string, id: string, label = id, parentId?: string) => put(p, s, "agent.added", { id, label, parentId, kind: "delegate", status: "running" }),
    peer: (p: string, s: string, sessionId: string) => put(p, s, "peers.snapshot", {
      peers: [{ sessionId, displayName: sessionId, status: "online", sent: 0, received: 0 }],
    }),
    send: (p: string, s: string, channel: MessageDescriptor["channel"], id: string, from: string, to: string, status: MessageDescriptor["status"] = "delivered") => put(p, s, "message.sent", {
      channel, id, from, to, status, kind: "message", expectsReply: false, size: 0,
    }),
    graph: () => graph,
    layout: (width = 900, height = 600, review = false) => computeLayout(graph, width, height, review),
  };
}

const traffic = (layout: Layout): TrafficLink[] => layout.links.filter(link => link.channel !== "hierarchy");

function expectClearRoutes(layout: Layout) {
  for (const link of traffic(layout)) {
    expect(link.path.length).toBeGreaterThan(1);
    expect(link.path[0]).toEqual(link.from);
    expect(link.path.at(-1)).toEqual(link.to);
    for (let i = 1; i < link.path.length; i++) {
      const a = link.path[i - 1]!, b = link.path[i]!;
      expect(a.x === b.x || a.y === b.y).toBe(true);
      for (const rect of layout.rects) {
        expect(Math.max(a.x, b.x) > rect.x && Math.min(a.x, b.x) < rect.x + rect.width &&
          Math.max(a.y, b.y) > rect.y && Math.min(a.y, b.y) < rect.y + rect.height).toBe(false);
      }
    }
    for (const p of [...link.path, link.arrow.tip, link.arrow.left, link.arrow.right]) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(layout.width);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(layout.height);
    }
    const { tip, left, right, segment } = link.arrow;
    const boxes = [[tip, left, right]];
    if (link.badge) {
      const { x, y, width } = link.badge;
      boxes.push([{ x: x - width / 2, y: y - 7 }, { x: x + width / 2, y: y + 7 }]);
    }
    for (const box of boxes) for (const rect of layout.rects) {
      expect(Math.max(...box.map(p => p.x)) > rect.x && Math.min(...box.map(p => p.x)) < rect.x + rect.width &&
        Math.max(...box.map(p => p.y)) > rect.y && Math.min(...box.map(p => p.y)) < rect.y + rect.height).toBe(false);
    }
    const a = link.path[segment - 1]!, b = link.path[segment]!;
    expect((b.x - a.x) * (tip.x - (left.x + right.x) / 2) + (b.y - a.y) * (tip.y - (left.y + right.y) / 2)).toBeGreaterThan(0);
  }
}

describe("directed traffic layout", () => {
  it("only connects exact Intercom agent ids and literal supervisor in the publishing stream", () => {
    const f = fixture();
    f.started("p", "team::one");
    f.agent("p", "team::one", "worker:1", "Worker");
    f.agent("p", "team::two", "elsewhere");
    for (const [i, to] of ["worker", "Worker", "elsewhere", "Supervisor", "team::one", "*", entityKey("p", "team::one", "worker:1")].entries()) {
      f.send("p", "team::one", "intercom", `wrong-${i}`, "supervisor", to);
      f.send("p", "team::one", "intercom", `wrong-from-${i}`, to, "supervisor");
    }
    f.send("p", "team::one", "intercom", "right", "supervisor", "worker:1");
    const links = traffic(f.layout());
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      source: { type: "instance", key: entityKey("p", "team::one") },
      target: { type: "agent", key: entityKey("p", "team::one", "worker:1") }, count: 1,
    });
  });

  it("uses exact raw Exocom session ids for both cards and deduplicated peers, never aliases or another producer", () => {
    const f = fixture();
    f.started("p", "local::observer");
    f.started("p", "known::session%");
    f.started("q", "other-producer");
    f.peer("p", "local::observer", "unknown::peer%");
    f.peer("p", "other::observer", "unknown::peer%");
    f.peer("q", "local::observer", "only-q");
    for (const [i, to] of ["session%", "peer%", "other-producer", "only-q", "*", entityKey("p", "known::session%")].entries()) {
      f.send("p", "local::observer", "exocom", `wrong-${i}`, "local::observer", to);
    }
    f.send("p", "local::observer", "exocom", "card", "local::observer", "known::session%");
    f.send("p", "local::observer", "exocom", "peer", "unknown::peer%", "local::observer");
    const layout = f.layout();
    const peer = layout.rects.filter(rect => rect.entity.type === "peer" && rect.label === "unknown::peer%");
    expect(peer).toHaveLength(1);
    const local = { type: "instance", key: entityKey("p", "local::observer") };
    expect(traffic(layout)).toMatchObject([
      { source: local, target: { type: "instance", key: entityKey("p", "known::session%") } },
      { source: peer[0]!.entity, target: local },
    ]);
    expectClearRoutes(layout);
  });

  it("keeps opposite routes separate at narrow widths, counts retained observations, and clears queued activity on replacement", () => {
    const f = fixture();
    f.started("p", "one");
    f.agent("p", "one", "middle");
    f.started("p", "two");
    f.send("p", "one", "exocom", "past", "one", "two");
    f.send("p", "one", "exocom", "pending", "one", "two", "queued");
    f.send("p", "two", "exocom", "reverse", "two", "one");
    const layout = f.layout(320, 160);
    const [forward, reverse] = traffic(layout);
    expect(forward).toMatchObject({ count: 2, active: true });
    expect(forward?.badge).toBeDefined();
    expect(reverse).toMatchObject({ count: 1, active: false });
    expect(forward?.path).not.toEqual(reverse?.path.slice().reverse());
    expect(forward?.from).not.toEqual(reverse?.to);
    expect(forward?.to).not.toEqual(reverse?.from);
    expectClearRoutes(layout);
    f.send("p", "one", "exocom", "pending", "one", "two", "delivered");
    const done = traffic(f.layout(320, 160));
    expect(done).toMatchObject([{ count: 2, active: false }, { count: 1, active: false }]);
    expect(done.map(link => link.path)).toEqual(traffic(layout).map(link => link.path));
  });

  it("fans out workers across a lone council's lane instead of stacking every leg", () => {
    const f = fixture();
    f.started("p", "one");
    f.agent("p", "one", "council");
    for (const id of ["a", "b", "c"]) f.agent("p", "one", id, id, "council");
    const workers = f.layout().rects.filter(rect => ["a", "b", "c"].includes(rect.label));
    expect(new Set(workers.map(r => r.y)).size).toBe(1);
    expect(new Set(workers.map(r => r.x)).size).toBe(3);
  });

  it("routes through dense sibling gutters and preserves a visible directed self-loop", () => {
    const f = fixture();
    f.started("p", "one");
    for (const id of ["a", "b", "c", "d", "e"]) f.agent("p", "one", id);
    for (const id of ["a", "b", "c"]) f.agent("p", "one", `${id}-child`, undefined, id);
    f.send("p", "one", "intercom", "long", "a-child", "e");
    f.send("p", "one", "intercom", "back", "e", "a-child");
    f.send("p", "one", "intercom", "loop", "c", "c");
    const layout = f.layout(720, 180);
    expect(traffic(layout)).toHaveLength(3);
    expectClearRoutes(layout);
    const loop = traffic(layout).find(link => link.source.key === link.target.key)!;
    expect(loop.from).not.toEqual(loop.to);
    expect(loop.path.length).toBeGreaterThanOrEqual(4);
  });

  it("bounds dense traffic and accounts for distinct omitted routes, not observations or unknowns", () => {
    const f = fixture();
    f.started("p", "one");
    const ids = Array.from({ length: 12 }, (_, i) => `agent-${i}`);
    for (const id of ids) f.agent("p", "one", id);
    for (const from of ids) for (const to of ids) {
      f.send("p", "one", "intercom", `${from}/${to}`, from, to);
    }
    f.send("p", "one", "intercom", "repeat", ids[0]!, ids[1]!);
    f.send("p", "one", "intercom", "unknown", "supervisor", "unknown");
    const layout = f.layout();
    expect(traffic(layout)).toHaveLength(128);
    expect(layout.skippedTrafficRoutes).toBe(16);
  });

  it("paints arrowheads and badges but schedules continuous frames only for live visible queued traffic", () => {
    const f = fixture();
    f.started("p", "one");
    f.started("p", "target");
    f.send("p", "one", "exocom", "past", "one", "target");
    f.send("p", "one", "exocom", "pending", "one", "target", "queued");
    const frames = new Map<number, FrameRequestCallback>();
    let id = 0;
    const motion = Object.assign(new EventTarget(), { matches: false });
    const ctx = {
      lineDashOffset: 0,
      setTransform: vi.fn(), clearRect: vi.fn(), setLineDash: vi.fn(), beginPath: vi.fn(),
      moveTo: vi.fn(), lineTo: vi.fn(), bezierCurveTo: vi.fn(), stroke: vi.fn(),
      closePath: vi.fn(), fill: vi.fn(), roundRect: vi.fn(), fillText: vi.fn(),
    };
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("matchMedia", () => motion);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++id, cb); return id; });
    vi.stubGlobal("cancelAnimationFrame", (i: number) => frames.delete(i));
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const sizes = [vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(320),
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(360)];
    const host = document.createElement("div");
    const root = createRoot(host);
    const render = (review = false) => act(() => root.render(createElement(GraphCanvas, { graph: f.graph(), review, onSelect: () => {} })));
    const tick = () => {
      expect(frames.size).toBe(1);
      const [[key, cb]] = [...frames] as [[number, FrameRequestCallback]];
      frames.delete(key);
      cb(190);
    };
    try {
      render();
      tick();
      expect(ctx.closePath).toHaveBeenCalled();
      expect(ctx.fillText).toHaveBeenCalledWith("×2", expect.any(Number), expect.any(Number));
      expect(ctx.setLineDash).toHaveBeenCalledWith([6, 6]);
      expect(ctx).toHaveProperty("lineDashOffset", -5);
      expect(frames.size).toBe(1);

      motion.matches = true;
      motion.dispatchEvent(new Event("change"));
      tick();
      expect(Math.abs(ctx.lineDashOffset)).toBe(0);
      expect(frames.size).toBe(0);

      motion.matches = false;
      motion.dispatchEvent(new Event("change"));
      render(true);
      tick();
      expect(frames.size).toBe(0);

      render();
      const viewport = host.querySelector(".graph-viewport")!;
      viewport.scrollTop = 500;
      viewport.dispatchEvent(new Event("scroll"));
      tick();
      expect(frames.size).toBe(0);
      viewport.scrollTop = 0;
      viewport.dispatchEvent(new Event("scroll"));
      tick();
      expect(frames.size).toBe(1);

      f.send("p", "one", "exocom", "pending", "one", "target", "delivered");
      render();
      tick();
      expect(frames.size).toBe(0);
    } finally {
      act(() => root.unmount());
      getContext.mockRestore();
      for (const size of sizes) size.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
