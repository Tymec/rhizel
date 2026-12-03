import type { AlertView } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { alertLine } from "../src/components/sensors/alertWords";

const alert = (kind: string, metric: string | null) => ({ kind, metric, value: null, limit: null }) as AlertView;

describe("alertLine", () => {
  it("starts with a capital letter", () => {
    expect(alertLine(alert("broker_down", null))).toBe("Can't reach the node broker");
  });

  it("keeps pH lower-case at the start", () => {
    expect(alertLine(alert("calibration_due", "ph"))).toBe("pH calibration is due");
    expect(alertLine(alert("calibration_due", null))).toBe("pH calibration is due");
  });
});
