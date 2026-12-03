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

const what = (action: string, data: Record<string, unknown>) => entryWhat({ action, data } as unknown as ActivityEntry);

describe("safety in Activity", () => {
  it("names probes and scopes in words, never by their ids", () => {
    expect(what("safety.maintenance", { scope: "leak_tray_1", minutes: 30 })).toBe(
      "Started safety maintenance on leak tray 1 (30 min)",
    );
    expect(what("safety.maintenance", { scope: "all_t1", minutes: 0 })).toBe("Ended safety maintenance (all T1 trays)");
    expect(what("safety.test_mode", { action: "start", entity: "leak_t2_1" })).toBe(
      "Started probe test mode (T2 containment 1)",
    );
    expect(what("safety.test_record", { result: "failed", entity_id: "leak_floor" })).toBe(
      "Recorded failed monthly test for floor sentinel",
    );
  });
});
