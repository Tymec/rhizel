import { describe, expect, it } from "vitest";
import {
  BatchCountSchema,
  GraduateSchema,
  PHOTO_LIMITS,
  SeedBatchInputSchema,
  VesselInputSchema,
} from "../src/index.js";

const uuid = "8f14e45f-ceea-467f-a8f5-0e6e4b1b9f2a";

describe("propagation schemas", () => {
  it("alive can't exceed sprouted", () => {
    expect(BatchCountSchema.safeParse({ sprouted: 3, alive: 4 }).success).toBe(false);
    expect(BatchCountSchema.safeParse({ sprouted: 4, alive: 3 }).success).toBe(true);
  });
  it("graduating nobody but giving some away is fine", () => {
    expect(GraduateSchema.safeParse({ plants: [], given_away: 2 }).success).toBe(true);
  });
  it("graduate plants need names", () => {
    expect(GraduateSchema.safeParse({ plants: [{ name: "" }] }).success).toBe(false);
    expect(
      GraduateSchema.safeParse({ plants: [{ name: "Pepper 1", target: { type: "site", id: uuid } }] }).success,
    ).toBe(true);
  });
  it("a seed batch, always from a packet", () => {
    expect(
      SeedBatchInputSchema.safeParse({
        vessel_id: uuid,
        packet_id: uuid,
        sown_count: 10,
        pretreatment: { soaked_h: 10 },
      }).success,
    ).toBe(true);
    expect(SeedBatchInputSchema.safeParse({ vessel_id: uuid, packet_id: uuid, sown_count: 0 }).success).toBe(false);
    expect(
      SeedBatchInputSchema.safeParse({ vessel_id: uuid, species_id: "capsicum-annuum", sown_count: 10 }).success,
    ).toBe(false);
  });
  it("a vessel", () => {
    expect(
      VesselInputSchema.safeParse({ location_id: uuid, name: "Cube tray", kind: "cube_tray", medium: "rockwool" })
        .success,
    ).toBe(true);
    expect(
      VesselInputSchema.safeParse({ location_id: uuid, name: "Cube tray", kind: "bucket", medium: "rockwool" }).success,
    ).toBe(false);
  });
  it("photo limits", () => {
    expect(PHOTO_LIMITS.maxBytes).toBe(25 * 1024 * 1024);
    expect(PHOTO_LIMITS.types).toContain("image/heic");
  });
});
