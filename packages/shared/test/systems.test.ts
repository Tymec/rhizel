import { describe, expect, test } from "vitest";
import { CREATABLE_TYPES, initialStatus, SYSTEM_TYPES, waterRisk } from "../src/index.js";

describe("initialStatus", () => {
  test("water-holding systems start in commissioning", () => {
    expect(initialStatus("static")).toBe("commissioning");
    expect(initialStatus("active")).toBe("commissioning");
  });
  test("systems without water risk start active", () => {
    expect(initialStatus("none")).toBe("active");
  });
});

describe("waterRisk", () => {
  test("no volume falls back to the type default", () => {
    expect(waterRisk("dwc")).toBe("static");
    expect(waterRisk("kratky")).toBe("static");
  });
  test("free-water volume decides for water_culture", () => {
    expect(
      waterRisk("water_culture", { shape: "round", dims_mm: { top_d: 100, bottom_d: 90, h: 150 }, volume_l: 2 }),
    ).toBe("none");
    expect(
      waterRisk("water_culture", { shape: "round", dims_mm: { top_d: 200, bottom_d: 180, h: 200 }, volume_l: 5 }),
    ).toBe("static");
  });
  test("soil_pot is none whatever the pot size", () => {
    expect(waterRisk("soil_pot")).toBe("none");
    expect(
      waterRisk("soil_pot", { shape: "round", dims_mm: { top_d: 250, bottom_d: 200, h: 250 }, volume_l: 10 }),
    ).toBe("none");
  });
  test("override raises the level", () => {
    expect(waterRisk("soil_pot", undefined, "static")).toBe("static");
    expect(waterRisk("soil_pot", undefined, "active")).toBe("active");
  });
  test("override can't lower the level", () => {
    expect(waterRisk("dwc", undefined, "none")).toBe("static");
  });
  test("tower is always active", () => {
    expect(waterRisk("tower")).toBe("active");
  });
});

describe("system types", () => {
  test("v1 creatable types", () => {
    expect(CREATABLE_TYPES).toEqual(
      expect.arrayContaining(["dwc", "kratky", "hydroculture", "soil_pot", "water_culture"]),
    );
  });
  test("rdwc, nft and tower exist but are not creatable in v1", () => {
    for (const t of ["rdwc", "nft", "tower"] as const) {
      expect(CREATABLE_TYPES).not.toContain(t);
      expect(SYSTEM_TYPES).toContain(t);
    }
  });
});
