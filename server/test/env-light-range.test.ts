import { describe, expect, it } from "vitest";
import { rangeFor } from "../src/env/light.js";

const data = (profiles: Record<string, object>) => ({ profiles }) as never;

describe("rangeFor", () => {
  it("uses the stage's lux", () => {
    const sp = data({ default: { light: "medium" }, seedling: { lux: [15000, 25000], dli: [10, 15] } });
    expect(rangeFor(sp, "seedling")).toEqual({ range: [15000, 25000], range_from: "stage", dli_range: [10, 15] });
  });
  it("falls back to the light level", () => {
    const sp = data({ default: { light: "direct" }, seedling: {} });
    expect(rangeFor(sp, "seedling")).toEqual({ range: [20000, 50000], range_from: "light", dli_range: null });
  });
  it("has none without lux or light", () => {
    expect(rangeFor(data({ default: {}, vegetative: {} }), "vegetative")).toEqual({
      range: null,
      range_from: null,
      dli_range: null,
    });
  });
  it("a plant override wins", () => {
    const sp = data({ default: { lux: [1000, 2000] }, vegetative: {} });
    expect(rangeFor(sp, "vegetative", { default: { lux: [3000, 4000] } })).toMatchObject({
      range: [3000, 4000],
      range_from: "override",
    });
  });
});
