import { describe, expect, it } from "vitest";
import { safetyEventWords } from "../src/components/safety/eventWords";

describe("safety events in words", () => {
  it("names the scope or the probe, never the event's key", () => {
    expect(safetyEventWords({ type: "maintenance_off", data: { scope: "leak_tray_1" } })).toBe(
      "Maintenance ended (leak tray 1)",
    );
    expect(safetyEventWords({ type: "maintenance_on", data: { scope: "all_t1" } })).toBe(
      "Maintenance started (all grow trays)",
    );
    expect(safetyEventWords({ type: "leak_detected", entity_id: "leak_floor", data: {} })).toBe(
      "Leak detected (floor sentinel)",
    );
    expect(safetyEventWords({ type: "safety_ack", data: {} })).toBe("Latch acknowledged");
  });

  it("is null for an event that isn't a safety one", () => {
    expect(safetyEventWords({ type: "came_up", data: {} })).toBeNull();
  });
});
