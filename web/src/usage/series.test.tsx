/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UsageObservation } from "../../../shared/protocol";
import type { UsagePoint } from "./select";
import { UsageSeries } from "./UsageSeries";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root, host: HTMLElement;
const onReview = vi.fn<(key: string) => void>();

function point(index: number, sample: Partial<UsageObservation> = {}, replayable = true): UsagePoint {
  return {
    key: `key-${index}`, ts: index * 1000, replayable,
    sample: { piSessionId: `session-${index}`, source: "assistant", input: index * 10, output: 0, cacheRead: 0, cacheWrite: 0, ...sample },
  };
}
const series = (count: number, from = 1) => Array.from({ length: count }, (_, offset) => point(from + offset));
function show(points: readonly UsagePoint[]) { act(() => root.render(<UsageSeries points={points} onReview={onReview} />)); }

const bars = () => [...host.querySelectorAll<HTMLButtonElement>(".series-bar")];
const labels = () => bars().map(bar => bar.getAttribute("aria-label"));
const bar = (position: number) => bars().find(el => el.getAttribute("aria-label")!.startsWith(`Sample ${position} of `))!;
const detail = () => host.querySelector<HTMLElement>('[aria-label="Sample detail"]');
const fact = (name: string) => [...host.querySelectorAll(".series-facts div")]
  .find(row => row.querySelector("dt")!.textContent === name)?.querySelector("dd");
const pager = (name: "Older" | "Newer") => host.querySelector<HTMLButtonElement>(`button[aria-label="${name} samples"]`)!;
const reviewButton = () => [...host.querySelectorAll("button")].find(el => el.textContent === "Review sample");
function click(element: HTMLElement) { act(() => element.click()); }
function choose(metric: string) {
  const select = host.querySelector<HTMLSelectElement>('select[aria-label="Chart metric"]')!;
  act(() => { select.value = metric; select.dispatchEvent(new Event("change", { bubbles: true })); });
}
function press(element: Element, key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => { element.dispatchEvent(event); });
  return event;
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  onReview.mockClear();
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

it("renders nothing without samples", () => {
  show([]);
  expect(host.innerHTML).toBe("");
});

it("starts compact on the latest 24 samples in recorded order, without colliding selectors", () => {
  show(series(30));
  expect(bars()).toHaveLength(24);
  expect(labels()[0]).toBe("Sample 7 of 30: 70 tokens");
  expect(labels()[23]).toBe("Sample 30 of 30: 300 tokens");
  expect(host.textContent).toContain("Recorded order");
  expect(host.textContent).toContain("7–30 of 30");
  expect(detail()).toBeNull();
  expect(bars().every(el => el.getAttribute("aria-expanded") === "false")).toBe(true);
  expect([...host.querySelectorAll('[aria-label="Chart metric"] option')].map(option => option.textContent)).toEqual(["Tokens", "Prompt size", "Cache read", "Reported USD"]);
  // The surrounding dashboard and its tests look these up globally.
  expect(host.querySelector("input, .usage-row, .usage-summary, .usage-share")).toBeNull();
  expect([...host.querySelectorAll("button")].some(el => ["Usage", "REVIEW"].includes(el.textContent!))).toBe(false);
  expect(host.textContent).not.toMatch(/Review|\$|%/);
});

it("charts the prompt of single responses and never a sum of several requests", () => {
  show([point(1, { input: 10, cacheRead: 80, cacheWrite: 10, output: 500 }), point(2, { source: "toolResult", input: 900 })]);
  choose("prompt");
  expect(labels()).toEqual(["Sample 1 of 2: 100 prompt tokens", "Sample 2 of 2: not a single prompt"]);
  expect(bars().map(el => el.dataset.state)).toEqual(["value", "none"]);
  expect(host.textContent).toContain("Max 100 · 1 not a single prompt");
});

it("lets small screens inspect every visible sample without targeting a narrow bar", () => {
  show(series(30));
  const select = host.querySelector<HTMLSelectElement>('[aria-label="Inspect sample"]')!;
  expect(select.options).toHaveLength(25);
  expect(select.options[1]!.textContent).toContain("Sample 7 of 30");
  act(() => { select.value = "key-7"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(fact("Session")?.textContent).toBe("session-7");
  expect(detail()?.textContent).toContain("Observed");
  choose("cacheRead");
  expect(select.options[1]!.textContent).toContain("0 cache read tokens");
  click(reviewButton()!);
  expect(onReview).toHaveBeenCalledWith("key-7");
});

it("offers pages only when needed, and keeps an older page still while samples arrive", () => {
  show(series(24));
  expect(host.querySelector('button[aria-label="Older samples"]')).toBeNull();

  show(series(60));
  expect(pager("Newer").getAttribute("aria-disabled")).toBe("true");
  click(pager("Older"));
  expect(host.textContent).toContain("13–36 of 60");
  show(series(65));
  expect(host.textContent).toContain("13–36 of 65");
  click(pager("Older"));
  expect(host.textContent).toContain("1–24 of 65");
  expect(pager("Older").getAttribute("aria-disabled")).toBe("true");
  click(pager("Older"));
  expect(host.textContent).toContain("1–24 of 65");
  click(pager("Newer"));
  expect(host.textContent).toContain("25–48 of 65");
  click(pager("Newer"));
  expect(host.textContent).toContain("42–65 of 65");
  show(series(66));
  expect(host.textContent).toContain("43–66 of 66");
});

it("opens one sample's detail by identity and never moves to another sample on live deltas", () => {
  show(series(30));
  click(bar(30));
  expect(bar(30).getAttribute("aria-expanded")).toBe("true");
  expect(bar(30).getAttribute("aria-controls")).toBe(detail()!.id);
  expect(fact("Session")!.textContent).toBe("session-30");
  expect(fact("Source")!.textContent).toBe("Assistant");
  expect(fact("Tokens")!.textContent).toBe("300");

  show(series(60));
  expect(fact("Session")!.textContent).toBe("session-30");
  expect(bar(30).getAttribute("aria-expanded")).toBe("true");
  expect(host.textContent).toContain("7–30 of 60");

  click(bar(30));
  expect(detail()).toBeNull();
  // Closing the detail resumes following the latest samples.
  expect(host.textContent).toContain("37–60 of 60");
});

it("shows the four counters of the selected sample", () => {
  show([point(1, { source: "toolResult", input: 5000, output: 2000, cacheRead: 80000, cacheWrite: 3000 })]);
  click(bar(1));
  expect(fact("Source")!.textContent).toBe("Tool results");
  expect(fact("Tokens")!.textContent).toBe("90,000");
  expect([...detail()!.querySelectorAll(".token-counts > div")].map(row => row.textContent))
    .toEqual(["Input5,000", "Output2,000", "Cache read80,000", "Cache write3,000"]);
});

it("keeps the picked sample in a frozen Review prefix and restores the same page in Live", () => {
  show(series(60));
  click(bar(40));
  show(series(40));
  expect(fact("Session")!.textContent).toBe("session-40");
  expect(bar(40).getAttribute("aria-expanded")).toBe("true");
  expect(host.textContent).toContain("17–40 of 40");
  show(series(60));
  expect(fact("Session")!.textContent).toBe("session-40");
  expect(host.textContent).toContain("37–60 of 60");
});

it("keeps a selection that survives a scope or window change and permanently drops an expired one", () => {
  const all = series(30);
  show(all);
  click(bar(20));
  show(all.slice(10));
  expect(fact("Session")!.textContent).toBe("session-20");
  show([all[0]!, all[19]!]);
  expect(fact("Session")!.textContent).toBe("session-20");

  show(all.filter(value => value.key !== "key-20"));
  expect(detail()).toBeNull();
  expect(reviewButton()).toBeUndefined();
  expect(host.textContent).toContain("6–29 of 29");
  show(all);
  expect(detail()).toBeNull();
  expect(onReview).not.toHaveBeenCalled();
});

it("returns to the latest page when an older page expires", () => {
  show(series(60));
  click(pager("Older"));
  click(pager("Older"));
  show(series(36, 25));
  expect(host.textContent).toContain("13–36 of 36");
  show(series(60));
  expect(host.textContent).toContain("37–60 of 60");
});

it("jumps with the selected key only for replayable samples", () => {
  show([point(1, {}, false), point(2)]);
  click(bar(1));
  expect(reviewButton()).toBeUndefined();
  expect(detail()!.textContent).toContain("Review unavailable");
  click(bar(2));
  expect(detail()!.textContent).not.toContain("unavailable");
  click(reviewButton()!);
  expect(onReview.mock.calls).toEqual([["key-2"]]);

  show([point(1, {}, false), point(2, {}, false)]);
  expect(reviewButton()).toBeUndefined();
  expect(detail()!.textContent).toContain("Review unavailable");
});

it("switches metric and keeps missing, zero and micro amounts apart", () => {
  show([point(1), point(2, { costUsd: 0 }), point(3, { costUsd: 0.000001, cacheRead: 500 }), point(4, { costUsd: 0.25 })]);
  choose("cost");
  expect(labels()).toEqual([
    "Sample 1 of 4: USD not reported", "Sample 2 of 4: $0.0000 reported",
    "Sample 3 of 4: $0.000001 reported", "Sample 4 of 4: $0.2500 reported",
  ]);
  expect(bars().map(el => el.dataset.state)).toEqual(["missing", "zero", "value", "value"]);
  expect(host.textContent).toContain("Max $0.2500");
  expect(host.textContent).toContain("1 not reported");

  for (const [position, text, state] of [[1, "Not reported", "missing"], [2, "$0.0000", "zero"], [3, "$0.000001", "reported"]] as const) {
    click(bar(position));
    expect(fact("Reported USD")!.textContent).toBe(text);
    expect(fact("Reported USD")!.getAttribute("data-price")).toBe(state);
  }

  choose("cacheRead");
  expect(labels()[2]).toBe("Sample 3 of 4: 500 cache read tokens");
  expect(bars().map(el => el.dataset.state)).toEqual(["zero", "zero", "value", "zero"]);
  expect(fact("Session")!.textContent).toBe("session-3");

  show([point(1)]);
  choose("cost");
  expect(host.textContent).toContain("No USD reported");
  expect(host.textContent).not.toContain("$");
});

it("is one tab stop with arrow-key movement, and Escape closes the detail without bubbling further", () => {
  show(series(3));
  const stops = () => bars().map(el => el.tabIndex);
  expect(stops()).toEqual([-1, -1, 0]);
  act(() => bar(3).focus());
  press(bar(3), "ArrowLeft");
  expect(document.activeElement).toBe(bar(2));
  expect(stops()).toEqual([-1, 0, -1]);
  press(bar(2), "Home");
  expect(document.activeElement).toBe(bar(1));
  press(bar(1), "ArrowLeft");
  expect(document.activeElement).toBe(bar(1));
  press(bar(1), "End");
  expect(document.activeElement).toBe(bar(3));
  expect(bars().every(el => el.type === "button")).toBe(true);

  expect(press(bar(3), "Escape").defaultPrevented).toBe(false);
  click(bar(2));
  act(() => reviewButton()!.focus());
  expect(press(reviewButton()!, "Escape").defaultPrevented).toBe(true);
  expect(detail()).toBeNull();
  expect(document.activeElement).toBe(bar(2));

  // The closed sample may have left the resumed page: focus stays inside the chart.
  click(bar(2));
  act(() => reviewButton()!.focus());
  show(series(40));
  press(reviewButton()!, "Escape");
  expect(bar(2)).toBeUndefined();
  expect(document.activeElement).toBe(bar(40));
});
