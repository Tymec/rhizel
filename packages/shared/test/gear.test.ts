import { describe, expect, it } from "vitest";
import { DoneSchema, MaintenanceInputSchema } from "../src/care.js";
import {
  doseAtLitres,
  doseFor,
  EquipmentInputSchema,
  EquipmentPatchSchema,
  NUTRIENT_CARE_KINDS,
  ProductPatchSchema,
  percentLeft,
  ROLES_FOR,
  roundLeft,
  toSmall,
  UseLineSchema,
  UseSetSchema,
} from "../src/gear.js";
import { SystemInputSchema } from "../src/places.js";
import { TreatmentInputSchema } from "../src/plants.js";
import { SeedBatchInputSchema } from "../src/propagation.js";

const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

describe("gear helpers", () => {
  it("converts to the small unit", () => {
    expect(toSmall(5, "l")).toBe(5000);
    expect(toSmall(10, "kg")).toBe(10000);
    expect(toSmall(50, "pcs")).toBe(50);
    expect(toSmall(250, "ml")).toBe(250);
  });

  it("computes percent left, clamped, and rounds to ten", () => {
    expect(percentLeft(5, "l", 1500)).toBe(70);
    expect(percentLeft(1, "l", 1200)).toBe(0);
    expect(percentLeft(1, "l", 0)).toBe(100);
    expect(roundLeft(64)).toBe(60);
    expect(roundLeft(65)).toBe(70);
  });

  it("picks the stage dose, then the general dose, else nothing", () => {
    const p = { dose_per_l: 4, dose_by_stage: { vegetative: 3 } };
    expect(doseFor(p, "vegetative")).toEqual({ per_l: 3, from: "stage" });
    expect(doseFor(p, "flowering")).toEqual({ per_l: 4, from: "per_l" });
    expect(doseFor(p, null)).toEqual({ per_l: 4, from: "per_l" });
    expect(doseFor({ dose_per_l: null, dose_by_stage: {} }, "vegetative")).toBeNull();
  });

  it("works a dose out at other litres: per-litre and stage doses scale, last time's amount stays", () => {
    const d = {
      litres: 18,
      stage: null,
      items: [
        { product_id: ID, name: "A", amount: 36, per_l: 2, from: "per_l" as const },
        { product_id: ID2, name: "B", amount: 40, per_l: null, from: "last" as const },
        { product_id: ID, name: "C", amount: 1.8, per_l: 0.1, from: "stage" as const },
      ],
    };
    expect(doseAtLitres(d, 18.5)).toEqual({
      litres: 18.5,
      stage: null,
      items: [{ ...d.items[0], amount: 37 }, d.items[1], { ...d.items[2], amount: 1.9 }],
    });
  });
});

describe("gear schemas", () => {
  it("UseSetSchema takes exactly one log id", () => {
    const uses = [{ product_id: ID, amount: 5 }];
    expect(UseSetSchema.safeParse({ maintenance_id: ID, uses }).success).toBe(true);
    expect(UseSetSchema.safeParse({ treatment_id: ID, uses }).success).toBe(true);
    expect(UseSetSchema.safeParse({ maintenance_id: ID, treatment_id: ID2, uses }).success).toBe(false);
    expect(UseSetSchema.safeParse({ uses }).success).toBe(false);
  });

  it("UseLineSchema refuses a zero amount", () => {
    expect(UseLineSchema.safeParse({ product_id: ID, amount: 0 }).success).toBe(false);
    expect(UseLineSchema.safeParse({ product_id: ID, amount: 2 }).success).toBe(true);
  });

  it("care input keeps uses", () => {
    const r = MaintenanceInputSchema.parse({
      scope_type: "system",
      scope_id: ID,
      kind: "top_up",
      uses: [{ product_id: ID, amount: 40 }],
    });
    expect(r.uses).toEqual([{ product_id: ID, amount: 40 }]);
  });

  const uses = [{ product_id: ID, amount: 3 }];
  it("the other inputs keep uses", () => {
    expect(
      SystemInputSchema.parse({ location_id: ID, type: "dwc", name: "A", layout: { type: "single" }, uses }).uses,
    ).toEqual(uses);
    expect(TreatmentInputSchema.parse({ what: "neem", uses }).uses).toEqual(uses);
    expect(SeedBatchInputSchema.parse({ vessel_id: ID, packet_id: ID, sown_count: 3, uses }).uses).toEqual(uses);
    expect(DoneSchema.parse({ at: "2026-11-26T10:00:00Z", seen_at: "2026-11-26T10:00:00Z", uses }).uses).toEqual(uses);
  });

  it("neither an equipment patch nor a create fills in power (the server defaults it by kind)", () => {
    expect("power" in EquipmentPatchSchema.parse({ name: "x" })).toBe(false);
    expect(EquipmentPatchSchema.parse({ power: "none" }).power).toBe("none");
    expect(EquipmentInputSchema.parse({ location_id: ID, kind: "fan", name: "x" }).power).toBeUndefined();
  });

  it("a product patch fills in nothing", () => {
    expect(ProductPatchSchema.parse({})).toEqual({});
  });

  it("pins the role and care-kind tables", () => {
    expect(ROLES_FOR).toEqual({
      nutrient_care: ["nutrient", "supplement"],
      ph: ["ph_down", "ph_up"],
      clean: ["sanitiser"],
      treat: ["pest"],
      medium: ["medium"],
    });
    expect(NUTRIENT_CARE_KINDS).toEqual(["reservoir_change", "top_up", "fertilize", "change_water"]);
  });
});
