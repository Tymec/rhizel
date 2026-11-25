import { describe, expect, it } from "vitest";
import { PacketInputSchema, packetAge, packetUsedUp, SpeciesSchema } from "../src/index.js";

const packed = (d: string) => ({ packed_on: d, bought_on: null });

describe("packetAge", () => {
  it("says sow soon in the last six months of the seed life", () => {
    expect(packetAge(packed("2023-03-01"), 3, "2025-09-01")).toEqual({ hint: "sow_soon", keeps_until: "2026-03-01" });
  });
  it("says nothing before the last six months", () => {
    expect(packetAge(packed("2023-03-01"), 3, "2025-08-31")).toEqual({ hint: null, keeps_until: "2026-03-01" });
  });
  it("still says sow soon on the last day", () => {
    expect(packetAge(packed("2023-03-01"), 3, "2026-03-01").hint).toBe("sow_soon");
  });
  it("says old after the seed life", () => {
    expect(packetAge(packed("2023-03-01"), 3, "2026-03-02").hint).toBe("old");
  });
  it("counts from the bought date when there is no packed date", () => {
    expect(packetAge({ packed_on: null, bought_on: "2024-05-10" }, 2, "2024-06-01")).toEqual({
      hint: null,
      keeps_until: "2026-05-10",
    });
  });
  it("prefers the packed date over the bought date", () => {
    expect(packetAge({ packed_on: "2020-01-01", bought_on: "2024-01-01" }, 1, "2024-06-01").hint).toBe("old");
  });
  it("has no hint without a date or a seed life", () => {
    expect(packetAge({ packed_on: null, bought_on: null }, 3, "2025-01-01")).toEqual({ hint: null, keeps_until: null });
    expect(packetAge(packed("2020-01-01"), null, "2025-01-01")).toEqual({ hint: null, keeps_until: null });
    expect(packetAge(packed("2020-01-01"), undefined, "2025-01-01")).toEqual({ hint: null, keeps_until: null });
  });
  it("lands a leap day on the last day of February", () => {
    expect(packetAge(packed("2024-02-29"), 1, "2024-03-01").keeps_until).toBe("2025-02-28");
  });
  it("clamps the six months back to a short month", () => {
    // keeps until 2026-08-31 → sow soon from 2026-02-28
    expect(packetAge(packed("2023-08-31"), 3, "2026-02-27").hint).toBe(null);
    expect(packetAge(packed("2023-08-31"), 3, "2026-02-28").hint).toBe("sow_soon");
  });
});

describe("packetUsedUp", () => {
  it("is used up at an exact zero", () => {
    expect(packetUsedUp({ count_kind: "exact", count: 0, used_up_at: null })).toBe(true);
  });
  it("is used up when marked, with seeds left", () => {
    expect(packetUsedUp({ count_kind: "exact", count: 3, used_up_at: "2026-01-01T00:00:00Z" })).toBe(true);
  });
  it("is in use otherwise", () => {
    expect(packetUsedUp({ count_kind: "approx", count: 0, used_up_at: null })).toBe(false);
    expect(packetUsedUp({ count_kind: "unknown", count: null, used_up_at: null })).toBe(false);
    expect(packetUsedUp({ count_kind: "exact", count: 1, used_up_at: null })).toBe(false);
  });
});

describe("PacketInputSchema", () => {
  const base = { species_id: "capsicum-chinense" };
  it("needs a count for an exact or approximate packet", () => {
    const r = PacketInputSchema.safeParse({ ...base, count_kind: "exact" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toBe("How many seeds?");
    expect(PacketInputSchema.safeParse({ ...base, count_kind: "approx" }).success).toBe(false);
  });
  it("refuses a count on an unknown packet", () => {
    expect(PacketInputSchema.safeParse({ ...base, count_kind: "unknown", count: 5 }).success).toBe(false);
  });
  it("takes a full packet", () => {
    const r = PacketInputSchema.parse({
      ...base,
      cultivar: " Habanada ",
      source: "Seed swap",
      packed_on: "2025-03-01",
      count_kind: "exact",
      count: 8,
      notes: "Sweet",
    });
    expect(r.cultivar).toBe("Habanada");
    expect(r.count).toBe(8);
  });
});

describe("species seed life", () => {
  const sp = {
    id: "x",
    names: { common: "X" },
    kind: "soil",
    stages: ["seedling"],
    profiles: {},
  };
  it("is optional, a whole number of years from 1 to 20, or null", () => {
    expect(SpeciesSchema.parse(sp).seed_life_years).toBeUndefined();
    expect(SpeciesSchema.parse({ ...sp, seed_life_years: 3 }).seed_life_years).toBe(3);
    expect(SpeciesSchema.parse({ ...sp, seed_life_years: null }).seed_life_years).toBeNull();
    expect(SpeciesSchema.safeParse({ ...sp, seed_life_years: 0 }).success).toBe(false);
    expect(SpeciesSchema.safeParse({ ...sp, seed_life_years: 21 }).success).toBe(false);
    expect(SpeciesSchema.safeParse({ ...sp, seed_life_years: 2.5 }).success).toBe(false);
  });
});
