/** @vitest-environment jsdom */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createGraphState, entityKey, fallbackInstance, type GraphState } from "../../src/reducer";
import { TrafficView } from "./Activity";
import { computeLayout } from "./layout";
import { Navigator } from "./Navigator";

let root: Root, host: HTMLElement, graph: GraphState;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  graph = createGraphState();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

function type(value: string) {
  const input = host.querySelector<HTMLInputElement>("input[type=search]")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return input;
}

it("searches behave the same: clear keeps focus, Escape clears once and then reaches the panel", () => {
  const outer = vi.fn();
  document.addEventListener("keydown", outer);
  try {
    for (const view of [<TrafficView key="t" graph={graph} onSelect={() => {}} />, <Navigator key="n" graph={graph} onSelect={() => {}} />]) {
      outer.mockClear();
      act(() => root.render(view));
      const input = type("absent");
      act(() => host.querySelector<HTMLButtonElement>('.search-box button[aria-label^="Clear"]')!.click());
      expect(input.value).toBe("");
      expect(document.activeElement).toBe(input);
      type("again");
      const escape = () => act(() => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      escape();
      expect(input.value).toBe("");
      expect(outer).not.toHaveBeenCalled();
      escape();
      expect(outer).toHaveBeenCalledOnce();
    }
  } finally { document.removeEventListener("keydown", outer); }
});

it("colors silence as a notice, idleness as neutral and only failure as failure", () => {
  const color = (status: string) => {
    const key = entityKey("p", status);
    const state = { ...graph, instances: { [key]: { ...fallbackInstance("p", status, 1), status } } };
    return computeLayout(state, 900, 600, true).rects.find(rect => rect.entity.key === key)!.color;
  };
  const failed = color("failed");
  expect(color("stale")).not.toBe(failed);
  expect(color("stale")).not.toBe(color("active"));
  expect(color("idle")).toBe(color("stopped"));
});
