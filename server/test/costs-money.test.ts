import { describe, expect, it } from "vitest";
import { apportion, localeFrom, roundMinor } from "../src/costs/money.js";

describe("apportion", () => {
  it("rounds parts to add up to the total, largest remainder first", () => {
    expect(apportion([2379.52, 2059.2], 4439)).toEqual([2380, 2059]);
    expect(apportion([1 / 3, 1 / 3, 1 / 3], 1)).toEqual([1, 0, 0]);
    expect(apportion([], 0)).toEqual([]);
  });

  it("refuses negative entries and a total below the whole parts", () => {
    expect(() => apportion([5, -1], 4)).toThrow(/zero or more/);
    expect(() => apportion([5.5, 3], 7)).toThrow(/below the sum/);
  });
});

describe("helpers", () => {
  it("rounds halves away from zero", () => {
    expect(roundMinor(0.5)).toBe(1);
    expect(roundMinor(-0.5)).toBe(-1);
    // Float noise just under a half settles to the half.
    expect(roundMinor(1.4999999999)).toBe(2);
    expect(roundMinor(1.49)).toBe(1);
  });

  it("reads the first Accept-Language tag", () => {
    expect(localeFrom("pl-PL,pl;q=0.9")).toBe("pl-PL");
    expect(localeFrom(undefined)).toBeUndefined();
    expect(localeFrom("!!")).toBeUndefined();
  });
});
