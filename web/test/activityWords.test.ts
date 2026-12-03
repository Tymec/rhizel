import type { ActivityEntry } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { entryWhat } from "../src/components/activityWords";

const calibrated = (data: Record<string, unknown>) =>
  entryWhat({ action: "node.calibrate", data } as unknown as ActivityEntry);

describe("calibration in Activity", () => {
  it("names the sensor in words, never by its id", () => {
    expect(calibrated({ entity_id: "ph" })).toBe("Calibrated pH");
    expect(calibrated({ entity_id: "soil_moisture" })).toBe("Calibrated soil moisture");
    expect(calibrated({})).toBe("Calibrated probe");
  });
});
