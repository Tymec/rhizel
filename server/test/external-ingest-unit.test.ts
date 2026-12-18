import { EXT_MESSAGES } from "@rhizel/shared";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useClock } from "../src/clock.js";
import { createExtHandler } from "../src/external/ingest.js";
import { ExtRate } from "../src/external/rate.js";
import { ExtThrottle, type HeldValue } from "../src/external/throttle.js";
import { type ExtDeviceEntry, type ExtMappingEntry, TopicMap } from "../src/external/topics.js";
import { cutBytes } from "../src/external/writer.js";

const AREA = "00000000-0000-4000-8000-0000000000a1";
const HEATER = "00000000-0000-4000-8000-0000000000e1";

const mapping = (id: string, metric: ExtMappingEntry["metric"], path: string, target: [string, string] | null) => ({
  id,
  metric,
  path,
  segments: path ? path.split(".").map((key) => ({ key })) : [],
  targetType: target?.[0] ?? null,
  targetId: target?.[1] ?? null,
  scale: 1,
  offset: 0,
});

const device = (id: string, topic: string, mappings: ExtMappingEntry[]): ExtDeviceEntry => ({
  id,
  name: id,
  topic,
  onWords: ["on", "true", "1"],
  offWords: ["off", "false", "0"],
  mappings,
});

const SENSOR = device("sensor", "zigbee2mqtt/shelf sensor", [
  mapping("m-lux", "lux", "illuminance", ["area", AREA]),
  mapping("m-air", "air_c", "temperature", ["area", AREA]),
  mapping("m-rh", "rh", "humidity", ["area", AREA]),
  mapping("m-loose", "rh", "humidity", null),
]);
const PLAIN = device("plain", "home/heater/probe", [mapping("m-probe", "probe_c", "", ["equipment", HEATER])]);
const PLUG = device("plug", "home/heater/relay", [mapping("m-on", "on", "", ["equipment", HEATER])]);

function harness(map = new TopicMap([SENSOR, PLAIN, PLUG]), rate = new ExtRate()) {
  const pushed: HeldValue[] = [];
  const touched: { device: string; payload: string; at: Date | null }[] = [];
  const bad: { device: string; error: string }[] = [];
  const warned: string[] = [];
  const at = new Date("2026-12-18T12:00:00Z");
  const h = createExtHandler({
    map: () => map,
    rate,
    throttle: { push: (v) => pushed.push(v) },
    writer: {
      touch: (d, payload, when) => touched.push({ device: d, payload, at: when }),
      bad: (d, error) => bad.push({ device: d, error }),
    },
    log: { warn: (_o, msg) => warned.push(msg) },
    now: () => at,
  });
  const send = (topic: string, payload: string | Buffer, retained = false) =>
    h.handle(topic, typeof payload === "string" ? Buffer.from(payload) : payload, retained);
  return { h, send, pushed, touched, bad, warned, at };
}

describe("external message handling", () => {
  it("turns one Zigbee2MQTT message into a value per placed reading, at the server's time", () => {
    const t = harness();
    t.send(SENSOR.topic, JSON.stringify({ illuminance: 1200, temperature: 21.4, humidity: 55, battery: 90 }));
    expect(t.pushed.map((p) => [p.mappingId, p.metric, p.value, p.targetType, p.targetId])).toEqual([
      ["m-lux", "lux", 1200, "area", AREA],
      ["m-air", "air_c", expect.closeTo(21.4, 5), "area", AREA],
      ["m-rh", "rh", 55, "area", AREA],
    ]);
    expect(t.pushed.every((p) => p.at === t.at && p.deviceId === "sensor")).toBe(true);
    expect(t.touched).toEqual([{ device: "sensor", payload: expect.stringContaining("illuminance"), at: t.at }]);
    expect(t.bad).toEqual([]);
    expect(t.h.counts).toMatchObject({ received: 1, bad: 0 });
  });

  it("stamps values with the app's clock (the development clock too), not the wall clock", () => {
    const virtual = new Date("2030-01-02T03:04:05Z");
    const restore = useClock({ now: () => virtual });
    try {
      const pushed: HeldValue[] = [];
      const h = createExtHandler({
        map: () => new TopicMap([PLAIN]),
        rate: new ExtRate(),
        throttle: { push: (v) => pushed.push(v) },
        writer: { touch: () => {}, bad: () => {} },
        log: { warn: () => {} },
      });
      h.handle(PLAIN.topic, Buffer.from("24.5"));
      expect(pushed.map((p) => p.at)).toEqual([virtual]);
    } finally {
      restore();
    }
  });

  it("reads a plain text value with an empty path, and on/off words", () => {
    const t = harness();
    t.send(PLAIN.topic, "24.5");
    t.send(PLUG.topic, "ON");
    t.send(PLUG.topic, "off");
    expect(t.pushed.map((p) => [p.mappingId, p.value])).toEqual([
      ["m-probe", 24.5],
      ["m-on", 1],
      ["m-on", 0],
    ]);
  });

  it("keeps a retained message only for the test view: no value, no freshness", () => {
    const t = harness();
    t.send(SENSOR.topic, JSON.stringify({ illuminance: 10, temperature: 20, humidity: 50 }), true);
    expect(t.pushed).toEqual([]);
    expect(t.touched).toEqual([{ device: "sensor", payload: expect.any(String), at: null }]);
  });

  it("drops a message over 16 KiB before reading it, and counts it", () => {
    const t = harness();
    t.send(SENSOR.topic, Buffer.alloc(17 * 1024, "x"));
    expect(t.touched).toEqual([]);
    expect(t.pushed).toEqual([]);
    expect(t.bad).toEqual([{ device: "sensor", error: EXT_MESSAGES.tooBig }]);
    expect(t.h.counts.bad).toBe(1);
  });

  it("counts malformed JSON with its reason", () => {
    const t = harness();
    t.send(SENSOR.topic, '{"illuminance": 12,');
    expect(t.pushed).toEqual([]);
    expect(t.bad).toEqual([{ device: "sensor", error: EXT_MESSAGES.notJson }]);
  });

  it("counts a value out of range, a missing one and a word that isn't a number, per reading", () => {
    const t = harness();
    t.send(SENSOR.topic, JSON.stringify({ illuminance: 10, temperature: 500, humidity: "wet" }));
    expect(t.pushed.map((p) => p.mappingId)).toEqual(["m-lux"]);
    expect(t.bad.map((b) => b.error)).toEqual([
      `Air temperature: ${EXT_MESSAGES.outOfRange("air_c", 500)}`,
      `Humidity: ${EXT_MESSAGES.notNumber("wet")}`,
    ]);
    t.send(SENSOR.topic, JSON.stringify({ temperature: 20, humidity: 40 }));
    expect(t.bad.at(-1)?.error).toBe(`Light: ${EXT_MESSAGES.noValue("illuminance")}`);
    expect(t.h.counts.bad).toBe(3);
  });

  it("ignores a topic no device has", () => {
    const t = harness();
    t.send("zigbee2mqtt/other", JSON.stringify({ illuminance: 5 }));
    expect(t.touched).toEqual([]);
    expect(t.h.counts).toMatchObject({ received: 0, ignored: 1 });
  });

  it("never reads a topic under rhizel/ or $, even if the map held one", () => {
    expect(new TopicMap([device("bad", "rhizel/rz-unit-000001/status", [])]).topics()).toEqual([]);
    const leaky = { get: () => SENSOR, topics: () => [] } as unknown as TopicMap;
    const t = harness(leaky);
    for (const topic of ["rhizel/rz-unit-000001/e/pump/state", "Rhizel/x", "$SYS/broker/uptime"])
      t.send(topic, JSON.stringify({ illuminance: 5, temperature: 20, humidity: 50 }));
    expect(t.touched).toEqual([]);
    expect(t.pushed).toEqual([]);
    expect(t.h.counts).toMatchObject({ received: 0, ignored: 3 });
  });

  it("drops what a device sends past its rate, before parsing it (100 in a second: at most 25)", () => {
    let ms = 0;
    const t = harness(undefined, new ExtRate({ now: () => ms }));
    for (let i = 0; i < 100; i++) {
      ms = i * 10;
      t.send(PLAIN.topic, "20");
    }
    expect(t.pushed.length).toBeLessThanOrEqual(25);
    expect(t.pushed.length).toBeGreaterThanOrEqual(20);
    expect(t.h.counts.tooFast).toBe(100 - t.pushed.length);
    expect(t.warned).toHaveLength(1);
  });

  it("limits all devices together", () => {
    let ms = 0;
    const rate = new ExtRate({ now: () => ms, globalPerSec: 10 });
    const out = Array.from({ length: 30 }, (_, i) => rate.take(`d${i}`));
    expect(out.filter((r) => r === "ok")).toHaveLength(10);
    expect(out.slice(10).every((r) => r === "global")).toBe(true);
    ms = 1000;
    expect(rate.take("d0")).toBe("ok");
  });
});

describe("external value throttle", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const value = (v: number, metric = "air_c"): HeldValue => ({
    mappingId: `m-${metric}`,
    deviceId: "d",
    targetType: "area",
    targetId: AREA,
    metric,
    value: v,
    at: new Date(),
  });

  it("stores two values 3 s apart as one row, the later", () => {
    vi.useFakeTimers();
    const out: HeldValue[] = [];
    const th = new ExtThrottle((v) => out.push(v));
    th.push(value(20));
    vi.advanceTimersByTime(3000);
    th.push(value(21));
    vi.advanceTimersByTime(6999);
    expect(out).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(out.map((v) => v.value)).toEqual([21]);
    th.push(value(22));
    vi.advanceTimersByTime(10_000);
    expect(out.map((v) => v.value)).toEqual([21, 22]);
  });

  it("stores an on/off change at once, at most once a second; the same state again waits", () => {
    vi.useFakeTimers();
    const out: HeldValue[] = [];
    const th = new ExtThrottle((v) => out.push(v));
    th.push(value(1, "on"));
    expect(out.map((v) => v.value)).toEqual([1]);
    vi.advanceTimersByTime(200);
    th.push(value(0, "on"));
    expect(out).toHaveLength(1);
    vi.advanceTimersByTime(800);
    expect(out.map((v) => v.value)).toEqual([1, 0]);
    th.push(value(0, "on"));
    vi.advanceTimersByTime(9_999);
    expect(out).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(out.map((v) => v.value)).toEqual([1, 0, 0]);
  });

  it("flushes what it holds", () => {
    const out: HeldValue[] = [];
    const th = new ExtThrottle((v) => out.push(v));
    th.push(value(20));
    th.stop();
    expect(out.map((v) => v.value)).toEqual([20]);
  });
});

describe("cutBytes", () => {
  it("cuts on a character, not inside one", () => {
    expect(cutBytes("abc", 10)).toBe("abc");
    expect(cutBytes("ab€", 4)).toBe("ab");
    expect(Buffer.byteLength(cutBytes("ż".repeat(2000), 2048))).toBeLessThanOrEqual(2048);
  });
});
