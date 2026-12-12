import type { LightView } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { usedWattsPreview } from "../src/energy";
import { lightLine, luxText } from "../src/lightLine";
import { lightView } from "./fixtures";

const v = (o: Partial<LightView>) => lightView(o);

describe("luxText", () => {
  it("shortens thousands", () => {
    expect(luxText(23000)).toBe("23k lx");
    expect(luxText(800)).toBe("800 lx");
    expect(luxText(1500)).toBe("1.5k lx");
  });
});

describe("lightLine", () => {
  const inRange = v({ verdict: "in_range", dli: 26, dli_verdict: "in_range" });
  it("lux", () => {
    expect(lightLine(inRange, "lux")).toEqual({ text: "23k lx · in range", tone: "ok", fallbackToLux: false });
    expect(lightLine(v({ verdict: "low" }), "lux").tone).toBe("warn");
    expect(lightLine(v({ verdict: "high" }), "lux").text).toBe("23k lx · high");
  });
  it("dli", () => {
    expect(lightLine(inRange, "dli")).toEqual({ text: "≈ 26 mol/day · in range", tone: "ok", fallbackToLux: false });
    expect(lightLine(v({ dli: 8, dli_verdict: "low" }), "dli").text).toBe("≈ 8 mol/day · low");
  });
  it("both", () => {
    expect(lightLine(inRange, "both").text).toBe("23k lx · in range · ≈ 26 mol/day · in range");
    expect(lightLine(v({ verdict: "in_range", dli: 40, dli_verdict: "high" }), "both").tone).toBe("warn");
  });
  it("falls back to lux when no DLI can be worked out", () => {
    for (const d of ["dli", "both"] as const)
      expect(lightLine(v({ verdict: "in_range" }), d)).toEqual({
        text: "23k lx · in range",
        tone: "ok",
        fallbackToLux: true,
      });
  });
  it("shows numbers without a verdict when the stage has no range", () => {
    expect(lightLine(v({}), "lux")).toEqual({ text: "23k lx", tone: "muted", fallbackToLux: false });
    expect(lightLine(v({ dli: 26 }), "dli").text).toBe("≈ 26 mol/day");
    expect(lightLine(v({ verdict: "in_range", dli: 26 }), "both").text).toBe("23k lx · in range · ≈ 26 mol/day");
  });
  it("a stale reading shows its date and no verdict, in every setting", () => {
    const stale = v({ stale: true, time: "2026-11-03T12:00:00Z", verdict: "low", dli: 5, dli_verdict: "low" });
    for (const d of ["lux", "dli", "both"] as const)
      expect(lightLine(stale, d)).toEqual({ text: "23k lx · 3 Nov", tone: "muted", fallbackToLux: false });
  });
});

describe("usedWattsPreview", () => {
  const base = { watts: null, level: null, levelMax: null, measuredWatts: null, measuredLevel: null };
  it("matches the server's table", () => {
    expect(usedWattsPreview(base)).toBeNull();
    expect(usedWattsPreview({ ...base, watts: 200 })).toBe(200);
    expect(usedWattsPreview({ ...base, watts: 200, level: 20, levelMax: 100 })).toBe(40);
    expect(usedWattsPreview({ ...base, watts: 200, measuredWatts: 41, level: 30, measuredLevel: 20 })).toBe(61.5);
    expect(usedWattsPreview({ ...base, measuredWatts: 41, level: 30 })).toBe(41);
    expect(usedWattsPreview({ ...base, watts: 200, level: 3, levelMax: 4 })).toBe(150);
  });
});
