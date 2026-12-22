import type { AlertView } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { alertDanger, alertLine } from "../src/components/sensors/alertWords";

const alert = (kind: string, metric: string | null) => ({ kind, metric, value: null, limit: null }) as AlertView;

describe("alertLine", () => {
  it("starts with a capital letter", () => {
    expect(alertLine(alert("broker_down", null))).toBe("Can't reach the node broker");
  });

  it("says low water", () => {
    expect(alertLine(alert("level_low", null))).toBe("Water level is low");
  });

  it("says a level sensor's fault and what it means", () => {
    expect(alertLine(alert("level_fault", "level_low"))).toBe(
      "Water level sensor has a fault, so low water can be missed",
    );
    expect(alertLine(alert("level_fault", "level_critical"))).toBe(
      "Critical water level sensor has a fault, so low water can be missed",
    );
  });

  it("keeps pH lower-case at the start", () => {
    expect(alertLine(alert("calibration_due", "ph"))).toBe("pH calibration is due");
    expect(alertLine(alert("calibration_due", null))).toBe("pH calibration is due");
  });
});

describe("alertDanger", () => {
  const a = (kind: string, severity: string, closed_at: string | null = null) =>
    ({ kind, severity, closed_at }) as AlertView;

  it("is only for a live, critical leak or bus trip", () => {
    expect(alertDanger(a("leak", "critical"))).toBe(true);
    expect(alertDanger(a("bus_tripped", "critical"))).toBe(true);
    // A drip during maintenance is a warning, and other urgent alerts keep the warning colour.
    expect(alertDanger(a("leak", "warning"))).toBe(false);
    expect(alertDanger(a("level_critical", "critical"))).toBe(false);
    expect(alertDanger(a("leak", "critical", "2026-12-01T10:00:00Z"))).toBe(false);
  });
});
