import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import {
  DateSchema,
  END_STATUSES,
  effectiveProfile,
  HarvestInputSchema,
  harvestStats,
  harvestWeeks,
  lastWeeks,
  PlantInputSchema,
  recordHarvestIds,
  type Species,
  SpeciesSchema,
  startingStage,
  TimeSchema,
} from "../src/index.js";

const dir = fileURLToPath(new URL("../../../data/species", import.meta.url));
const load = (id: string): Species => SpeciesSchema.parse(parse(readFileSync(`${dir}/${id}.yaml`, "utf8")));
const pepper = load("capsicum-annuum");
const strawberry = load("fragaria-vesca");

describe("startingStage", () => {
  it("seed starts at germinating", () => {
    expect(startingStage({ stages: ["germinating", "seedling"] }, "seed")).toBe("germinating");
  });
  it("falls back to the first stage when germinating isn't allowed", () => {
    expect(startingStage({ stages: ["rooting", "growing", "dormant"] }, "seed")).toBe("rooting");
  });
  it("cutting starts at rooting", () => {
    expect(startingStage({ stages: ["rooting", "growing", "dormant"] }, "cutting")).toBe("rooting");
  });
  it("bought takes the chosen stage", () => {
    expect(startingStage({ stages: ["rooting", "growing", "dormant"] }, "bought", "growing")).toBe("growing");
  });
  it("bought or division without a choice starts grown, not at germinating", () => {
    const fruiting = ["germinating", "rooting", "seedling", "vegetative", "flowering", "fruiting"] as const;
    expect(startingStage({ stages: fruiting }, "bought")).toBe("vegetative");
    expect(startingStage({ stages: fruiting }, "division")).toBe("vegetative");
    expect(startingStage({ stages: ["rooting", "growing", "dormant"] }, "bought")).toBe("growing");
    expect(startingStage({ stages: ["germinating", "rooting", "seedling"] }, "bought")).toBe("seedling");
  });
  it("a chosen stage the species lacks falls back to the first", () => {
    expect(startingStage({ stages: ["rooting", "growing"] }, "bought", "fruiting")).toBe("rooting");
  });
});

describe("effectiveProfile", () => {
  it("overrides win for their stage", () => {
    expect(effectiveProfile(pepper, "fruiting", { fruiting: { ec: [2.0, 2.2] } }).ec).toEqual([2.0, 2.2]);
    expect(effectiveProfile(pepper, "fruiting", { fruiting: { ec: [2.0, 2.2] } }).ph).toEqual([5.8, 6.3]);
  });
  it("falls back to the species default", () => {
    expect(effectiveProfile(strawberry, "vegetative").ph).toEqual([5.5, 6.2]);
  });
  it("override default applies under the override stage", () => {
    const p = effectiveProfile(strawberry, "seedling", {
      default: { ec: [1, 1.1], ph: [6, 6.1] },
      seedling: { ph: [6.2, 6.3] },
    });
    expect(p).toMatchObject({ ec: [1, 1.1], ph: [6.2, 6.3], water_c: [20, 24] });
  });
});

describe("harvestStats", () => {
  it("totals, extremes and per-week", () => {
    const s = harvestStats([
      { time: "2026-07-06T10:00:00Z", count: 3, weight_g: 120 },
      { time: "2026-07-08T10:00:00Z", count: null, weight_g: 80 },
      { time: "2026-07-14T10:00:00Z", count: 2, weight_g: null },
    ]);
    expect(s).toMatchObject({
      harvests: 3,
      total_count: 5,
      total_weight_g: 200,
      best_g: 120,
      worst_g: 80,
      average_g: 100,
    });
    expect(s.per_week).toEqual([
      { week: "2026-W28", count: 3, weight_g: 200 },
      { week: "2026-W29", count: 2, weight_g: 0 },
    ]);
  });
  it("ISO week across the year boundary", () => {
    // 2027-01-01 is a Friday → still week 53 of 2026.
    expect(harvestStats([{ time: "2027-01-01T12:00:00Z", count: 1, weight_g: null }]).per_week[0]!.week).toBe(
      "2026-W53",
    );
  });
  it("no weights → null extremes", () => {
    expect(harvestStats([{ time: "2026-07-06T10:00:00Z", count: 1, weight_g: null }])).toMatchObject({
      best_g: null,
      worst_g: null,
      average_g: null,
    });
    expect(harvestStats([])).toMatchObject({ harvests: 0, per_week: [] });
  });
});

describe("harvestWeeks", () => {
  it("counts every week since the first harvest, not only weeks with one", () => {
    expect(harvestWeeks("2026-07-06T10:00:00Z", "2026-07-06T20:00:00Z")).toBe(1);
    expect(harvestWeeks("2026-07-06T10:00:00Z", "2026-07-12T23:00:00Z")).toBe(1);
    expect(harvestWeeks("2026-07-06T10:00:00Z", "2026-07-13T10:00:00Z")).toBe(2);
    expect(harvestWeeks("2026-07-06T10:00:00Z", "2026-08-31T10:00:00Z")).toBe(9);
  });
  it("never less than one week", () => {
    expect(harvestWeeks(null, "2026-07-06T10:00:00Z")).toBe(1);
    expect(harvestWeeks("2026-07-10T10:00:00Z", "2026-07-06T10:00:00Z")).toBe(1);
  });
});

describe("schemas", () => {
  it("harvest needs a count or a weight", () => {
    expect(HarvestInputSchema.safeParse({ note: "x" }).success).toBe(false);
    expect(HarvestInputSchema.safeParse({ weight_g: 12.5 }).success).toBe(true);
  });
  it("dates must be real", () => {
    expect(DateSchema.safeParse("2026-02-30").success).toBe(false);
    expect(DateSchema.safeParse("2026-02-28").success).toBe(true);
    expect(DateSchema.safeParse("2026-2-28").success).toBe(false);
  });
  it("dates stay within years 1900–2199 (the database has no year 0)", () => {
    for (const d of ["0000-01-01", "0001-01-01", "1899-12-31", "2200-01-01", "9999-12-31"])
      expect(DateSchema.safeParse(d).success).toBe(false);
    for (const d of ["1900-01-01", "2199-12-31"]) expect(DateSchema.safeParse(d).success).toBe(true);
  });
  it("times need an offset", () => {
    expect(TimeSchema.safeParse("2026-07-06T10:00:00Z").success).toBe(true);
    expect(TimeSchema.safeParse("2026-07-06T10:00:00+02:00").success).toBe(true);
    expect(TimeSchema.safeParse("2026-07-06T10:00:00").success).toBe(false);
  });
  it("end statuses exclude alive", () => {
    expect(END_STATUSES).not.toContain("alive");
    expect(END_STATUSES).toContain("dead");
  });
  it("a plant input", () => {
    expect(
      PlantInputSchema.safeParse({ name: "Pepper 1", species_id: "capsicum-annuum", origin: "seed" }).success,
    ).toBe(true);
    expect(PlantInputSchema.safeParse({ name: "", species_id: "x", origin: "seed" }).success).toBe(false);
    expect(PlantInputSchema.safeParse({ name: "P", species_id: "x", origin: "stolen" }).success).toBe(false);
  });
});

describe("fruit stats and records", () => {
  const t = (d: number) => `2026-07-0${d}T10:00:00Z`;
  it("fruit stats come from per-fruit weights", () => {
    const s = harvestStats([
      { time: t(1), count: 2, weight_g: 50, fruits_g: [20, 30] },
      { time: t(2), count: 1, weight_g: 10, fruits_g: [10] },
    ]);
    expect(s).toMatchObject({ biggest_fruit_g: 30, smallest_fruit_g: 10, average_fruit_g: 20 });
  });
  it("average falls back to weight ÷ count", () => {
    expect(harvestStats([{ time: t(1), count: 4, weight_g: 100 }])).toMatchObject({
      average_fruit_g: 25,
      biggest_fruit_g: null,
      smallest_fruit_g: null,
    });
  });
  it("records are strict improvements in time order", () => {
    const ids = recordHarvestIds([
      { id: "h3", time: t(3), fruits_g: [25] },
      { id: "h1", time: t(1), fruits_g: [20] },
      { id: "h2", time: t(2), fruits_g: [20] },
      { id: "h0", time: t(4), fruits_g: null },
    ]);
    expect([...ids].sort()).toEqual(["h1", "h3"]);
  });
});

describe("lastWeeks", () => {
  it("lastWeeks fills empty weeks", () => {
    const w = lastWeeks(
      [
        { week: "2026-W45", weight_g: 30 },
        { week: "2026-W47", weight_g: 52 },
      ],
      new Date("2026-11-22T12:00:00Z"),
      4,
    );
    expect(w.map((x) => x.week)).toEqual(["2026-W44", "2026-W45", "2026-W46", "2026-W47"]);
    expect(w.map((x) => x.weight_g)).toEqual([0, 30, 0, 52]);
    expect(w.map((x) => x.label)).toEqual(["W44", "W45", "W46", "W47"]);
  });

  it("lastWeeks crosses the year", () => {
    expect(lastWeeks([], new Date("2027-01-06T12:00:00Z"), 3).map((x) => x.week)).toEqual([
      "2026-W52",
      "2026-W53",
      "2027-W01",
    ]);
  });
});
