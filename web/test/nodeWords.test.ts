import { describe, expect, it } from "vitest";
import { sensorValue } from "../src/components/nodes/nodeWords";

describe("sensor values in words", () => {
  it("pH and EC keep a decimal, other numbers their unit, levels in words", () => {
    expect(sensorValue({ value: 6, unit: null, class: "ph" })).toBe("6.0");
    expect(sensorValue({ value: 6.12, unit: null, class: "ph" })).toBe("6.12");
    expect(sensorValue({ value: 1, unit: "mS/cm", class: "ec" })).toBe("1.0 mS/cm");
    expect(sensorValue({ value: 44, unit: "%", class: "moisture" })).toBe("44 %");
    expect(sensorValue({ value: 1716, unit: "lux", class: "illuminance" })).toBe("1,716 lux");
    expect(sensorValue({ value: true, unit: null, class: "water_level" })).toBe("Water above");
    expect(sensorValue({ value: null, unit: null, class: "ph" })).toBe("—");
  });
});
