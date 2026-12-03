import { describe, expect, it } from "vitest";
import {
  CalibrateEcArgsSchema,
  CalibrateMoistureArgsSchema,
  CalibratePhArgsSchema,
  CalibrationSampleDataSchema,
  IdentifyArgsSchema,
  isRiskyEntity,
  MAX_ENTITIES,
  MAX_PAYLOAD_BYTES,
  parsePayload,
  parseStatus,
  SetAttentionArgsSchema,
  TestLightArgsSchema,
} from "../src/index.js";

const buf = (v: unknown) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v));
const meta = (entities: unknown[]) => ({ v: 1, id: "rz-unit-a1b2c3", role: "unit", entities });

describe("parsePayload", () => {
  it("accepts a meta and keeps unknown fields", () => {
    const r = parsePayload("meta", buf({ ...meta([{ id: "ph", kind: "sensor", class: "ph", wobble: 2 }]), extra: 1 }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.extra).toBe(1);
    expect(r.value.entities[0]?.wobble).toBe(2);
  });
  it("accepts unknown entity kinds and classes", () => {
    expect(parsePayload("meta", buf(meta([{ id: "leaf", kind: "gizmo", class: "wetness" }]))).ok).toBe(true);
  });
  it("refuses more than the entity limit", () => {
    const many = Array.from({ length: MAX_ENTITIES + 1 }, (_, i) => ({ id: `e${i}`, kind: "sensor" }));
    const r = parsePayload("meta", buf(meta(many)));
    expect(r.ok).toBe(false);
  });
  it("refuses a bad entity id", () => {
    expect(parsePayload("meta", buf(meta([{ id: "Bad Id", kind: "sensor" }]))).ok).toBe(false);
  });
  it("accepts a state with battery volts and keeps it", () => {
    const r = parsePayload("state", buf({ val: 82, volts: 3.91, q: "ok", ts: 1794650000 }));
    expect(r).toEqual({ ok: true, value: { val: 82, volts: 3.91, q: "ok", ts: 1794650000 } });
  });
  it("says which field is wrong in one line", () => {
    const r = parsePayload("state", buf({ val: "6.1" }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toContain("val: expected number");
    expect(r.error).not.toContain("\n");
  });
  it("refuses an unknown quality", () => {
    expect(parsePayload("state", buf({ val: 1, q: "great" })).ok).toBe(false);
  });
  it("refuses numbers that aren't finite", () => {
    expect(parsePayload("state", buf('{"val":1e999}')).ok).toBe(false);
  });
  it("refuses a payload over the size limit before parsing", () => {
    const r = parsePayload("state", Buffer.alloc(MAX_PAYLOAD_BYTES + 1, 0x20));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("too large");
  });
  it("refuses text that isn't JSON", () => {
    const r = parsePayload("event", buf("{bad"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("not JSON");
  });
  it("reads status in both forms", () => {
    expect(parsePayload("status", buf("online"))).toEqual({ ok: true, value: { state: "online" } });
    expect(parsePayload("status", buf({ state: "asleep", ts: 1, next_wake: 2 }))).toEqual({
      ok: true,
      value: { state: "asleep", ts: 1, next_wake: 2 },
    });
    expect(parsePayload("status", buf("sleepy")).ok).toBe(false);
  });
  it("accepts config with rev as Unix seconds", () => {
    const r = parsePayload("config_desired", buf({ rev: 1794650000, name: "Pot", intervals: { report_s: 3600 } }));
    expect(r.ok).toBe(true);
  });
  it("accepts v0.5 config_desired fields and rejects out-of-range values", () => {
    const ok = parsePayload(
      "config_desired",
      buf({
        rev: 1794650000,
        intervals: { chem_s: 120 },
        tds_factor: 0.7,
        quiet_hours: { from: "22:00", to: "07:00" },
        status_light: {
          enabled: true,
          colors: { ok: "#000000", attention: "#3b82f6", warn: "#f59e0b", critical: "#ef4444" },
        },
        attention_ack: 1794650500,
      }),
    );
    expect(ok.ok).toBe(true);
    expect(parsePayload("config_desired", buf({ rev: 1, quiet_hours: null })).ok).toBe(true);
    expect(parsePayload("config_desired", buf({ rev: 1, intervals: { chem_s: 10 } })).ok).toBe(false);
    expect(parsePayload("config_desired", buf({ rev: 1, tds_factor: 1.5 })).ok).toBe(false);
    expect(parsePayload("config_desired", buf({ rev: 1, quiet_hours: { from: "25:00", to: "07:00" } })).ok).toBe(false);
  });
});

describe("v0.5 command & event schemas", () => {
  it("validates identify, test_light and set_attention args", () => {
    expect(IdentifyArgsSchema.safeParse({ seconds: 10 }).success).toBe(true);
    expect(IdentifyArgsSchema.safeParse({ seconds: 0 }).success).toBe(false);
    expect(TestLightArgsSchema.safeParse({ state: "warn", color: "#f59e0b", seconds: 5 }).success).toBe(true);
    expect(TestLightArgsSchema.safeParse({ color: "red" }).success).toBe(false);
    expect(SetAttentionArgsSchema.safeParse({ state: "critical", color: "#ef4444", since: 1794650000 }).success).toBe(
      true,
    );
  });
  it("validates calibration command args and sample data", () => {
    expect(CalibratePhArgsSchema.safeParse({ step: "capture", buffer: 4.01 }).success).toBe(true);
    expect(CalibratePhArgsSchema.safeParse({ step: "capture", buffer: 15 }).success).toBe(false);
    expect(CalibrateEcArgsSchema.safeParse({ step: "capture", standard_ms: 1.413 }).success).toBe(true);
    expect(CalibrateMoistureArgsSchema.safeParse({ step: "capture", point: "dry" }).success).toBe(true);
    expect(CalibrateMoistureArgsSchema.safeParse({ step: "capture", point: "damp" }).success).toBe(false);
    expect(
      CalibrationSampleDataSchema.safeParse({
        raw: 175.4,
        val: 4.03,
        sigma: 0.6,
        stable: true,
        stable_s: 10,
        temp_c: 22.1,
      }).success,
    ).toBe(true);
  });
});

describe("parseStatus", () => {
  it("normalises the plain strings and the object", () => {
    expect(parseStatus("offline")).toEqual({ state: "offline" });
    expect(parseStatus('{"state":"asleep","ts":1,"next_wake":2}')).toEqual({ state: "asleep", ts: 1, next_wake: 2 });
    expect(parseStatus('{"state":"online","ts":5}')).toEqual({ state: "online", ts: 5 });
    expect(parseStatus("nope")).toBeNull();
    expect(parseStatus('{"state":"gone"}')).toBeNull();
  });
});

describe("isRiskyEntity", () => {
  it("flags leak sensors, pumps and water movers", () => {
    expect(isRiskyEntity({ kind: "pump" })).toBe(true);
    expect(isRiskyEntity({ kind: "binary_sensor", class: "leak" })).toBe(true);
    expect(isRiskyEntity({ kind: "switch", class: "water_mover" })).toBe(true);
    expect(isRiskyEntity({ kind: "sensor", class: "ph" })).toBe(false);
    expect(isRiskyEntity({ kind: "binary_sensor", class: "water_level" })).toBe(false);
  });
});
