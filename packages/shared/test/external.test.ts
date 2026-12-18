import { describe, expect, it } from "vitest";
import {
  EXT_METRIC_INFO,
  EXT_METRICS,
  ExtDeviceInputSchema,
  ExtReadingInputSchema,
  evalExtPath,
  extMetricHint,
  extValue,
  listExtLeaves,
  parseExtPath,
  validateExtPrefix,
  validateExtTopic,
} from "../src/external.js";
import { ALERT_SCOPES } from "../src/sensors.js";

describe("external topics", () => {
  it.each([
    ["rhizel/x", "rhizel"],
    ["RHIZEL/x", "rhizel"],
    ["Rhizel/rz-unit-000001/e/ph/state", "rhizel"],
    ["rhizel", "rhizel"],
    ["$SYS/x", "system"],
    ["$CONTROL/dynamic-security/v1", "system"],
    ["a/+/b", "wildcard"],
    ["a/#", "wildcard"],
    ["#", "wildcard"],
    ["/a", "leading_slash"],
    ["a\u0000b", "nul"],
    ["a".repeat(201), "too_long"],
    ["ł".repeat(101), "too_long"],
    ["", "empty"],
  ])("refuses %j (%s)", (topic, code) => {
    expect(validateExtTopic(topic)).toBe(code);
  });

  it.each([
    "zigbee2mqtt/Windowsill sensor",
    "shellies/plug-1/relay/0/power",
    "tele/grow-plug/SENSOR",
    "rhizelx/y",
    "homeassistant/sensor/x/state",
    "a".repeat(200),
  ])("accepts %j", (topic) => {
    expect(validateExtTopic(topic)).toBeNull();
  });

  it("prefixes follow the topic rules, at most 100 bytes, no % and no trailing slash", () => {
    expect(validateExtPrefix("zigbee2mqtt")).toBeNull();
    expect(validateExtPrefix("tele/grow-plug")).toBeNull();
    expect(validateExtPrefix("rhizel")).toBe("rhizel");
    expect(validateExtPrefix("Rhizel/x")).toBe("rhizel");
    expect(validateExtPrefix("a/%u")).toBe("percent");
    expect(validateExtPrefix("a/+")).toBe("wildcard");
    expect(validateExtPrefix("zigbee2mqtt/")).toBe("trailing_slash");
    expect(validateExtPrefix("a".repeat(101))).toBe("too_long");
    expect(validateExtPrefix("$SYS")).toBe("system");
  });
});

describe("paths", () => {
  it("parses keys, quoted keys and indices", () => {
    expect(parseExtPath("")).toEqual([]);
    expect(parseExtPath('a.b[0]["switch:0"].apower')).toEqual([
      { key: "a" },
      { key: "b" },
      { index: 0 },
      { key: "switch:0" },
      { key: "apower" },
    ]);
    expect(parseExtPath("[2].x")).toEqual([{ index: 2 }, { key: "x" }]);
    expect(parseExtPath('["a b"]')).toEqual([{ key: "a b" }]);
    expect(parseExtPath("ENERGY.Power")).toEqual([{ key: "ENERGY" }, { key: "Power" }]);
    expect(parseExtPath("a[999]")).toEqual([{ key: "a" }, { index: 999 }]);
  });

  it.each([
    ["eleven segments", Array.from({ length: 11 }, (_, i) => `k${i}`).join(".")],
    ["201 characters", "a".repeat(201)],
    ["an index past 999", "a[1000]"],
    ["an unterminated quote", '["abc]'],
    ["a quote inside a quoted key", '["a\\"b"]'],
    ["a wildcard", "a[*]"],
    ["a leading dot", ".a"],
    ["two dots", "a..b"],
    ["a trailing dot", "a."],
    ["a negative index", "a[-1]"],
    ["an expression", "a[?(@.x)]"],
    ["a space in a bare key", "a b"],
  ])("refuses %s", (_, p) => {
    expect(parseExtPath(p)).toBeNull();
  });

  it("allows ten segments and 200 characters", () => {
    expect(parseExtPath(Array.from({ length: 10 }, (_, i) => `k${i}`).join("."))).toHaveLength(10);
    expect(parseExtPath("a".repeat(200))).toHaveLength(1);
  });

  it("walks own properties only", () => {
    const msg = JSON.parse('{"a":{"b":[{"switch:0":{"apower":41.5}}]},"__proto__":{"x":1}}');
    expect(evalExtPath(msg, parseExtPath('a.b[0]["switch:0"].apower')!)).toEqual({ found: true, value: 41.5 });
    expect(evalExtPath({}, parseExtPath("constructor")!)).toEqual({ found: false });
    expect(evalExtPath({ a: {} }, parseExtPath("a.toString")!)).toEqual({ found: false });
    expect(evalExtPath({ a: [1, 2] }, parseExtPath("a.length")!)).toEqual({ found: false });
    expect(evalExtPath({ a: [1, 2] }, parseExtPath("a[2]")!)).toEqual({ found: false });
    expect(evalExtPath({ a: { b: 1 } }, parseExtPath("a[0]")!)).toEqual({ found: false });
    expect(evalExtPath(21.5, [])).toEqual({ found: true, value: 21.5 });
    expect(evalExtPath({ a: null }, parseExtPath("a")!)).toEqual({ found: true, value: null });
    // A JSON key named __proto__ is an own property after JSON.parse, and still only data.
    expect(evalExtPath(msg, parseExtPath("__proto__.x")!)).toEqual({ found: true, value: 1 });
    expect(evalExtPath({ a: 1 }, parseExtPath("__proto__")!)).toEqual({ found: false });
  });
});

describe("values", () => {
  it("numbers and strict numeric strings", () => {
    expect(extValue(21.5, "air_c")).toEqual({ ok: true, value: 21.5 });
    expect(extValue("21.5", "air_c")).toEqual({ ok: true, value: 21.5 });
    expect(extValue(" -3 ", "air_c")).toEqual({ ok: true, value: -3 });
    expect(extValue("1.2e3", "lux")).toEqual({ ok: true, value: 1200 });
    for (const bad of ["21.5C", "0x10", "", "NaN", "Infinity", "-", "1,5", " ", "1e"])
      expect(extValue(bad, "air_c")).toMatchObject({ ok: false });
    for (const bad of [true, null, {}, [], Number.NaN, Number.POSITIVE_INFINITY])
      expect(extValue(bad, "air_c")).toMatchObject({ ok: false });
  });

  it("scales, offsets and checks the range per metric", () => {
    expect(extValue(41000, "watts", { scale: 0.001 })).toEqual({ ok: true, value: 41 });
    expect(extValue(20, "air_c", { offset: -0.5 })).toEqual({ ok: true, value: 19.5 });
    expect(extValue(512000, "lux")).toEqual({ ok: false, error: "512,000 lx is more than 200,000" });
    expect(extValue(-41, "air_c")).toEqual({ ok: false, error: "-41 °C is less than -40" });
    expect(extValue(101, "rh")).toMatchObject({ ok: false });
    expect(extValue(61, "probe_c")).toMatchObject({ ok: false });
    expect(extValue(20001, "watts")).toMatchObject({ ok: false });
    for (const m of EXT_METRICS.filter((x) => x !== "on")) {
      const [lo, hi] = EXT_METRIC_INFO[m].range;
      expect(extValue(lo, m)).toEqual({ ok: true, value: lo });
      expect(extValue(hi, m)).toEqual({ ok: true, value: hi });
    }
  });

  it("on/off from booleans and words, in any case", () => {
    expect(extValue(true, "on")).toEqual({ ok: true, value: 1 });
    expect(extValue(false, "on")).toEqual({ ok: true, value: 0 });
    expect(extValue("ON", "on")).toEqual({ ok: true, value: 1 });
    expect(extValue(" Off ", "on")).toEqual({ ok: true, value: 0 });
    expect(extValue(1, "on")).toEqual({ ok: true, value: 1 });
    expect(extValue(0, "on")).toEqual({ ok: true, value: 0 });
    expect(extValue("closed", "on")).toEqual({ ok: true, value: 0 });
    expect(extValue(2, "on")).toMatchObject({ ok: false });
    expect(extValue("maybe", "on")).toEqual({ ok: false, error: "'maybe' isn't on or off" });
    expect(extValue({}, "on")).toMatchObject({ ok: false });
    expect(extValue("Running", "on", { onWords: ["running"], offWords: ["idle"] })).toEqual({ ok: true, value: 1 });
    expect(extValue("on", "on", { onWords: ["running"], offWords: ["idle"] })).toMatchObject({ ok: false });
  });
});

describe("leaves", () => {
  it("lists numbers, booleans and short strings as paths, with a metric guess", () => {
    const z2m = { illuminance: 1204, temperature: 22.1, humidity: 48, linkquality: 120, battery: 100, update: {} };
    expect(listExtLeaves(z2m)).toEqual([
      { path: "illuminance", value: 1204, metric: "lux" },
      { path: "temperature", value: 22.1, metric: "air_c" },
      { path: "humidity", value: 48, metric: "rh" },
      { path: "linkquality", value: 120, metric: null },
      { path: "battery", value: 100, metric: null },
    ]);
    const shelly = { id: 0, "switch:0": { output: true, apower: 41.5 } };
    expect(listExtLeaves(shelly)).toEqual([
      { path: "id", value: 0, metric: null },
      { path: '["switch:0"].output', value: true, metric: "on" },
      { path: '["switch:0"].apower', value: 41.5, metric: "watts" },
    ]);
    const tasmota = { POWER: "ON", ENERGY: { Power: 41 } };
    expect(listExtLeaves(tasmota)).toEqual([
      { path: "POWER", value: "ON", metric: "on" },
      { path: "ENERGY.Power", value: 41, metric: "watts" },
    ]);
    expect(listExtLeaves(21.5)).toEqual([{ path: "", value: 21.5, metric: null }]);
    expect(listExtLeaves({ a: [1, 2] })).toEqual([
      { path: "a[0]", value: 1, metric: null },
      { path: "a[1]", value: 2, metric: null },
    ]);
    expect(listExtLeaves({ long: "x".repeat(41), 'q"': 1 })).toEqual([]);
  });

  it("is bounded: depth 6 and 100 leaves", () => {
    const deep = { a: { b: { c: { d: { e: { f: 1, g: { h: 2 } } } } } } };
    expect(listExtLeaves(deep).map((l) => l.path)).toEqual(["a.b.c.d.e.f"]);
    const wide = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`k${i}`, i]));
    expect(listExtLeaves(wide)).toHaveLength(100);
  });

  it("every listed path evaluates back to its value", () => {
    const msg = { a: { "switch:0": { apower: 1 }, list: [true, "x"] }, b: "y" };
    for (const l of listExtLeaves(msg))
      expect(evalExtPath(msg, parseExtPath(l.path)!)).toEqual({ found: true, value: l.value });
  });

  it("hints", () => {
    expect(extMetricHint("illuminance_lux", 5)).toBe("lux");
    expect(extMetricHint("state", "ON")).toBe("on");
    expect(extMetricHint("power", 41)).toBe("watts");
    expect(extMetricHint("voltage", 230)).toBeNull();
  });
});

describe("input shapes", () => {
  const target = "00000000-0000-4000-8000-000000000001";
  it("a reading pairs its metric with its target type; never a node, entity, reservoir or rack", () => {
    expect(ExtReadingInputSchema.safeParse({ metric: "lux", target_type: "area", target_id: target }).success).toBe(
      true,
    );
    expect(ExtReadingInputSchema.safeParse({ metric: "watts", target_type: "area", target_id: target }).success).toBe(
      false,
    );
    expect(
      ExtReadingInputSchema.safeParse({ metric: "lux", target_type: "equipment", target_id: target }).success,
    ).toBe(false);
    for (const t of ["node", "entity", "reservoir", "rack"])
      expect(ExtReadingInputSchema.safeParse({ metric: "lux", target_type: t, target_id: target }).success).toBe(false);
    for (const m of ["leak", "ph", "ec", "water_c", "water_level", "level_low", "flow"])
      expect(ExtReadingInputSchema.safeParse({ metric: m }).success).toBe(false);
    // Soil moisture: on a system or a plant (the server checks it's a soil pot), without limits.
    for (const t of ["system", "plant"])
      expect(
        ExtReadingInputSchema.safeParse({ metric: "soil_moisture", target_type: t, target_id: target }).success,
      ).toBe(true);
    for (const t of ["area", "vessel", "equipment"])
      expect(
        ExtReadingInputSchema.safeParse({ metric: "soil_moisture", target_type: t, target_id: target }).success,
      ).toBe(false);
    expect(ExtReadingInputSchema.safeParse({ metric: "soil_moisture", alert_min: 20 }).success).toBe(false);
    expect(ExtReadingInputSchema.safeParse({ metric: "lux", target_type: "area" }).success).toBe(false);
    expect(ExtReadingInputSchema.safeParse({ metric: "lux" }).success).toBe(true);
  });

  it("limits only on air, humidity, probe and watts, low below high", () => {
    expect(ExtReadingInputSchema.safeParse({ metric: "air_c", alert_min: 18, alert_max: 28 }).success).toBe(true);
    expect(ExtReadingInputSchema.safeParse({ metric: "lux", alert_max: 1000 }).success).toBe(false);
    expect(ExtReadingInputSchema.safeParse({ metric: "on", alert_min: 0 }).success).toBe(false);
    expect(ExtReadingInputSchema.safeParse({ metric: "rh", alert_min: 60, alert_max: 40 }).success).toBe(false);
  });

  it("a device's topic is validated; a bad path is refused", () => {
    expect(ExtDeviceInputSchema.safeParse({ name: "Plug", topic: "tele/plug/SENSOR" }).success).toBe(true);
    const r = ExtDeviceInputSchema.safeParse({ name: "Fake", topic: "rhizel/rz-unit-000001/e/leak/state" });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/belong to Rhizel's own nodes/);
    expect(
      ExtDeviceInputSchema.safeParse({ name: "X", topic: "a/b", readings: [{ metric: "lux", path: "a..b" }] }).success,
    ).toBe(false);
    expect(ExtDeviceInputSchema.safeParse({ name: "X", topic: "a/b", stale_after_s: 299 }).success).toBe(false);
  });

  it("alerts can be scoped to an external reading", () => {
    expect(ALERT_SCOPES).toContain("external");
  });
});
