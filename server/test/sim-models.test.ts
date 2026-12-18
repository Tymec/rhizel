import { describe, expect, it } from "vitest";
import { initialState, onCare, readings, simMeta, step } from "../src/sim/models.js";

const t0 = new Date("2026-11-25T08:00:00");
const later = (s: number) => new Date(t0.getTime() + s * 1000);
const val = (st: ReturnType<typeof initialState>, entity: string, at = t0) =>
  readings(st, at).find((r) => r.entity === entity)?.val;

describe("unit node model", () => {
  it("starts in range and describes itself like real firmware", () => {
    const st = initialState("unit", "ABCD-EFGH", t0);
    expect(val(st, "ph")).toBeCloseTo(6.0, 1);
    expect(val(st, "level_low")).toBe(true);
    const meta = simMeta("rz-unit-0a1b2c", st);
    expect(meta.entities.map((e) => e.id)).toEqual(["ph", "ec", "water_temp", "level_low", "level_critical"]);
    expect(meta.power).toBeUndefined();
  });

  it("pH drifts up about 0.05 a day and everything stays in range over a day", () => {
    let st = initialState("unit", "x", t0);
    const ph0 = val(st, "ph") as number;
    for (let i = 1; i <= 24 * 6; i++) {
      st = step(st, 600, later(i * 600));
      const r = readings(st, later(i * 600));
      const n = (e: string) => r.find((x) => x.entity === e)!.val as number;
      expect(n("ph")).toBeGreaterThan(4);
      expect(n("ph")).toBeLessThan(9);
      expect(n("water_temp")).toBeGreaterThan(15);
      expect(n("water_temp")).toBeLessThan(26);
    }
    expect((val(st, "ph", later(86_400)) as number) - ph0).toBeCloseTo(0.05, 2);
  });

  it("the water level drops over days: low after about five, critical later", () => {
    let st = initialState("unit", "x", t0);
    st = step(st, 6 * 86_400, later(6 * 86_400));
    expect(val(st, "level_low", later(6 * 86_400))).toBe(false);
    expect(val(st, "level_critical", later(6 * 86_400))).toBe(true);
    st = onCare(st, "top_up", {}, later(6 * 86_400));
    expect(val(st, "level_low", later(6 * 86_400))).toBe(true);
  });

  it("a logged pH adjust moves pH to the logged value over 5 minutes", () => {
    let st = initialState("unit", "x", t0);
    st = onCare(st, "ph_adjust", { ph_after: 5.9 }, t0);
    st = step(st, 150, later(150));
    const mid = val(st, "ph", later(150)) as number;
    expect(mid).toBeGreaterThan(5.9);
    expect(mid).toBeLessThan(6.0);
    st = step(st, 150, later(300));
    expect(val(st, "ph", later(300))).toBeCloseTo(5.9, 2);
  });

  it("fertilizing raises EC; a reservoir change resets", () => {
    let st = initialState("unit", "x", t0);
    const ec0 = val(st, "ec") as number;
    st = onCare(st, "fertilize", {}, t0);
    st = step(st, 300, later(300));
    expect(val(st, "ec", later(300)) as number).toBeCloseTo(ec0 + 0.2, 1);
    st = onCare(st, "reservoir_change", {}, later(300));
    expect(val(st, "ec", later(300)) as number).toBeCloseTo(ec0, 2);
  });
});

describe("overrides", () => {
  it("a set value holds until it expires, then the model takes over", () => {
    let st = initialState("unit", "x", t0);
    st.overrides.water_temp = { value: 50, until: later(600).getTime() };
    expect(readings(st, later(300)).find((r) => r.entity === "water_temp")).toMatchObject({ val: 50, q: "ok" });
    st = step(st, 900, later(900));
    expect(val(st, "water_temp", later(900)) as number).toBeLessThan(26);
    expect(st.overrides.water_temp).toBeUndefined();
  });

  it("a dropped sensor publishes nothing; a set quality is sent along", () => {
    const st = initialState("unit", "x", t0);
    st.overrides.ph = { drop: true, until: later(600).getTime() };
    st.overrides.ec = { quality: "fault", until: later(600).getTime() };
    const r = readings(st, later(60));
    expect(r.find((x) => x.entity === "ph")).toBeUndefined();
    expect(r.find((x) => x.entity === "ec")?.q).toBe("fault");
  });

  it("a drift change moves the value per hour", () => {
    let st = initialState("unit", "x", t0);
    st.drift.ec = 0.5;
    const ec0 = val(st, "ec") as number;
    st = step(st, 3600, later(3600));
    expect((val(st, "ec", later(3600)) as number) - ec0).toBeCloseTo(0.5, 1);
  });
});

describe("pot node model", () => {
  it("is a battery node whose soil dries over days, light follows the day, battery drains slowly", () => {
    let st = initialState("pot", "x", t0);
    const meta = simMeta("rz-pot-0a1b2c", st);
    expect(meta).toMatchObject({ power: "battery", report_s: 10_800 });
    expect(meta.entities.map((e) => e.id)).toEqual([
      "air_temp",
      "air_rh",
      "light",
      "soil_moisture",
      "soil_temp",
      "battery",
    ]);
    const soil0 = val(st, "soil_moisture") as number;
    st = step(st, 86_400, later(86_400));
    expect(soil0 - (val(st, "soil_moisture", later(86_400)) as number)).toBeCloseTo(8, 0);
    expect(val(st, "light", new Date("2026-11-25T02:00:00"))).toBe(0);
    expect(val(st, "light", new Date("2026-11-25T13:00:00")) as number).toBeGreaterThan(5000);
    expect(val(st, "battery", later(86_400)) as number).toBeLessThan(100);
    st = onCare(st, "water", {}, later(86_400));
    expect(val(st, "soil_moisture", later(86_400))).toBe(80);
  });

  it("the battery reading carries volts", () => {
    const st = initialState("pot", "x", t0);
    expect(readings(st, t0).find((r) => r.entity === "battery")?.volts).toBeGreaterThan(3.5);
  });
});

describe("a pot node for each pot type", () => {
  const ids = (st: ReturnType<typeof initialState>) => simMeta("rz-pot-0a1b2c", st).entities.map((e) => e.id);

  it("an existing pot state without pot_type reads as soil", () => {
    const st = initialState("pot", "x", t0);
    delete st.pot_type;
    expect(val(st, "soil_moisture")).toBe(60);
    expect(val(st, "soil_temp")).toBeTypeOf("number");
    expect(readings(st, t0).find((r) => r.entity === "level_pot")).toBeUndefined();
    expect(ids(st)).toContain("soil_moisture");
  });

  it("a new pot state remembers its type; soil is the default", () => {
    expect(initialState("pot", "x", t0).pot_type).toBe("soil_pot");
    expect(initialState("pot", "x", t0, "kratky").pot_type).toBe("kratky");
  });

  it("kratky readings carry level_pot and water_temp", () => {
    const st = initialState("pot", "x", t0, "kratky");
    expect(val(st, "level_pot")).toBe(true);
    expect(val(st, "water_temp")).toBeTypeOf("number");
    expect(val(st, "soil_moisture")).toBeUndefined();
    expect(ids(st)).toEqual(["level_pot", "water_temp", "air_temp", "air_rh", "light", "battery"]);
    expect(ids(initialState("pot", "x", t0, "water_culture"))).toContain("water_temp");
  });

  it("hydroculture has level_pot but no water temperature", () => {
    const st = initialState("pot", "x", t0, "hydroculture");
    expect(val(st, "water_temp")).toBeUndefined();
    expect(ids(st)).toEqual(["level_pot", "air_temp", "air_rh", "light", "battery"]);
  });

  it("level_pot turns false once the level falls under the mark", () => {
    const at = (d: number) => later(d * 86_400);
    // 0.06 a day: kratky's mark is 0.4 (10 days), hydroculture's 0.15 (about 14 days).
    let k = initialState("pot", "x", t0, "kratky");
    k = step(k, 9 * 86_400, at(9));
    expect(val(k, "level_pot", at(9))).toBe(true);
    k = step(k, 2 * 86_400, at(11));
    expect(val(k, "level_pot", at(11))).toBe(false);
    let h = initialState("pot", "x", t0, "hydroculture");
    h = step(h, 12 * 86_400, at(12));
    expect(val(h, "level_pot", at(12))).toBe(true);
    h = step(h, 3 * 86_400, at(15));
    expect(val(h, "level_pot", at(15))).toBe(false);
  });

  it("top_up refills a float pot; water does not", () => {
    let st = initialState("pot", "x", t0, "kratky");
    st = step(st, 12 * 86_400, later(12 * 86_400));
    expect(val(st, "level_pot", later(12 * 86_400))).toBe(false);
    st = onCare(st, "water", {}, later(12 * 86_400));
    expect(val(st, "level_pot", later(12 * 86_400))).toBe(false);
    st = onCare(st, "top_up", {}, later(12 * 86_400));
    expect(val(st, "level_pot", later(12 * 86_400))).toBe(true);
  });

  it("a soil pot ignores top_up", () => {
    const st = onCare(initialState("pot", "x", t0), "top_up", {}, t0);
    expect(val(st, "soil_moisture")).toBe(60);
    expect(st.base.level).toBeUndefined();
  });

  it("simMeta lists level_pot for hydroculture as a water-level binary sensor", () => {
    const meta = simMeta("rz-pot-0a1b2c", initialState("pot", "x", t0, "hydroculture"));
    expect(meta.entities.find((e) => e.id === "level_pot")).toMatchObject({
      kind: "binary_sensor",
      class: "water_level",
    });
  });
});
