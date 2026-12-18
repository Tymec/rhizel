import { describe, expect, it } from "vitest";
import { sensorName, sensorValue } from "../src/components/nodes/nodeWords";

describe("sensor values in words", () => {
  it("a pot's float says where the water is, not 'above' or 'below' a mark", () => {
    expect(sensorValue({ id: "level_pot", value: true, unit: null, class: "water_level" })).toBe("Water reached it");
    expect(sensorValue({ id: "level_pot", value: false, unit: null, class: "water_level" })).toBe("Water below it");
  });

  it("pH and EC keep a decimal, other numbers their unit, levels in words", () => {
    expect(sensorValue({ value: 6, unit: null, class: "ph" })).toBe("6.0");
    expect(sensorValue({ value: 6.12, unit: null, class: "ph" })).toBe("6.12");
    expect(sensorValue({ value: 1, unit: "mS/cm", class: "ec" })).toBe("1.0 mS/cm");
    expect(sensorValue({ value: 44, unit: "%", class: "moisture" })).toBe("44 %");
    expect(sensorValue({ value: 1716, unit: "lux", class: "illuminance" })).toBe("1,716 lux");
    expect(sensorValue({ value: true, unit: null, class: "water_level" })).toBe("Water above");
    expect(sensorValue({ value: false, unit: null, class: "leak" })).toBe("Dry");
    expect(sensorValue({ value: true, unit: null, class: "leak" })).toBe("Wet");
    expect(sensorValue({ value: null, unit: null, class: "ph" })).toBe("—");
  });
});

describe("sensor names in words", () => {
  it("reads leak probes by what they watch, never by their id", () => {
    expect(sensorName({ id: "water_temp" })).toBe("Water temperature");
    expect(sensorName({ id: "leak_tray_2" })).toBe("Leak tray 2");
    expect(sensorName({ id: "leak_t2_1" })).toBe("Containment tray 1");
    expect(sensorName({ id: "leak_floor" })).toBe("Floor sentinel");
  });
});
