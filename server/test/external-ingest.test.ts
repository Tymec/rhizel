import { EXT_MESSAGES } from "@rhizel/shared";
import { sql } from "drizzle-orm";
import type { MqttClient } from "mqtt";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { BusEvent } from "../src/events/bus.js";
import { type ExternalIngest, startExternalIngest } from "../src/external/ingest.js";
import { ExtSampleWriter } from "../src/external/writer.js";
import { careApi } from "./careHelpers.js";
import { addDevice, addMapping, connectPublisher, EXT_TEST_PREFIX, ensureExtPublisher, until } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let ingest: ExternalIngest;
let pub: MqttClient;
const events: BusEvent[] = [];
const warnings: string[] = [];
const { ok, room } = careApi(() => t);
let roomId: string;
let areaId: string;
const topic = (name: string) => `${EXT_TEST_PREFIX}ingest-${name}`;

const samples = async (mappingId: string) =>
  t.db.execute<{ time: string; target_type: string; target_id: string; metric: string; value: number }>(
    sql`select time, target_type, target_id, metric, value from ext_sample where mapping_id = ${mappingId} order by time`,
  );
const deviceRow = async (id: string) =>
  (
    await t.db.execute<{
      last_payload: string | null;
      last_at: string | null;
      bad_count: number;
      last_error: string | null;
    }>(sql`select last_payload, last_at, bad_count, last_error from ext_device where id = ${id}`)
  )[0]!;
const changed = (deviceId: string | null) => t.app.bus.emit({ type: "external_device", deviceId });

beforeAll(async () => {
  t = await makeTestApp();
  await ensureExtPublisher(inject("mqttUrl"), inject("mqttAdminPassword"));
  roomId = await room();
  areaId = (await ok("POST", "/api/areas", { location_id: roomId, name: "Top shelf" }, 201)).id;
  t.app.bus.on((e) => {
    if (e.type === "ext_value") events.push(e);
  });
  ingest = await startExternalIngest({
    db: t.db,
    url: inject("mqttUrl"),
    password: inject("mqttAdminPassword"),
    clientId: `rhizel-server-ingesttest-ext`,
    bus: t.app.bus,
    log: { warn: (_o, msg) => warnings.push(msg) },
    opts: { throttle: { holdMs: 100, changeMs: 50 }, writer: { flushMs: 50, touchMs: 50, errorMs: 50 } },
  });
  pub = await connectPublisher(inject("mqttUrl"));
});
afterAll(async () => {
  await pub?.endAsync();
  await ingest?.stop();
  await t?.close();
});

describe("external devices over MQTT", () => {
  it("stores a Zigbee2MQTT message as one value per reading, at the server's time and under its target", async () => {
    const dev = await addDevice(t.db, { topic: topic("z2m") });
    const lux = await addMapping(t.db, {
      deviceId: dev,
      metric: "lux",
      path: "illuminance",
      target: { type: "area", id: areaId },
    });
    const air = await addMapping(t.db, {
      deviceId: dev,
      metric: "air_c",
      path: "temperature",
      target: { type: "area", id: areaId },
    });
    const rh = await addMapping(t.db, {
      deviceId: dev,
      metric: "rh",
      path: "humidity",
      target: { type: "area", id: areaId },
    });
    changed(dev);
    await until(() => ingest.topics().includes(topic("z2m")), 5000, "subscribed");
    const before = Date.now();
    await pub.publishAsync(
      topic("z2m"),
      JSON.stringify({ illuminance: 1500, temperature: 22.5, humidity: 61, battery: 97, linkquality: 120 }),
      { qos: 1 },
    );
    const rows = await until(async () => {
      const all = [...(await samples(lux)), ...(await samples(air)), ...(await samples(rh))];
      return all.length === 3 ? all : null;
    });
    const after = Date.now();
    expect(rows.map((r) => [r.metric, r.value, r.target_type, r.target_id])).toEqual([
      ["lux", 1500, "area", areaId],
      ["air_c", 22.5, "area", areaId],
      ["rh", 61, "area", areaId],
    ]);
    for (const r of rows) {
      expect(new Date(r.time).getTime()).toBeGreaterThanOrEqual(before - 5);
      expect(new Date(r.time).getTime()).toBeLessThanOrEqual(after);
    }
    expect(events.filter((e) => e.type === "ext_value" && e.deviceId === dev)).toHaveLength(3);
    const [m] = await t.db.execute<{ last_value: number; last_at: Date }>(
      sql`select last_value, last_at from ext_mapping where id = ${air}`,
    );
    expect(m?.last_value).toBe(22.5);
    await ingest.flush();
    const d = await deviceRow(dev);
    expect(d.last_payload).toContain('"illuminance":1500');
    expect(d.last_at).not.toBeNull();
  });

  it("reads plain text with an empty path", async () => {
    const dev = await addDevice(t.db, { topic: topic("plain") });
    const air = await addMapping(t.db, { deviceId: dev, metric: "air_c", target: { type: "area", id: areaId } });
    changed(dev);
    await until(() => ingest.topics().includes(topic("plain")));
    await pub.publishAsync(topic("plain"), "19.25", { qos: 1 });
    const rows = await until(async () => ((await samples(air)).length ? samples(air) : null));
    expect(rows.map((r) => r.value)).toEqual([19.25]);
  });

  it("keeps a retained message for the test view only: no value and no last-heard time", async () => {
    await pub.publishAsync(topic("retained"), JSON.stringify({ temperature: 30 }), { qos: 1, retain: true });
    const dev = await addDevice(t.db, { topic: topic("retained") });
    const air = await addMapping(t.db, {
      deviceId: dev,
      metric: "air_c",
      path: "temperature",
      target: { type: "area", id: areaId },
    });
    changed(dev);
    await until(() => ingest.topics().includes(topic("retained")));
    await until(async () => {
      await ingest.flush();
      return (await deviceRow(dev)).last_payload;
    });
    const d = await deviceRow(dev);
    expect(d.last_payload).toBe(JSON.stringify({ temperature: 30 }));
    expect(d.last_at).toBeNull();
    expect(await samples(air)).toHaveLength(0);
    await pub.publishAsync(topic("retained"), "", { qos: 1, retain: true });
  });

  it("counts a message over 16 KiB, malformed JSON and a value out of range, with the reason", async () => {
    const dev = await addDevice(t.db, { topic: topic("bad") });
    const air = await addMapping(t.db, {
      deviceId: dev,
      metric: "air_c",
      path: "temperature",
      target: { type: "area", id: areaId },
    });
    changed(dev);
    await until(() => ingest.topics().includes(topic("bad")));
    const bad0 = ingest.status().bad;
    await pub.publishAsync(topic("bad"), "x".repeat(17 * 1024), { qos: 1 });
    await until(() => ingest.status().bad === bad0 + 1);
    await pub.publishAsync(topic("bad"), '{"temperature": 21', { qos: 1 });
    await until(() => ingest.status().bad === bad0 + 2);
    await ingest.flush();
    expect(await deviceRow(dev)).toMatchObject({ bad_count: 2, last_error: EXT_MESSAGES.notJson });
    await pub.publishAsync(topic("bad"), JSON.stringify({ temperature: 300 }), { qos: 1 });
    await until(() => ingest.status().bad === bad0 + 3);
    await ingest.flush();
    expect(await deviceRow(dev)).toMatchObject({
      bad_count: 3,
      last_error: `Air temperature: ${EXT_MESSAGES.outOfRange("air_c", 300)}`,
    });
    expect(await samples(air)).toHaveLength(0);
  });

  it("stores an on/off change at once", async () => {
    const tool = (await ok(
      "POST",
      "/api/equipment",
      { location_id: roomId, kind: "tool", name: "Plug", power: "none" },
      201,
    )) as { id: string };
    const dev = await addDevice(t.db, { topic: topic("plug") });
    const on = await addMapping(t.db, {
      deviceId: dev,
      metric: "on",
      path: "state",
      target: { type: "equipment", id: tool.id },
    });
    changed(dev);
    await until(() => ingest.topics().includes(topic("plug")));
    await pub.publishAsync(topic("plug"), JSON.stringify({ state: "ON" }), { qos: 1 });
    await until(async () => (await samples(on)).length === 1);
    await new Promise((r) => setTimeout(r, 80));
    await pub.publishAsync(topic("plug"), JSON.stringify({ state: "OFF" }), { qos: 1 });
    const rows = await until(async () => ((await samples(on)).length === 2 ? samples(on) : null));
    expect(rows.map((r) => r.value)).toEqual([1, 0]);
  });

  it("ignores a topic no device has", async () => {
    const ignored = ingest.status().received;
    await pub.publishAsync(topic("nobody"), "1", { qos: 1 });
    await new Promise((r) => setTimeout(r, 300));
    expect(ingest.status().received).toBe(ignored);
  });

  it("stops listening to a device turned off, and stores nothing it sent before the switch", async () => {
    const dev = await addDevice(t.db, { topic: topic("off") });
    const air = await addMapping(t.db, { deviceId: dev, metric: "air_c", target: { type: "area", id: areaId } });
    changed(dev);
    await until(() => ingest.topics().includes(topic("off")));
    await t.db.execute(sql`update ext_device set enabled = false where id = ${dev}`);
    changed(dev);
    await until(() => !ingest.topics().includes(topic("off")), 5000, "unsubscribed");
    await pub.publishAsync(topic("off"), "20", { qos: 1 });
    await new Promise((r) => setTimeout(r, 300));
    await ingest.flush();
    expect(await samples(air)).toHaveLength(0);
  });

  it("subscribes again after the connection drops", async () => {
    const dev = await addDevice(t.db, { topic: topic("reconnect") });
    const air = await addMapping(t.db, { deviceId: dev, metric: "air_c", target: { type: "area", id: areaId } });
    changed(dev);
    await until(() => ingest.topics().includes(topic("reconnect")));
    ingest.client.stream.destroy();
    await until(() => !ingest.status().connected, 3000, "disconnected");
    await until(() => ingest.status().connected, 8000, "reconnected");
    // The resubscribe runs right after the connect: give it a moment, then send.
    await new Promise((r) => setTimeout(r, 300));
    await pub.publishAsync(topic("reconnect"), "18.5", { qos: 1 });
    const rows = await until(async () => ((await samples(air)).length ? samples(air) : null), 5000, "a value");
    expect(rows.map((r) => r.value)).toEqual([18.5]);
  });
});

describe("the external value writer", () => {
  const held = (mappingId: string, deviceId: string, targetId: string, value: number, at = new Date()) => ({
    mappingId,
    deviceId,
    targetType: "area",
    targetId,
    metric: "air_c",
    value,
    at,
  });

  it("stores a value under its reading's target as it is when written; nothing for an unplaced reading or a device turned off", async () => {
    const other = (await ok("POST", "/api/areas", { location_id: roomId, name: "Bottom shelf" }, 201)).id as string;
    const dev = await addDevice(t.db, { topic: topic("writer") });
    const moved = await addMapping(t.db, {
      deviceId: dev,
      metric: "air_c",
      path: "a",
      target: { type: "area", id: areaId },
    });
    const loose = await addMapping(t.db, {
      deviceId: dev,
      metric: "air_c",
      path: "b",
      target: { type: "area", id: areaId },
    });
    const off = await addDevice(t.db, { topic: topic("writer-off"), enabled: false });
    const offM = await addMapping(t.db, { deviceId: off, metric: "air_c", target: { type: "area", id: areaId } });
    const written: string[] = [];
    const w = new ExtSampleWriter(t.db, {
      flushMs: 60_000,
      onWritten: (rows) => written.push(...rows.map((r) => r.mappingId)),
    });
    w.add(held(moved, dev, areaId, 20));
    w.add(held(loose, dev, areaId, 21));
    w.add(held(offM, off, areaId, 22));
    await t.db.execute(sql`update ext_mapping set target_id = ${other} where id = ${moved}`);
    await t.db.execute(sql`update ext_mapping set target_type = null, target_id = null where id = ${loose}`);
    await w.close();
    expect((await samples(moved)).map((r) => r.target_id)).toEqual([other]);
    expect(await samples(loose)).toHaveLength(0);
    expect(await samples(offM)).toHaveLength(0);
    expect(written).toEqual([moved]);
  });

  it("never moves a reading's last value back in time", async () => {
    const dev = await addDevice(t.db, { topic: topic("order") });
    const m = await addMapping(t.db, { deviceId: dev, metric: "air_c", target: { type: "area", id: areaId } });
    const w = new ExtSampleWriter(t.db, { flushMs: 60_000 });
    w.add(held(m, dev, areaId, 25, new Date("2026-12-18T10:00:10Z")));
    await w.flush();
    w.add(held(m, dev, areaId, 24, new Date("2026-12-18T10:00:00Z")));
    await w.close();
    const [row] = await t.db.execute<{ last_value: number }>(sql`select last_value from ext_mapping where id = ${m}`);
    expect(row?.last_value).toBe(25);
    expect(await samples(m)).toHaveLength(2);
  });
});
