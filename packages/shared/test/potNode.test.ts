import { describe, expect, it } from "vitest";
import {
  BUILTIN_TEMPLATES,
  buttonKinds,
  hasFallback,
  PASSIVE_POT_TYPES,
  potWaterKind,
  readingKind,
  TemplateInputSchema,
  TriggerSchema,
} from "../src/potNode.js";
import { SETTINGS_DEFAULTS } from "../src/settings.js";
import { ProfileSchema } from "../src/species.js";

const base = {
  name: "Mine",
  icon: "🪴",
  pot_type: "soil_pot",
  ports: { a: "moisture", b: "none" },
  trigger: { mode: "now" },
  button: "watered",
  report_s: 10_800,
  light: null,
};

describe("pot node constants", () => {
  it("built-ins cover the four pot types with trigger now except hydroculture after 2 days", () => {
    expect(Object.keys(BUILTIN_TEMPLATES).sort()).toEqual([...PASSIVE_POT_TYPES].sort());
    for (const t of PASSIVE_POT_TYPES) {
      const b = BUILTIN_TEMPLATES[t];
      expect(b).toMatchObject({ key: t, builtin: true, id: null, pot_type: t, button: "watered", report_s: 10_800 });
      expect(b.trigger).toEqual(t === "hydroculture" ? { mode: "after_days", days: 2 } : { mode: "now" });
    }
  });
  it("buttonKinds(soil_pot, fed) is fertilize and water", () => {
    expect(buttonKinds("soil_pot", "fed")).toEqual(["fertilize", "water"]);
  });
  it("buttonKinds(kratky, watered) is top_up", () => {
    expect(buttonKinds("kratky", "watered")).toEqual(["top_up"]);
    expect(potWaterKind("soil_pot")).toBe("water");
    expect(readingKind("water_culture")).toBe("top_up");
  });
  it("buttonKinds(x, nothing) is empty", () => {
    expect(buttonKinds("soil_pot", "nothing")).toEqual([]);
    expect(buttonKinds("soil_pot", "misted")).toEqual(["mist"]);
    expect(buttonKinds("hydroculture", "checked")).toEqual(["check"]);
  });
  it("TemplateInputSchema refuses a moisture port on kratky", () => {
    const r = TemplateInputSchema.safeParse({ ...base, pot_type: "kratky" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.message).toBe("This port doesn't fit a kratky pot");
    expect(TemplateInputSchema.safeParse(base).success).toBe(true);
    expect(TemplateInputSchema.safeParse({ ...base, ports: { a: "float", b: "none" } }).success).toBe(false);
    expect(
      TemplateInputSchema.safeParse({ ...base, pot_type: "kratky", ports: { a: "float", b: "water_temp" } }).success,
    ).toBe(true);
  });
  it("TriggerSchema refuses after_days 0 and 15", () => {
    expect(TriggerSchema.safeParse({ mode: "after_days", days: 0 }).success).toBe(false);
    expect(TriggerSchema.safeParse({ mode: "after_days", days: 15 }).success).toBe(false);
    expect(TriggerSchema.safeParse({ mode: "after_days", days: 14 }).success).toBe(true);
    expect(TriggerSchema.safeParse({ mode: "off" }).success).toBe(true);
  });
  it("report_s refuses 59 and 86401", () => {
    expect(TemplateInputSchema.safeParse({ ...base, report_s: 59 }).success).toBe(false);
    expect(TemplateInputSchema.safeParse({ ...base, report_s: 86_401 }).success).toBe(false);
    expect(TemplateInputSchema.safeParse({ ...base, report_s: 60 }).success).toBe(true);
    expect(TemplateInputSchema.safeParse({ ...base, report_s: 86_400 }).success).toBe(true);
  });
  it("ProfileSchema accepts dry_pct 0..100 and refuses 101", () => {
    expect(ProfileSchema.safeParse({ dry_pct: 0 }).success).toBe(true);
    expect(ProfileSchema.safeParse({ dry_pct: 100 }).success).toBe(true);
    expect(ProfileSchema.safeParse({ dry_pct: 101 }).success).toBe(false);
  });
  it("SETTINGS_DEFAULTS.suggest_dry_levels is true", () => {
    expect(SETTINGS_DEFAULTS.suggest_dry_levels).toBe(true);
  });
  it("hasFallback is true only for soil_pot and kratky", () => {
    expect(PASSIVE_POT_TYPES.filter(hasFallback)).toEqual(["soil_pot", "kratky"]);
  });
});
