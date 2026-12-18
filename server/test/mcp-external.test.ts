import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import type { ExtDeviceView } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import type { MqttClient } from "mqtt";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { activity, extDevice, extMapping, extSample } from "../src/db/schema.js";
import { type ExternalIngest, startExternalIngest } from "../src/external/ingest.js";
import { careApi } from "./careHelpers.js";
import { addMapping, connectPublisher, EXT_TEST_PREFIX, ensureExtPublisher } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

// The assistant's external device tools (MQ): list, test a topic, add, update, delete. Removing readings and
// deleting a device ask the grower; broker logins have no tool.
let t: TestApp;
let c: Client;
let ingest: ExternalIngest;
let pub: MqttClient;
let key: { id: string; token: string };
const h = careApi(() => t);
const { ok, room } = h;
let roomId: string;
let areaId: string;
let heaterId: string;
const topic = (name: string) => `${EXT_TEST_PREFIX}mcp-${name}`;

type Answer = "yes" | "no" | "decline";
const formClient = async (answer: Answer, asked: string[] = []) => {
  const y = await mcpClient(t, key.token, { capabilities: { capabilities: { elicitation: {} } } });
  y.setRequestHandler(ElicitRequestSchema, async (req) => {
    asked.push(req.params.message);
    return answer === "decline" ? { action: "decline" } : { action: "accept", content: { confirm: answer === "yes" } };
  });
  return y;
};
const callOn = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const res = await client.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  return { isError: res.isError === true, text, json: () => JSON.parse(text) };
};
const call = (name: string, args: Record<string, unknown> = {}) => callOn(c, name, args);
const okCall = async (name: string, args: Record<string, unknown> = {}) => {
  const r = await call(name, args);
  if (r.isError) throw new Error(`${name}: ${r.text}`);
  return r.json();
};
const addDevice = (name: string, extra: object = {}) =>
  okCall("add_external_device", { name, topic: topic(name), ...extra }) as Promise<ExtDeviceView>;

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
  await ensureExtPublisher(inject("mqttUrl"), inject("mqttAdminPassword"));
  roomId = await room();
  areaId = (await ok("POST", "/api/areas", { location_id: roomId, name: "Windowsill" }, 201)).id;
  heaterId = (
    await ok("POST", "/api/equipment", { location_id: roomId, kind: "heater", name: "Mat", power: "none" }, 201)
  ).id;
  key = await makeKey(t, "Claude Code");
  c = await mcpClient(t, key.token);
  ingest = await startExternalIngest({
    db: t.db,
    url: inject("mqttUrl"),
    password: inject("mqttAdminPassword"),
    clientId: "rhizel-server-mcptest-ext",
    bus: t.app.bus,
    log: { warn: () => {} },
  });
  t.app.external.ingest = ingest;
  pub = await connectPublisher(inject("mqttUrl"));
});
afterAll(async () => {
  await c?.close();
  await pub?.endAsync();
  t.app.external.ingest = null;
  await ingest?.stop();
  await t?.close();
});

describe("MCP external device tools", () => {
  it("lists the six tools and no login tool", async () => {
    const tools = (await c.listTools()).tools;
    const names = tools.map((x) => x.name);
    for (const n of [
      "list_external_devices",
      "test_external_topic",
      "browse_external_topics",
      "add_external_device",
      "update_external_device",
      "delete_external_device",
    ])
      expect(names).toContain(n);
    expect(names.filter((n) => /login|password|broker/.test(n))).toEqual([]);
    const by = (n: string) => tools.find((x) => x.name === n)!.annotations;
    expect(by("list_external_devices")?.readOnlyHint).toBe(true);
    expect(by("test_external_topic")?.readOnlyHint).toBe(true);
    expect(by("browse_external_topics")?.readOnlyHint).toBe(true);
    expect(by("add_external_device")?.destructiveHint).toBe(false);
    expect(by("delete_external_device")?.destructiveHint).toBe(true);
  });

  it("adds a device with stale_after_min and readings, as the assistant, and lists it", async () => {
    const before = new Set((await t.db.select({ id: activity.id }).from(activity)).map((r) => r.id));
    const d = await addDevice("add", {
      aliases: ["Sill sensor"],
      stale_after_min: 30,
      readings: [{ path: "illuminance", metric: "lux", target_type: "area", target_id: areaId }],
    });
    expect(d).toMatchObject({ name: "add", stale_after_s: 1800, aliases: ["Sill sensor"], status: "never" });
    expect(d.readings[0]).toMatchObject({ metric: "lux", target_name: "Windowsill" });
    const rows = (await t.db.select().from(activity)).filter((r) => !before.has(r.id));
    expect(rows.map((r) => r.action)).toEqual(["external_device.create"]);
    expect(rows[0]).toMatchObject({ actorType: "assistant", actorId: key.id });

    const list = await okCall("list_external_devices");
    expect(list.devices.map((x: { id: string }) => x.id)).toContain(d.id);
  });

  it("refuses rhizel/, $, wildcard topics and a pairing that doesn't fit", async () => {
    for (const bad of ["rhizel/x/state", "RHIZEL/x", "$SYS/broker", "home/+/temp", "home/#"]) {
      const r = await call("add_external_device", { name: "bad", topic: bad });
      expect(r.isError, bad).toBe(true);
      expect((await call("test_external_topic", { topic: bad })).isError, bad).toBe(true);
    }
    for (const bad of ["rhizel", "rhizel/x", "$SYS", "home/+", "home/#", "home/"])
      expect((await call("browse_external_topics", { prefix: bad, wait_s: 1 })).isError, bad).toBe(true);
    const pairing = await call("add_external_device", {
      name: "bad pairing",
      topic: topic("pairing"),
      readings: [{ path: "power", metric: "watts", target_type: "area", target_id: areaId }],
    });
    expect(pairing.isError).toBe(true);
    expect(
      await t.db
        .select()
        .from(extDevice)
        .where(eq(extDevice.topic, topic("pairing"))),
    ).toEqual([]);
  });

  it("browse_external_topics: the topics under a prefix with their values", async () => {
    await pub.publishAsync(topic("browse/sill"), JSON.stringify({ illuminance: 42 }), { retain: true, qos: 1 });
    try {
      const r = await okCall("browse_external_topics", { prefix: topic("browse"), wait_s: 1 });
      expect(r.prefixes).toEqual([topic("browse")]);
      expect(r.topics).toEqual([
        expect.objectContaining({
          topic: topic("browse/sill"),
          retained: true,
          values: [{ path: "illuminance", value: 42, metric: "lux" }],
        }),
      ]);
    } finally {
      await pub.publishAsync(topic("browse/sill"), "", { retain: true, qos: 1 });
    }
  });

  it("test_external_topic: the newest message, and with a path the value it gives", async () => {
    await pub.publishAsync(topic("probe"), JSON.stringify({ illuminance: 400 }), { retain: true, qos: 1 });
    const r = await okCall("test_external_topic", {
      topic: topic("probe"),
      path: "illuminance",
      metric: "lux",
      scale: 2,
    });
    expect(r.message).toMatchObject({ retained: true, json: true });
    expect(r.message.values).toContainEqual(expect.objectContaining({ path: "illuminance", value: 400 }));
    expect(r.reading).toMatchObject({ raw: "400", value: 800, unit: "lx", error: null });
    const plain = await okCall("test_external_topic", { topic: topic("probe") });
    expect(plain.reading).toBeUndefined();
    expect((await call("test_external_topic", { topic: topic("probe"), path: "illuminance" })).isError).toBe(true);
    await pub.publishAsync(topic("probe"), "", { retain: true, qos: 1 });
  });

  it("update: changes fields without asking; removing a reading asks, and only a yes removes it", async () => {
    const d = await addDevice("update", {
      readings: [
        { path: "illuminance", metric: "lux", target_type: "area", target_id: areaId },
        { path: "temperature", metric: "air_c", target_type: "area", target_id: areaId },
      ],
    });
    const lux = d.readings.find((r) => r.metric === "lux");
    const renamed = await okCall("update_external_device", { device_id: d.id, name: "Sill", enabled: false });
    expect(renamed).toMatchObject({ name: "Sill", enabled: false, status: "off" });

    const keepLux = [{ id: lux!.id, path: "illuminance", metric: "lux", target_type: "area", target_id: areaId }];
    // No forms: refused, nothing changes.
    const plain = await call("update_external_device", { device_id: d.id, readings: keepLux });
    expect(plain.isError).toBe(true);
    expect(plain.text).toMatch(/can only be done in the app/);
    // A no and a declined form: refused, nothing changes.
    for (const answer of ["no", "decline"] as const) {
      const r = await callOn(await formClient(answer), "update_external_device", {
        device_id: d.id,
        readings: keepLux,
      });
      expect(r.isError, answer).toBe(true);
      expect(r.text).toMatch(/didn't confirm/);
    }
    expect(await t.db.select().from(extMapping).where(eq(extMapping.deviceId, d.id))).toHaveLength(2);
    // A yes: the reading goes; the question names what it fed and where its values stay.
    const asked: string[] = [];
    const yes = await callOn(await formClient("yes", asked), "update_external_device", {
      device_id: d.id,
      readings: keepLux,
    });
    expect(yes.isError).toBe(false);
    expect(asked).toEqual([
      `Remove a reading (air_c on Windowsill) from “Sill”? Their past values stay on Windowsill.`,
    ]);
    expect(yes.json().readings.map((r: { id: string }) => r.id)).toEqual([lux!.id]);

    // Adding a reading needs no question.
    const more = await okCall("update_external_device", {
      device_id: d.id,
      readings: [...keepLux, { path: "humidity", metric: "rh", target_type: "area", target_id: areaId }],
    });
    expect(more.readings.map((r: { metric: string }) => r.metric)).toEqual(["lux", "rh"]);
  });

  it("delete: asks, refuses without forms or a yes, deletes on a yes and keeps its values", async () => {
    const d = await addDevice("delete", {
      readings: [{ path: "illuminance", metric: "lux", target_type: "area", target_id: areaId }],
    });
    await t.db.insert(extSample).values({
      time: new Date(Date.now() - 60_000),
      mappingId: d.readings[0]!.id,
      targetType: "area",
      targetId: areaId,
      metric: "lux",
      value: 5000,
    });
    expect((await call("delete_external_device", { device_id: d.id })).isError).toBe(true);
    expect((await callOn(await formClient("no"), "delete_external_device", { device_id: d.id })).isError).toBe(true);
    expect(await t.db.select().from(extDevice).where(eq(extDevice.id, d.id))).toHaveLength(1);

    const asked: string[] = [];
    const r = await callOn(await formClient("yes", asked), "delete_external_device", { device_id: d.id });
    expect(r.isError).toBe(false);
    expect(asked[0]).toBe(
      `Delete the device “delete” (${topic("delete")})? It gives lux on Windowsill; their past values stay.`,
    );
    expect(r.json()).toEqual({ deleted: { id: d.id, name: "delete" } });
    expect(await t.db.select().from(extDevice).where(eq(extDevice.id, d.id))).toEqual([]);
    expect(await t.db.select().from(extSample).where(eq(extSample.mappingId, d.readings[0]!.id))).toHaveLength(1);
    // Unknown id: refused before anything is asked.
    const none: string[] = [];
    const gone = await callOn(await formClient("yes", none), "delete_external_device", { device_id: d.id });
    expect(gone.isError).toBe(true);
    expect(none).toEqual([]);
  });

  it("get_series: device values marked source device, beside hand readings", async () => {
    const d = await addDevice("series", {
      readings: [{ path: "power", metric: "watts", target_type: "equipment", target_id: heaterId }],
    });
    const now = Date.now();
    await t.db.insert(extSample).values(
      [3, 2, 1].map((h) => ({
        time: new Date(now - h * 3_600_000),
        mappingId: d.readings[0]!.id,
        targetType: "equipment",
        targetId: heaterId,
        metric: "watts",
        value: 40 + h,
      })),
    );
    const s = await okCall("get_series", {
      target_type: "equipment",
      target_id: heaterId,
      metric: "watts",
      range: "24h",
    });
    expect(s.unit).toBe("W");
    expect(s.points).toEqual([
      expect.objectContaining({ value: 43, source: "device" }),
      expect.objectContaining({ value: 42, source: "device" }),
      expect.objectContaining({ value: 41, source: "device" }),
    ]);
    expect(s.stats).toMatchObject({ n: 3, min: 41, max: 43 });

    // A hand light reading and a device one on the same area.
    await okCall("log_env_reading", { target_type: "area", target_id: areaId, metric: "lux", value: 1200 });
    const lux = await okCall("get_series", { target_type: "area", target_id: areaId, metric: "lux", range: "24h" });
    expect(new Set(lux.points.map((p: { source: string }) => p.source))).toEqual(new Set(["hand", "device"]));
    expect(lux.points.find((p: { source: string }) => p.source === "hand")).toHaveProperty("id");

    // Wrong pairings and missing targets are refused.
    expect(
      (await call("get_series", { target_type: "area", target_id: areaId, metric: "watts", range: "24h" })).isError,
    ).toBe(true);
    expect((await call("get_series", { metric: "rh", range: "24h" })).isError).toBe(true);
  });

  it("get_plant names the device that reads a soil pot's moisture", async () => {
    const pot = await h.pot(roomId, { name: "Device soil pot" });
    const plant = await h.plant({ type: "site", id: pot.sites[0]!.id }, { name: "Device soil plant" });
    const d = await addDevice("soil-reader", { name: "Soil reader" });
    const mappingId = await addMapping(t.db, {
      deviceId: d.id,
      metric: "soil_moisture",
      path: "soil",
      target: { type: "system", id: pot.id },
    });
    await t.db.update(extMapping).set({ lastValue: 42, lastAt: new Date() }).where(eq(extMapping.id, mappingId));
    const got = (await okCall("get_plant", { id: plant.id })).plant;
    expect(got.soil_moisture).toMatchObject({
      value: 42,
      source: "device",
      device_id: d.id,
      device_name: "Soil reader",
      node_id: null,
      calibrated: null,
      stale: false,
    });
    expect(got.dry_level).toMatchObject({ suggestion: null });
  });

  it("list_places shows an area's device light with source and stale", async () => {
    const places = await okCall("list_places");
    const areas = places.rooms.flatMap((r: { areas: { id: string; lux: unknown }[] }) => r.areas);
    const sill = areas.find((a: { id: string }) => a.id === areaId);
    expect(sill.lux).toMatchObject({ source: expect.stringMatching(/hand|device/) });
  });

  it("find matches a device by name and alias, kind device, with its topic as where", async () => {
    const d = await addDevice("finder", { aliases: ["Balcony thermometer"] });
    const r = await okCall("find", { query: "balcony thermometer", kinds: ["device"] });
    expect(r.matches[0]).toMatchObject({ id: d.id, kind: "device", where: topic("finder") });
  });
});
