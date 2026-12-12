import { describe, expect, it } from "vitest";
import { scheduleHours, usedWatts } from "../src/gear/energy.js";

const base = { power: "fixed", watts: null, level: null, levelMax: null, measuredWatts: null, measuredLevel: null };

describe("usedWatts", () => {
  it.each([
    ["measured only", { measuredWatts: 41 }, 41],
    ["measured scales with level", { measuredWatts: 41, measuredLevel: 20, level: 30, levelMax: 100 }, 61.5],
    ["measured, no level then", { measuredWatts: 41, level: 30, levelMax: 100 }, 41],
    ["watts at a level", { watts: 200, level: 20, levelMax: 100 }, 40],
    ["fan 3 of 4", { watts: 200, level: 3, levelMax: 4 }, 150],
    ["no level", { watts: 40 }, 40],
    ["measured beats estimate", { watts: 200, level: 20, levelMax: 100, measuredWatts: 35 }, 35],
    ["nothing", {}, null],
    ["power none", { power: "none", watts: 40 }, null],
  ])("%s", (_n, over, want) => {
    expect(usedWatts({ ...base, ...over })).toBe(want);
  });
});

describe("scheduleHours", () => {
  it("counts across midnight", () => {
    expect(scheduleHours("06:00", "22:00")).toBe(16);
    expect(scheduleHours("22:00", "06:00")).toBe(8);
    expect(scheduleHours("06:00", "06:30")).toBe(0.5);
  });
});
