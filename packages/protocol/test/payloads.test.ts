import { describe, expect, it } from "vitest";
import { isRiskyEntity, MAX_ENTITIES, MAX_PAYLOAD_BYTES, parsePayload, parseStatus } from "../src/index.js";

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
