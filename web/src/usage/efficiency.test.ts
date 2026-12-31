import { expect, it } from "vitest";
import type { UsageObservation } from "../../../shared/protocol";
import { cachedInput, ratePerMillion } from "./efficiency";
import { period, rate } from "./format";

const sample = (values: Partial<UsageObservation>): UsageObservation =>
  ({ piSessionId: "atlas", source: "assistant", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...values });

it("measures cached input against everything sent, never against output", () => {
  expect(cachedInput(sample({ input: 10, cacheRead: 80, cacheWrite: 10, output: 900 }))).toBe(.8);
  expect(cachedInput(sample({ input: 10 }))).toBe(0);
  expect(cachedInput(sample({ output: 10 }))).toBeUndefined();
});

it("averages priced samples only, so missing amounts cannot make a row look cheap", () => {
  const priced = sample({ input: 1_000_000, costUsd: 2 });
  expect(ratePerMillion([priced, sample({ input: 9_000_000 })])).toBe(2);
  expect(ratePerMillion([sample({ input: 5 })])).toBeUndefined();
  // Zero can be a missing model rate: it is not evidence of a free model.
  expect(ratePerMillion([sample({ input: 5, costUsd: 0 })])).toBeUndefined();
  expect(ratePerMillion([sample({ costUsd: 1 })])).toBeUndefined();
});

it("states the observed period from the extremes, whatever the arrival order", () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour, 5).getTime();
  const time = (ts: number) => new Date(ts).toLocaleString([], { timeStyle: "short" });
  expect(period([])).toBeUndefined();
  expect(period([at(1, 9), at(1, 9) + 1000])).toBe(time(at(1, 9)));
  expect(period([at(1, 12), at(1, 9), at(1, 10)])).toBe(`${time(at(1, 9))} – ${time(at(1, 12))}`);
  // Two days with the same hour must not collapse into one moment.
  expect(period([at(2, 9), at(1, 9)])).toContain(" – ");
});

it("never rounds a positive rate to zero", () => {
  expect(rate(.004)).toBe("<$0.01");
  expect(rate(15)).toBe("$15.00");
});
