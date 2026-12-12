import { describe, expect, it } from "vitest";
import { dliFrom, EnvReadingInputSchema, LIGHT_FALLBACK, verdictFor } from "../src/env.js";
import { SETTINGS_DEFAULTS, SettingsPatchSchema, SettingsSchema } from "../src/settings.js";
import { LIGHT_LEVELS, ProfileSchema } from "../src/species.js";

describe("light helpers", () => {
  it("works out DLI rounded", () => expect(dliFrom(23000, 16)).toBe(19));
  it("verdict edges are inclusive", () => {
    expect(verdictFor(100, [100, 200])).toBe("in_range");
    expect(verdictFor(200, [100, 200])).toBe("in_range");
    expect(verdictFor(99, [100, 200])).toBe("low");
    expect(verdictFor(201, [100, 200])).toBe("high");
  });
  it("has a fallback for every light level", () => {
    for (const l of LIGHT_LEVELS) expect(LIGHT_FALLBACK[l]).toBeDefined();
  });
});
describe("schemas", () => {
  it("profile takes lux and dli, refuses min > max", () => {
    expect(ProfileSchema.safeParse({ lux: [1, 5], dli: [10, 20] }).success).toBe(true);
    expect(ProfileSchema.safeParse({ lux: [5, 1] }).success).toBe(false);
  });
  it("light_display defaults to lux and refuses others", () => {
    expect(SETTINGS_DEFAULTS.light_display).toBe("lux");
    expect(SettingsPatchSchema.safeParse({ light_display: "both" }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ light_display: "x" }).success).toBe(false);
    expect(SettingsSchema.shape.light_display).toBeDefined();
  });
  it("reading input accepts a batch target", () => {
    const id = "0b9f3a64-5a4e-4d59-9f6b-3d3e2c9a1b11";
    expect(
      EnvReadingInputSchema.safeParse({ target_type: "batch", target_id: id, metric: "lux", value: 5 }).success,
    ).toBe(true);
  });
});
