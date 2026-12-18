import { EXT_MESSAGES, type ExtDeviceView, type ExternalView, type ExtPeekView } from "@rhizel/shared";
import { sql } from "drizzle-orm";
import type { MqttClient } from "mqtt";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { BusEvent } from "../src/events/bus.js";
import { type ExternalIngest, startExternalIngest } from "../src/external/ingest.js";
import { careApi } from "./careHelpers.js";
import { connectPublisher, EXT_TEST_PREFIX, ensureExtPublisher, until } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let ingest: ExternalIngest;
let pub: MqttClient;
const { api, ok, room } = careApi(() => t);
let roomId: string;
let areaId: string;
let lightId: string;
let toolId: string;
const events: BusEvent[] = [];
const topic = (name: string) => `${EXT_TEST_PREFIX}api-${name}`;

const device = (name: string, extra: object = {}) =>
  ok("POST", "/api/external/devices", { name, topic: topic(name), ...extra }, 201) as Promise<ExtDeviceView>;

beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  await ensureExtPublisher(inject("mqttUrl"), inject("mqttAdminPassword"));
  roomId = await room();
  areaId = (await ok("POST", "/api/areas", { location_id: roomId, name: "Top shelf" }, 201)).id;
  lightId = (
    await ok("POST", "/api/equipment", { location_id: roomId, kind: "light", name: "Panel", power: "none" }, 201)
  ).id;
  toolId = (
    await ok("POST", "/api/equipment", { location_id: roomId, kind: "tool", name: "pH pen", power: "none" }, 201)
  ).id;
  t.app.bus.on((e) => {
    if (e.type === "external_device") events.push(e);
  });
  ingest = await startExternalIngest({
    db: t.db,
    url: inject("mqttUrl"),
    password: inject("mqttAdminPassword"),
    clientId: `rhizel-server-apitest-ext`,
    bus: t.app.bus,
    log: { warn: () => {} },
  });
  t.app.external.ingest = ingest;
  pub = await connectPublisher(inject("mqttUrl"));
});
afterAll(async () => {
  await pub?.endAsync();
  t.app.external.ingest = null;
  await ingest?.stop();
  await t?.close();
});

describe("external devices API", () => {
  it("creates, reads, changes and deletes a device, with activity and a bus event each time", async () => {
    events.length = 0;
    const d = await device("crud", {
      aliases: ["Shelf sensor"],
      readings: [{ path: "illuminance", metric: "lux", target_type: "area", target_id: areaId }],
    });
    expect(d).toMatchObject({ name: "crud", aliases: ["Shelf sensor"], status: "never", under_login: false });
    expect(d.readings).toHaveLength(1);
    expect(d.readings[0]).toMatchObject({ metric: "lux", unit: "lx", target_name: "Top shelf", fresh: false });

    const list = (await ok("GET", "/api/external")) as ExternalView;
    expect(list.broker).toMatchObject({ configured: true, connected: true });
    expect(list.devices.map((x) => x.id)).toContain(d.id);

    const changed = (await ok("PATCH", `/api/external/devices/${d.id}`, {
      name: "crud 2",
      stale_after_s: 600,
    })) as ExtDeviceView;
    expect(changed).toMatchObject({ name: "crud 2", stale_after_s: 600 });
    await ok("DELETE", `/api/external/devices/${d.id}`, undefined, 204);
    expect((await api("GET", `/api/external/devices/${d.id}`)).statusCode).toBe(404);

    expect(events.filter((e) => e.type === "external_device" && e.deviceId === d.id)).toHaveLength(3);
    const acts = await t.db.execute<{ action: string }>(
      sql`select action from activity where target_id = ${d.id} order by time`,
    );
    expect(acts.map((a) => a.action)).toEqual([
      "external_device.create",
      "external_device.update",
      "external_device.delete",
    ]);
  });

  it("subscribes a new device's topic once saved", async () => {
    const d = await device("subscribes");
    await until(() => ingest.topics().includes(d.topic), 5000, "subscription");
    await ok("DELETE", `/api/external/devices/${d.id}`, undefined, 204);
    await until(() => !ingest.topics().includes(d.topic), 5000, "unsubscription");
  });

  it("refuses a topic another device reads (409)", async () => {
    await device("dup");
    const res = await api("POST", "/api/external/devices", { name: "dup again", topic: topic("dup") });
    expect(res.statusCode).toBe(409);
    const other = await device("dup-other");
    expect((await api("PATCH", `/api/external/devices/${other.id}`, { topic: topic("dup") })).statusCode).toBe(409);
  });

  it.each([
    ["rhizel/rz-1/state", EXT_MESSAGES.topic.rhizel],
    ["RHIZEL/x", EXT_MESSAGES.topic.rhizel],
    ["Rhizel", EXT_MESSAGES.topic.rhizel],
    ["$SYS/broker/uptime", EXT_MESSAGES.topic.system],
    ["zigbee2mqtt/+", EXT_MESSAGES.topic.wildcard],
    ["zigbee2mqtt/#", EXT_MESSAGES.topic.wildcard],
    ["a\u0000b", EXT_MESSAGES.topic.nul],
    [`x/${"y".repeat(220)}`, EXT_MESSAGES.topic.too_long],
  ])("refuses the topic %j (400)", async (bad, message) => {
    const res = await api("POST", "/api/external/devices", { name: "bad", topic: bad });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain(JSON.stringify(message).slice(1, 30));
    const peek = await api("POST", "/api/external/peek", { topic: bad, wait_s: 1 });
    expect(peek.statusCode).toBe(400);
    const pre = await api("POST", "/api/external/preview", { topic: bad, metric: "lux" });
    expect(pre.statusCode).toBe(400);
  });

  it("replaces the readings list: keeps ids it names, adds new ones, removes left-out ones", async () => {
    const d = await device("replace", {
      readings: [
        { path: "illuminance", metric: "lux", target_type: "area", target_id: areaId },
        { path: "temperature", metric: "air_c", target_type: "area", target_id: areaId },
      ],
    });
    const [lux, air] = d.readings;
    const next = (await ok("PATCH", `/api/external/devices/${d.id}`, {
      readings: [
        { id: lux!.id, path: "illuminance", metric: "lux", target_type: "area", target_id: areaId, scale: 2 },
        { path: "humidity", metric: "rh", target_type: "area", target_id: areaId },
      ],
    })) as ExtDeviceView;
    expect(next.readings.map((r) => r.metric)).toEqual(["lux", "rh"]);
    expect(next.readings[0]).toMatchObject({ id: lux!.id, scale: 2 });
    expect(next.readings.map((r) => r.id)).not.toContain(air!.id);
    // An id from another device is refused.
    const other = await device("replace-other", { readings: [{ path: "x", metric: "lux" }] });
    const res = await api("PATCH", `/api/external/devices/${d.id}`, {
      readings: [{ id: other.readings[0]!.id, path: "x", metric: "lux" }],
    });
    expect(res.statusCode).toBe(400);
    // Each path and metric once.
    const twice = await api("PATCH", `/api/external/devices/${d.id}`, {
      readings: [
        { path: "x", metric: "lux" },
        { path: "x", metric: "lux" },
      ],
    });
    expect(twice.statusCode).toBe(400);
  });

  it("swaps two readings' paths in one change", async () => {
    const d = await device("swap", {
      readings: [
        { path: "a", metric: "lux" },
        { path: "b", metric: "lux" },
      ],
    });
    const [a, b] = d.readings;
    const next = (await ok("PATCH", `/api/external/devices/${d.id}`, {
      readings: [
        { id: a!.id, path: "b", metric: "lux" },
        { id: b!.id, path: "a", metric: "lux" },
      ],
    })) as ExtDeviceView;
    expect(next.readings.map((r) => [r.id, r.path])).toEqual([
      [a!.id, "b"],
      [b!.id, "a"],
    ]);
  });

  it("checks each reading's place: it must exist, suit the metric and not be a tool", async () => {
    const gone = await api("POST", "/api/external/devices", {
      name: "gone",
      topic: topic("gone"),
      readings: [{ path: "", metric: "lux", target_type: "area", target_id: "00000000-0000-4000-8000-000000000000" }],
    });
    expect(gone.statusCode).toBe(400);
    const wrong = await api("POST", "/api/external/devices", {
      name: "wrong",
      topic: topic("wrong"),
      readings: [{ path: "", metric: "watts", target_type: "area", target_id: areaId }],
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.body).toContain("is read on equipment");
    const tool = await api("POST", "/api/external/devices", {
      name: "tool",
      topic: topic("tool"),
      readings: [{ path: "", metric: "watts", target_type: "equipment", target_id: toolId }],
    });
    expect(tool.statusCode).toBe(400);
    const plug = await device("plug", {
      readings: [{ path: "ENERGY.Power", metric: "watts", target_type: "equipment", target_id: lightId }],
    });
    expect(plug.readings[0]).toMatchObject({ target_type: "equipment", target_name: "Panel" });
  });

  it("peek: a retained message comes back at once", async () => {
    await pub.publishAsync(topic("retained"), JSON.stringify({ illuminance: 321 }), { retain: true, qos: 1 });
    const started = Date.now();
    const r = (await ok("POST", "/api/external/peek", { topic: topic("retained"), wait_s: 10 })) as ExtPeekView;
    expect(Date.now() - started).toBeLessThan(5000);
    expect(r.message).toMatchObject({ retained: true, json: true });
    expect(r.message!.values).toContainEqual(
      expect.objectContaining({ path: "illuminance", value: 321, metric: "lux" }),
    );
    await pub.publishAsync(topic("retained"), "", { retain: true, qos: 1 });
    // The peek let its topic go.
    await until(() => !ingest.topics().includes(topic("retained")), 2000, "release");
  });

  it("peek: a live message within the wait", async () => {
    const pending = ok("POST", "/api/external/peek", { topic: topic("live"), wait_s: 10 }) as Promise<ExtPeekView>;
    await new Promise((r) => setTimeout(r, 500));
    await pub.publishAsync(topic("live"), "on", { qos: 1 });
    const r = await pending;
    expect(r.message).toMatchObject({ retained: false, json: false, text: "on" });
  });

  it("peek: nothing within the wait is 200 with no message", async () => {
    const r = (await ok("POST", "/api/external/peek", { topic: topic("silent"), wait_s: 1 })) as ExtPeekView;
    expect(r).toEqual({ topic: topic("silent"), message: null });
  });

  it("peek: a fourth at once is refused (429)", async () => {
    const three = [1, 2, 3].map((n) => api("POST", "/api/external/peek", { topic: topic(`busy-${n}`), wait_s: 2 }));
    await new Promise((r) => setTimeout(r, 200));
    const fourth = await api("POST", "/api/external/peek", { topic: topic("busy-4"), wait_s: 1 });
    expect(fourth.statusCode).toBe(429);
    for (const r of await Promise.all(three)) expect(r.statusCode).toBe(200);
  });

  it("peek: a device's topic answers with what it last sent", async () => {
    const d = await device("known");
    await until(() => ingest.topics().includes(d.topic), 5000, "subscription");
    await pub.publishAsync(d.topic, JSON.stringify({ temperature: 21.5 }), { qos: 1 });
    await until(() => ingest.lastMessage(d.topic), 5000, "message");
    const started = Date.now();
    const r = (await ok("POST", "/api/external/peek", { topic: d.topic, wait_s: 10 })) as ExtPeekView;
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.message!.values).toContainEqual(expect.objectContaining({ path: "temperature", value: 21.5 }));
    // Still subscribed: the device has it.
    expect(ingest.topics()).toContain(d.topic);
  });

  it("preview: the raw value and the value after scale and range, or why not", async () => {
    const pre = (payload: string, path: string, metric: string, extra: object = {}) =>
      ok("POST", "/api/external/preview", { payload, path, metric, ...extra });
    expect(await pre('{"ENERGY":{"Power":12.5}}', "ENERGY.Power", "watts")).toEqual({
      raw: "12.5",
      value: 12.5,
      unit: "W",
      error: null,
    });
    expect(await pre('{"t":215}', "t", "air_c", { scale: 0.1 })).toMatchObject({ value: 21.5 });
    expect(await pre('{"t":215}', "x", "air_c")).toMatchObject({ value: null, error: EXT_MESSAGES.noValue("x") });
    expect(await pre("{bad", "t", "air_c")).toMatchObject({ error: EXT_MESSAGES.notJson });
    expect(await pre('{"t":"warm"}', "t", "air_c")).toMatchObject({ raw: "warm", value: null });
    expect(await pre('{"t":999}', "t", "air_c")).toMatchObject({ value: null });
    expect(await pre('{"POWER":"ON"}', "POWER", "on")).toMatchObject({ value: 1 });
    expect(await pre("x", "", "lux", { scale: 1 })).toMatchObject({ value: null });
    const both = await api("POST", "/api/external/preview", { payload: "1", topic: topic("x"), metric: "lux" });
    expect(both.statusCode).toBe(400);
    const none = (await ok("POST", "/api/external/preview", { topic: topic("never-heard"), metric: "lux" })) as {
      error: string;
    };
    expect(none.error).toBeTruthy();
  });

  it("serves a place's series with hand and device points marked", async () => {
    await ok("POST", "/api/env-readings", { target_type: "area", target_id: areaId, metric: "lux", value: 500 }, 201);
    const r = (await ok("GET", `/api/env-series?target_type=area&target_id=${areaId}&metric=lux&range=24h`)) as {
      unit: string;
      points: { source: string; value: number }[];
    };
    expect(r.unit).toBe("lx");
    expect(r.points).toContainEqual(expect.objectContaining({ source: "hand", value: 500 }));
    expect(
      (await api("GET", `/api/env-series?target_type=area&target_id=${areaId}&metric=watts&range=24h`)).statusCode,
    ).toBe(400);
    expect(
      (
        await api(
          "GET",
          "/api/env-series?target_type=area&target_id=00000000-0000-4000-8000-000000000000&metric=lux&range=24h",
        )
      ).statusCode,
    ).toBe(404);
  });

  it("reports the external connection in /api/health", async () => {
    const h = (await t.app.inject({ method: "GET", url: "/api/health" })).json();
    expect(h).toMatchObject({ ok: true, external: "connected" });
    t.app.external.ingest = null;
    expect((await t.app.inject({ method: "GET", url: "/api/health" })).json()).toMatchObject({ external: "down" });
    t.app.external.ingest = ingest;
  });

  it("is session-only: no cookie, no devices", async () => {
    expect((await t.app.inject({ method: "GET", url: "/api/external" })).statusCode).toBe(401);
  });

  it("unplaces a reading when its place is deleted", async () => {
    const shelf = (await ok("POST", "/api/areas", { location_id: roomId, name: "Gone shelf" }, 201)).id as string;
    const d = await device("unplace", {
      readings: [{ path: "lux", metric: "lux", target_type: "area", target_id: shelf }],
    });
    await t.db.execute(
      sql`insert into ext_sample (mapping_id, time, target_type, target_id, metric, value) values (${d.readings[0]!.id}, now(), 'area', ${shelf}, 'lux', 10)`,
    );
    await ok("DELETE", `/api/areas/${shelf}`, undefined, 204);
    const after = (await ok("GET", `/api/external/devices/${d.id}`)) as ExtDeviceView;
    expect(after.readings[0]).toMatchObject({ target_type: null, target_id: null });
    const left = await t.db.execute(sql`select 1 from ext_sample where target_id = ${shelf}`);
    expect(left).toHaveLength(0);
  });
});
