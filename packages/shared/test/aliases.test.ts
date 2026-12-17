import { describe, expect, it } from "vitest";
import { ALIAS_LEN, ALIAS_MAX, AliasesSchema, foldAlias } from "../src/aliases.js";
import type { EquipmentView, ProductView } from "../src/gear.js";
import { EquipmentInputSchema, EquipmentPatchSchema, ProductInputSchema, ProductPatchSchema } from "../src/gear.js";
import type { NodeListItem } from "../src/nodes.js";
import { NodeUpdateSchema } from "../src/nodes.js";
import type { PacketView } from "../src/packets.js";
import { PacketInputSchema, PacketPatchSchema } from "../src/packets.js";
import type { AreaView, Location, Rack, SystemView } from "../src/places.js";
import {
  AreaInputSchema,
  AreaPatchSchema,
  LocationInputSchema,
  LocationPatchSchema,
  RackInputSchema,
  RackPatchSchema,
  SystemInputSchema,
  SystemPatchSchema,
} from "../src/places.js";
import type { PlantView } from "../src/plants.js";
import { PlantInputSchema, PlantPatchSchema } from "../src/plants.js";
import type { BatchView, VesselView } from "../src/propagation.js";
import {
  SeedBatchInputSchema,
  SeedBatchPatchSchema,
  VesselInputSchema,
  VesselPatchSchema,
} from "../src/propagation.js";
import type { SpeciesView } from "../src/species.js";
import { SpeciesInputSchema } from "../src/species.js";

type Has<T> = "aliases" extends keyof T ? true : never;
const ID = "11111111-1111-4111-8111-111111111111";

describe("AliasesSchema", () => {
  it("trims, drops nothing, refuses empty and over 40 characters", () => {
    expect(AliasesSchema.parse(["  Monstera ", "swiss cheese"])).toEqual(["Monstera", "swiss cheese"]);
    expect(AliasesSchema.safeParse([" "]).success).toBe(false);
    expect(AliasesSchema.safeParse([""]).success).toBe(false);
    expect(AliasesSchema.safeParse(["x".repeat(ALIAS_LEN)]).success).toBe(true);
    expect(AliasesSchema.safeParse(["x".repeat(ALIAS_LEN + 1)]).success).toBe(false);
    // Counted in characters (code points), the way the server counts them: 40 emoji are fine, 41 are not.
    expect(AliasesSchema.safeParse(["🌱".repeat(ALIAS_LEN)]).success).toBe(true);
    expect(AliasesSchema.safeParse(["🌱".repeat(ALIAS_LEN + 1)]).success).toBe(false);
  });

  it("refuses more than 10", () => {
    const ten = Array.from({ length: ALIAS_MAX }, (_, i) => `n${i}`);
    expect(AliasesSchema.safeParse(ten).success).toBe(true);
    expect(AliasesSchema.safeParse([...ten, "n10"]).success).toBe(false);
  });

  it("refuses a duplicate ignoring case and accents", () => {
    expect(AliasesSchema.safeParse(["Café", "cafe"]).success).toBe(false);
    expect(AliasesSchema.safeParse(["a", "A"]).success).toBe(false);
    expect(AliasesSchema.safeParse(["a", "b"]).success).toBe(true);
    expect(foldAlias(" Żółw ")).toBe("zołw");
  });
});

const species = {
  id: "ficus",
  names: { common: "Ficus" },
  kind: "soil",
  stages: ["vegetative"],
  profiles: { default: {} },
};

describe("every create and patch schema for the 12 alias kinds accepts aliases", () => {
  const aliases = ["one", "two"];
  const cases: [string, { safeParse: (v: unknown) => { success: boolean; data?: unknown } }, object][] = [
    ["location create", LocationInputSchema, { name: "Room" }],
    ["location patch", LocationPatchSchema, {}],
    ["area create", AreaInputSchema, { location_id: ID, name: "Shelf" }],
    ["area patch", AreaPatchSchema, {}],
    ["rack create", RackInputSchema, { location_id: ID, name: "Rack" }],
    ["rack patch", RackPatchSchema, {}],
    ["system create", SystemInputSchema, { location_id: ID, type: "dwc", name: "S", layout: { type: "single" } }],
    ["system patch", SystemPatchSchema, {}],
    ["vessel create", VesselInputSchema, { location_id: ID, name: "Pot", kind: "pot", medium: "soil" }],
    ["vessel patch", VesselPatchSchema, {}],
    ["batch create", SeedBatchInputSchema, { vessel_id: ID, packet_id: ID, sown_count: 3 }],
    ["batch patch", SeedBatchPatchSchema, {}],
    ["plant create", PlantInputSchema, { name: "P", species_id: "ficus", origin: "bought" }],
    ["plant patch", PlantPatchSchema, {}],
    ["equipment create", EquipmentInputSchema, { location_id: ID, kind: "tool", name: "Meter" }],
    ["equipment patch", EquipmentPatchSchema, {}],
    ["product create", ProductInputSchema, { name: "Feed", product_role: "nutrient", unit: "ml", size: 500 }],
    ["product patch", ProductPatchSchema, {}],
    ["packet create", PacketInputSchema, { species_id: "ficus", count_kind: "unknown" }],
    ["packet patch", PacketPatchSchema, {}],
    ["node patch", NodeUpdateSchema, {}],
    ["species create", SpeciesInputSchema, species],
  ];
  for (const [label, schema, base] of cases) {
    it(label, () => {
      const r = schema.safeParse({ ...base, aliases });
      expect(r.success, JSON.stringify(r)).toBe(true);
      expect((r.data as { aliases?: string[] }).aliases).toEqual(aliases);
      expect(schema.safeParse({ ...base, aliases: ["a", "A"] }).success).toBe(false);
    });
  }
});

describe("every view type for the 12 alias kinds carries aliases", () => {
  it("has an aliases list on each", () => {
    // Type-level: a missing field fails the typecheck.
    const views = [
      null as Location | null,
      null as Rack | null,
      null as AreaView | null,
      null as SystemView | null,
      null as VesselView | null,
      null as BatchView | null,
      null as PlantView | null,
      null as EquipmentView | null,
      null as ProductView | null,
      null as PacketView | null,
      null as NodeListItem | null,
      null as SpeciesView | null,
    ];
    // Compile-time: each type must have the `aliases` key (optional until every builder fills it).
    const present: [
      Has<Location>,
      Has<Rack>,
      Has<AreaView>,
      Has<SystemView>,
      Has<VesselView>,
      Has<BatchView>,
      Has<PlantView>,
      Has<EquipmentView>,
      Has<ProductView>,
      Has<PacketView>,
      Has<NodeListItem>,
      Has<SpeciesView>,
    ] = [true, true, true, true, true, true, true, true, true, true, true, true];
    expect(views).toHaveLength(12);
    expect(present).toHaveLength(12);
    expect(AliasesSchema.parse([])).toEqual([]);
  });
});
