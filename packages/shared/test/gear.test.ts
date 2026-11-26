import { describe, expect, it } from "vitest";
import { MaintenanceInputSchema } from "../src/care.js";
import { doseFor, percentLeft, roundLeft, toSmall, UseLineSchema, UseSetSchema } from "../src/gear.js";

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
});
