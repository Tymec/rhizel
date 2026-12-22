import { EQUIPMENT_KINDS } from "@rhizel/shared";
import { describe, expect, it } from "vitest";
import { strings } from "../src/strings";
import { equipment, HEATED, tool, vessel } from "./fixtures";

describe("strings and fixtures for upkeep, gear icons and other names", () => {
  it("gear.kinds has a word for every EquipmentKind", () => {
    for (const k of EQUIPMENT_KINDS) expect(strings.gear.kinds[k]).toBeTruthy();
    expect(strings.gear.kinds.tool).toBe("Tool");
  });

  it("the gear icon words read with and without a setpoint", () => {
    expect(strings.gearBadges.item("Heater", 27, false)).toBe("Heater 27 °C");
    expect(strings.gearBadges.item("light", null, true)).toBe("light off");
    expect(strings.gearBadges.title(["Heat mat"], 25.5, false)).toBe("Heat mat, probe 25.5 °C");
    expect(strings.gearBadges.title(["Heat mat"], null, false)).toBe("Heat mat");
  });

  it("the other-names words count and name", () => {
    expect(strings.aliases.summary(1)).toBe("1 other name");
    expect(strings.aliases.summary(2)).toBe("2 other names");
    expect(strings.search.alsoCalled("Pot")).toBe("Also called Pot");
  });

  it("the upkeep words give the row lines", () => {
    expect(strings.gear.upkeep.every(14)).toBe("Every 14 days");
    expect(strings.gear.upkeep.every(1)).toBe("Every day");
    expect(strings.gear.upkeep.neverDone).toBe("Never done");
    expect(strings.gear.upkeep.lastDone("2 Dec")).toBe("Last done 2 Dec");
  });

  it("the fixtures carry the new fields", () => {
    const t = tool();
    expect(t).toMatchObject({ kind: "tool", power: "none", watts: null, upkeep: null, photo_thumb: null, aliases: [] });
    expect(equipment()).toMatchObject({ upkeep: null, photo_thumb: null, aliases: [] });
    expect(vessel()).toMatchObject({ heated: null, aliases: [] });
    expect(HEATED).toMatchObject({ name: "Heat mat", setpoint_c: 27, probe_c: 25.5 });
  });
});
