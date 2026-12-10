import { describe, expect, it } from "vitest";
import { AffectsQuerySchema, SCOPE_TARGETS, SERVE_TARGETS } from "../src/gear.js";
import { AREA_KINDS, AreaInputSchema, AreaMoveSchema, AreaPatchSchema } from "../src/places.js";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("area schemas", () => {
  it("trims the name, defaults the kind and refuses 61 characters", () => {
    const a = AreaInputSchema.parse({ location_id: uuid(1), name: "  Top shelf " });
    expect(a).toEqual({ location_id: uuid(1), name: "Top shelf", kind: "other" });
    expect(AreaInputSchema.safeParse({ location_id: uuid(1), name: "x".repeat(61) }).success).toBe(false);
    expect(AreaInputSchema.safeParse({ location_id: uuid(1), name: "x".repeat(60) }).success).toBe(true);
    expect(AreaInputSchema.safeParse({ location_id: uuid(1), name: "  " }).success).toBe(false);
    expect(AreaInputSchema.safeParse({ location_id: uuid(1), name: "a", kind: "nope" }).success).toBe(false);
  });

  it("every kind parses", () => {
    for (const kind of AREA_KINDS)
      expect(AreaInputSchema.safeParse({ location_id: uuid(1), name: "a", kind }).success).toBe(true);
  });

  it("a patch needs a name or a kind", () => {
    expect(AreaPatchSchema.safeParse({}).success).toBe(false);
    expect(AreaPatchSchema.safeParse({ kind: "shelf" }).success).toBe(true);
    expect(AreaPatchSchema.safeParse({ name: " Sill " }).data).toEqual({ name: "Sill" });
  });

  it("a move takes 1 to 100 distinct items", () => {
    const item = (n: number) => ({ type: "vessel" as const, id: uuid(n) });
    expect(AreaMoveSchema.safeParse({ area_id: null, items: [] }).success).toBe(false);
    expect(AreaMoveSchema.safeParse({ area_id: null, items: [item(1)] }).success).toBe(true);
    expect(
      AreaMoveSchema.safeParse({ area_id: uuid(9), items: Array.from({ length: 100 }, (_, i) => item(i)) }).success,
    ).toBe(true);
    expect(
      AreaMoveSchema.safeParse({ area_id: uuid(9), items: Array.from({ length: 101 }, (_, i) => item(i)) }).success,
    ).toBe(false);
    expect(AreaMoveSchema.safeParse({ area_id: null, items: [item(1), item(1)] }).success).toBe(false);
    // The same id as a system and a vessel are two different things.
    expect(AreaMoveSchema.safeParse({ area_id: null, items: [item(1), { type: "system", id: uuid(1) }] }).success).toBe(
      true,
    );
    expect(AreaMoveSchema.safeParse({ area_id: null, items: [{ type: "plant", id: uuid(1) }] }).success).toBe(false);
  });
});

describe("scope targets", () => {
  it("an area is a scope target but never a serve target", () => {
    expect(SCOPE_TARGETS).toContain("area");
    expect(SERVE_TARGETS).not.toContain("area");
    for (const t of SERVE_TARGETS) expect(SCOPE_TARGETS).toContain(t);
  });

  it("affects answers for plants, systems, vessels and batches", () => {
    expect(AffectsQuerySchema.safeParse({ type: "batch", id: uuid(1) }).success).toBe(true);
    expect(AffectsQuerySchema.safeParse({ type: "area", id: uuid(1) }).success).toBe(false);
  });
});
