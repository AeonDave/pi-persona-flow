/** @vitest-environment jsdom */
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import type { TelemetryEvent } from "../../shared/protocol";
import { createGraphState, reduceTelemetry, type GraphState } from "../../src/reducer";
import { Timeline } from "./Timeline";
import { reconcileFilters, TIMELINE_WINDOW, useTimelineView, type Filters } from "./state";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const event = (seq: number): TelemetryEvent => ({
  version: 2, producerId: "pi-persona", producerVersion: "1.10.5", id: `tl-${seq}`, seq, ts: seq * 1000,
  sessionId: "alpha", workspaceId: "0123456789abcdef01234567", type: "instance.heartbeat", payload: { contextPercent: seq },
} as unknown as TelemetryEvent);

interface Harness { host: HTMLElement; root: Root; onCursor: Mock<(value: number | undefined) => void>; onPlay: Mock<() => void> }
let live: Harness | undefined;

function show(events: readonly TelemetryEvent[], cursor: number | undefined, playing = false): Harness {
  const harness = live ?? (() => {
    const host = document.createElement("div");
    document.body.append(host);
    return { host, root: createRoot(host), onCursor: vi.fn<(value: number | undefined) => void>(), onPlay: vi.fn<() => void>() };
  })();
  live = harness;
  act(() => { harness.root.render(createElement(Timeline, { events, playing, cursor, onCursor: harness.onCursor, onPlay: harness.onPlay })); });
  return harness;
}

afterEach(() => {
  if (live) act(() => { live!.root.unmount(); });
  live?.host.remove();
  live = undefined;
  vi.useRealTimers();
});

const slider = (host: HTMLElement): HTMLInputElement => host.querySelector("input[type=range]")!;
const reviewButton = (host: HTMLElement): HTMLButtonElement => host.querySelectorAll<HTMLButtonElement>(".timeline-mode button")[1]!;
const playButton = (host: HTMLElement): HTMLButtonElement => host.querySelector<HTMLButtonElement>(".play-button")!;

describe("timeline controls", () => {
  it("gives a one-event window exactly one position", () => {
    // A floor of 1 put the cursor past the end of the log it indexes: the slider parked at 1/1 and the
    // foot read "— / REPLAY" because events[1] does not exist.
    const { host, onCursor } = show([event(1)], undefined);
    expect(slider(host).max).toBe("0");
    expect(slider(host).value).toBe("0");
    act(() => { reviewButton(host).click(); });
    expect(onCursor).toHaveBeenCalledWith(0);
    expect(host.querySelector(".timeline-foot .mono")?.textContent).toBe("NOW / FOLLOWING LATEST EVENT");
  });

  it("refuses review and replay while the window is empty", () => {
    // Entering REVIEW before the first event froze the log on whatever delta arrived first and held the
    // dashboard on that one event while the stream filled.
    const { host } = show([], undefined);
    expect(reviewButton(host).disabled).toBe(true);
    expect(playButton(host).disabled).toBe(true);
  });

  it("starts the replay when play is pressed in live", () => {
    vi.useFakeTimers();
    // In LIVE there is no cursor to advance: re-setting `undefined` was a no-op, so the button flipped
    // to Pause and the interval spun forever without ever entering replay.
    const { host, onCursor, onPlay } = show([event(1), event(2), event(3)], undefined, true);
    act(() => { vi.advanceTimersByTime(900); });
    expect(onCursor).toHaveBeenLastCalledWith(0);

    show([event(1), event(2), event(3)], 0, true);
    act(() => { vi.advanceTimersByTime(900); });
    expect(onCursor).toHaveBeenLastCalledWith(1);

    // The end of the window returns to LIVE and stops, instead of looping the replay forever.
    show([event(1), event(2), event(3)], 2, true);
    act(() => { vi.advanceTimersByTime(900); });
    expect(onCursor).toHaveBeenLastCalledWith(undefined);
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(host.isConnected).toBe(true);
  });

  it("replay labels and controls follow the cursor and never show future events", () => {
    const future = { ...event(2), type: "instance.stopped" } as TelemetryEvent;
    const { host, onCursor } = show([event(1), future], 0);
    expect(host.querySelector(".event-pills")?.textContent).not.toContain("Instance Stopped");
    const back = host.querySelector<HTMLButtonElement>('[aria-label="Previous event"]');
    expect(back?.disabled).toBe(true);
    act(() => { host.querySelector<HTMLButtonElement>('[aria-label="Next event"]')!.click(); });
    expect(onCursor).toHaveBeenLastCalledWith(1);
    expect(slider(host).getAttribute("aria-valuetext")).toContain("1 of 2");
  });

  it("explicitly returning to live also cancels playback", () => {
    const { host, onPlay, onCursor } = show([event(1), event(2)], 0, true);
    act(() => { host.querySelector<HTMLButtonElement>('[aria-label="Return to live"]')!.click(); });
    expect(onCursor).toHaveBeenCalledWith(undefined);
    expect(onPlay).toHaveBeenCalledOnce();
  });

  it("labels the recent window as recorded event order", () => {
    const { host } = show([event(2), event(1)], 1);

    expect(host.querySelector(".timeline-title")?.textContent).toContain("RECORDED EVENT ORDER");
    expect(host.querySelector(".timeline-title")?.textContent).toContain("2 in window");
    expect(host.querySelector(".timeline-foot .mono")?.textContent).toContain("RECORDED ORDER");
    expect(host.querySelector<HTMLInputElement>("input[type=range]")?.getAttribute("aria-label")).toBe("Replay event position in recorded order");
  });
});

const failedTool = (seq: number): TelemetryEvent => ({
  ...event(seq), type: "tool.finished", payload: { callId: `c-${seq}`, agentId: "a1", name: "bash", status: "failed" },
} as unknown as TelemetryEvent);
const signalButton = (host: HTMLElement, name: "Previous" | "Next"): HTMLButtonElement => host.querySelector<HTMLButtonElement>(`[aria-label="${name} signal"]`)!;
const unavailable = (button: HTMLButtonElement) => button.getAttribute("aria-disabled") === "true";
const reason = (host: HTMLElement) => host.querySelector(".event-pills [data-signal]")?.textContent;
const announced = (host: HTMLElement) => host.querySelector(".timeline [aria-live]")?.textContent;

describe("timeline signals", () => {
  const events = [event(1), failedTool(2), event(3), failedTool(4), event(5)];

  it("marks recorded signals on the existing ticks without a second slider", () => {
    const { host } = show(events, 2);
    const ticks = [...host.querySelectorAll<HTMLElement>(".ticks i")];
    expect(ticks.map(tick => tick.dataset.signal)).toEqual([undefined, "tool", undefined, "tool", undefined]);
    expect(ticks.map(tick => tick.dataset.past)).toEqual(["true", "true", "true", "false", "false"]);
    expect(ticks[3]!.style.left).toBe("75%");
    expect(host.querySelectorAll("input")).toHaveLength(1);
  });

  it("seeks to the exact adjacent signal and skips the selected one", () => {
    const { host, onCursor, onPlay } = show(events, 1);
    expect(unavailable(signalButton(host, "Previous"))).toBe(true);
    act(() => { signalButton(host, "Next").click(); });
    expect(onCursor).toHaveBeenLastCalledWith(3);

    show(events, 3);
    expect(unavailable(signalButton(host, "Next"))).toBe(true);
    act(() => { signalButton(host, "Previous").click(); });
    expect(onCursor).toHaveBeenLastCalledWith(1);
    expect(onPlay).not.toHaveBeenCalled();
  });

  it("reaches the newest signal from live even when it is the last event", () => {
    // LIVE has selected nothing yet: skipping the last row would hide the failure that just landed.
    const { host, onCursor } = show(events.slice(0, 4), undefined);
    // Arriving traffic is not a jump: LIVE must never read out like an alert.
    expect(announced(host)).toBe("");
    expect(unavailable(signalButton(host, "Next"))).toBe(true);
    act(() => { signalButton(host, "Previous").click(); });
    expect(onCursor).toHaveBeenLastCalledWith(3);
  });

  it("stops at the extremes without wrapping, losing focus or stopping playback", () => {
    const { host, onCursor, onPlay } = show(events, 3, true);
    const next = signalButton(host, "Next");
    next.focus();
    act(() => { next.click(); });
    expect(onCursor).not.toHaveBeenCalled();
    expect(onPlay).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(next);
    // A natively disabled button would drop keyboard focus on arrival at the last signal.
    expect(next.disabled).toBe(false);
  });

  it("cancels playback like every other manual seek", () => {
    const { host, onCursor, onPlay } = show(events, 2, true);
    act(() => { signalButton(host, "Next").click(); });
    expect(onPlay).toHaveBeenCalledOnce();
    expect(onCursor).toHaveBeenLastCalledWith(3);
  });

  it("offers no target when the window has no signal", () => {
    for (const rows of [[], [event(1), event(2)]]) {
      const { host, onCursor } = show(rows, undefined);
      for (const name of ["Previous", "Next"] as const) {
        expect(unavailable(signalButton(host, name))).toBe(true);
        act(() => { signalButton(host, name).click(); });
      }
      expect(onCursor).not.toHaveBeenCalled();
      expect(host.querySelector("[data-signal]")).toBeNull();
    }
  });

  it("explains only the selected event, never one still ahead", () => {
    const { host } = show(events, 2);
    expect(reason(host)).toBeUndefined();
    expect(host.textContent).not.toContain("Tool failed");
    expect(slider(host).getAttribute("aria-valuetext")).not.toContain("Signal");

    show(events, 3);
    expect(reason(host)).toBe("Tool failed");
    expect(host.querySelector(".event-pills")?.textContent).toContain("Tool Finished");
    expect(slider(host).getAttribute("aria-valuetext")).toMatch(/^4 of 5 · Tool Finished · .+ · Signal: Tool failed$/);
  });

  it("lands on the recorded event of the frozen window and announces only that jump", () => {
    const fold = (graph: GraphState, rows: TelemetryEvent[]) => rows.reduce(reduceTelemetry, graph);
    const row = (seq: number) => seq === 5 || seq === 60 || seq === 130 ? failedTool(seq) : { ...event(seq), payload: {} } as TelemetryEvent;
    const rows = Array.from({ length: 150 }, (_, index) => row(index + 1));
    let view!: ReturnType<typeof useTimelineView>;
    let cursor: number | undefined;
    function Host({ graph }: { graph: GraphState }) {
      const [position, setPosition] = useState<number>();
      cursor = position;
      view = useTimelineView(graph, position);
      return createElement(Timeline, { events: view.events, playing: false, cursor: position, onPlay: () => {}, onCursor: setPosition });
    }
    const { host, root } = show([], undefined);
    const graph = fold(createGraphState(), rows);
    act(() => { root.render(createElement(Host, { graph })); });
    // Event 5 is retained by the log but is outside the slider's window: no marker, no target.
    expect(host.querySelectorAll(".ticks [data-signal]")).toHaveLength(2);
    expect(announced(host)).toBe("");

    act(() => { signalButton(host, "Previous").click(); });
    expect(view.graph.events.at(-1)?.seq).toBe(130);
    act(() => { root.render(createElement(Host, { graph: fold(graph, [failedTool(151), failedTool(152)]) })); });
    expect(unavailable(signalButton(host, "Next"))).toBe(true);
    act(() => { signalButton(host, "Previous").click(); });
    expect(view.events).toHaveLength(TIMELINE_WINDOW);
    expect(view.events[cursor!]?.seq).toBe(60);
    expect(view.graph.events.at(-1)?.seq).toBe(60);
    expect(announced(host)).toBe("Tool failed, event 30 of 120");
    expect(unavailable(signalButton(host, "Previous"))).toBe(true);

    act(() => { host.querySelector<HTMLButtonElement>('[aria-label="Previous event"]')!.click(); });
    expect(announced(host)).toBe("");
    act(() => { host.querySelector<HTMLButtonElement>('[aria-label="Next event"]')!.click(); });
    expect(reason(host)).toBe("Tool failed");
    expect(announced(host)).toBe("");
  });
});

describe("scope filters", () => {
  const base: Filters = { instance: "", persona: "", channel: "all", attention: "all" };

  it("preserves a chosen scope while reviewing a prefix that predates it", () => {
    const chosen = { ...base, instance: "pi-persona::beta", persona: "reviewer" };
    expect(reconcileFilters(chosen, {}, [], true)).toBe(chosen);
    expect(reconcileFilters(chosen, {}, [], false)).toEqual(base);
  });

  it("clears a selection whose option is gone and leaves a live one alone", () => {
    const gone = reconcileFilters({ ...base, instance: "pi-persona::beta", persona: "reviewer" }, { "pi-persona::alpha": {} }, ["operator"]);
    expect(gone.instance).toBe("");
    expect(gone.persona).toBe("");

    const kept: Filters = { ...base, instance: "pi-persona::alpha", persona: "operator" };
    expect(reconcileFilters(kept, { "pi-persona::alpha": {} }, ["operator"])).toBe(kept);
  });
});

describe("replay timer", () => {
  const log = (length: number) => Array.from({ length }, (_, index) => event(index + 1));
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it("enters review 900ms after play although traffic keeps replacing the callbacks", () => {
    vi.useFakeTimers();
    try {
      // App hands down a new onCursor with the deltas: restarting the step on each one postpones it forever.
      const harness = show(log(3), undefined, true);
      const stale = [harness.onCursor];
      advance(300);
      harness.onCursor = vi.fn(); stale.push(harness.onCursor);
      show(log(4), undefined, true);
      advance(300);
      const latest = harness.onCursor = vi.fn();
      show(log(5), undefined, true);
      advance(299);
      expect(latest).not.toHaveBeenCalled();
      advance(1);
      expect(latest).toHaveBeenCalledExactlyOnceWith(0);
      for (const callback of stale) expect(callback).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it.each([
    { change: "grows", from: 3, to: 5, cursor: 2, next: 3, stops: 0 },
    { change: "shrinks", from: 5, to: 2, cursor: 1, next: undefined, stops: 1 },
  ])("judges the end of a window that $change by its length at the tick", ({ from, to, cursor, next, stops }) => {
    vi.useFakeTimers();
    try {
      const harness = show(log(from), cursor, true);
      advance(600);
      show(log(to), cursor, true);
      const stop = harness.onPlay = vi.fn();
      show(log(to), cursor, true);
      advance(300);
      expect(harness.onCursor).toHaveBeenCalledExactlyOnceWith(next);
      expect(stop).toHaveBeenCalledTimes(stops);
    } finally { vi.useRealTimers(); }
  });

  // Stateful like App, so pause, seek and the end of the replay really flip `playing`.
  function replay() {
    const moved = vi.fn<(value: number | undefined) => void>();
    function Replay() {
      const [playing, setPlaying] = useState(true);
      const [cursor, setCursor] = useState<number>();
      return createElement(Timeline, { events: log(3), playing, cursor, onPlay: () => setPlaying(value => !value), onCursor: value => { moved(value); setCursor(value); } });
    }
    const host = document.createElement("div");
    document.body.append(host);
    live = { host, root: createRoot(host), onCursor: moved, onPlay: vi.fn<() => void>() };
    act(() => { live!.root.render(createElement(Replay)); });
    return { host, moved };
  }

  it("steps every 900ms to the end, returns to live and leaves no timer behind", () => {
    vi.useFakeTimers();
    try {
      const { host, moved } = replay();
      for (let step = 0; step < 4; step++) advance(900);
      expect(moved.mock.calls).toEqual([[0], [1], [2], [undefined]]);
      expect(playButton(host).getAttribute("aria-label")).toBe("Play replay");
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    { action: "pause", label: "Pause replay", calls: [[0]] },
    { action: "a manual seek", label: "Next event", calls: [[0], [1]] },
  ])("drops the pending step after $action", ({ label, calls }) => {
    vi.useFakeTimers();
    try {
      const { host, moved } = replay();
      advance(900);
      advance(600);
      act(() => { host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click(); });
      expect(vi.getTimerCount()).toBe(0);
      advance(3000);
      expect(moved.mock.calls).toEqual(calls);
    } finally { vi.useRealTimers(); }
  });
});
