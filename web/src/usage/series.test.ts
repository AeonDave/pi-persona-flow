import { describe, expect, it } from "vitest";
import { exactUsd, PAGE_SIZE, pageBounds } from "./series";

describe("exact reported USD", () => {
  it("keeps zero, micro amounts and ordinary amounts readable and distinct", () => {
    expect(exactUsd(0)).toBe("$0.0000");
    expect(exactUsd(0.000001)).toBe("$0.000001");
    expect(exactUsd(1e-7)).toBe("$0.0000001");
    expect(exactUsd(0.0123456)).toBe("$0.0123456");
    expect(exactUsd(1234.5)).toBe("$1,234.5000");
  });

  it("drops binary noise but never prints a positive amount as zero", () => {
    expect(exactUsd(0.1 + 0.2)).toBe("$0.3000");
    expect(exactUsd(1e-25)).toBe("$1e-25");
  });
});

describe("page bounds", () => {
  it("ends a page at the requested position and keeps it full whenever possible", () => {
    expect(PAGE_SIZE).toBe(24);
    expect(pageBounds(60, 60)).toEqual({ start: 36, end: 60 });
    expect(pageBounds(60, 36)).toEqual({ start: 12, end: 36 });
    expect(pageBounds(60, 10)).toEqual({ start: 0, end: 24 });
    expect(pageBounds(30, 50)).toEqual({ start: 6, end: 30 });
    expect(pageBounds(3, 1)).toEqual({ start: 0, end: 3 });
    expect(pageBounds(0, 0)).toEqual({ start: 0, end: 0 });
  });
});
