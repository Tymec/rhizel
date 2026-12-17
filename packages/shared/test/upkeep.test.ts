import { describe, expect, it } from "vitest";
import {
  CARE_SCOPES,
  CareDataSchema,
  EQUIPMENT_CARE_KINDS,
  equipmentKindError,
  MaintenanceInputSchema,
  ReadingInputSchema,
  RuleInputSchema,
  UPKEEP_SCOPES,
} from "../src/care.js";
import { EQUIPMENT_KINDS, USE_TARGETS } from "../src/gear.js";
import { PHOTO_OWNER_TYPES } from "../src/photos.js";

const ID = "11111111-1111-4111-8111-111111111111";

describe("upkeep scopes", () => {
  it("UPKEEP_SCOPES is the care scopes plus equipment", () => {
    expect([...UPKEEP_SCOPES]).toEqual([...CARE_SCOPES, "equipment"]);
  });

  it("CARE_SCOPES is unchanged", () => {
    expect([...CARE_SCOPES]).toEqual(["system", "vessel", "plant"]);
  });

  it("MaintenanceInputSchema accepts scope_type equipment", () => {
    expect(MaintenanceInputSchema.safeParse({ scope_type: "equipment", scope_id: ID, kind: "clean" }).success).toBe(
      true,
    );
    expect(
      RuleInputSchema.safeParse({ scope_type: "equipment", scope_id: ID, kind: "check", every_days: 30 }).success,
    ).toBe(true);
  });

  it("ReadingInputSchema still refuses scope_type equipment", () => {
    expect(ReadingInputSchema.safeParse({ scope_type: "equipment", scope_id: ID, ph: 6 }).success).toBe(false);
    expect(ReadingInputSchema.safeParse({ scope_type: "system", scope_id: ID, ph: 6 }).success).toBe(true);
  });
});

describe("equipment upkeep kinds", () => {
  it("EQUIPMENT_CARE_KINDS is calibrate, clean, check, custom", () => {
    expect([...EQUIPMENT_CARE_KINDS].sort()).toEqual(["calibrate", "check", "clean", "custom"]);
    expect(equipmentKindError("clean")).toBeNull();
    expect(equipmentKindError("water")).toMatch(/Equipment upkeep/);
  });

  it("calibrate data accepts slope_pct from 0 to 150 and refuses 151", () => {
    expect(CareDataSchema.safeParse({ slope_pct: 0 }).success).toBe(true);
    expect(CareDataSchema.safeParse({ slope_pct: 150 }).success).toBe(true);
    expect(CareDataSchema.safeParse({ slope_pct: 151 }).success).toBe(false);
    expect(CareDataSchema.safeParse({ slope_pct: -1 }).success).toBe(false);
  });

  it("EQUIPMENT_KINDS includes tool", () => {
    expect(EQUIPMENT_KINDS).toContain("tool");
  });

  it("USE_TARGETS includes equipment", () => {
    expect(USE_TARGETS).toContain("equipment");
  });

  it("PHOTO_OWNER_TYPES includes equipment", () => {
    expect(PHOTO_OWNER_TYPES).toContain("equipment");
  });
});
