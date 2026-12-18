import { randomUUID } from "node:crypto";
import { EXT_BROWSE_TOPICS_MAX, type ExtBrowseView, type ExtDeviceView, type ExtLoginMadeView } from "@rhizel/shared";
import type { MqttClient } from "mqtt";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { extDevice, extMapping, extSample } from "../src/db/schema.js";
import { type ExternalIngest, startExternalIngest } from "../src/external/ingest.js";
import { careApi } from "./careHelpers.js";
import { connectPublisher, EXT_TEST_PREFIX, ensureExtPublisher } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

/** The topic browser against a real Mosquitto: what it lists, its bounds, its refusals, and that it stores nothing. */

let t: TestApp;
let ingest: ExternalIngest;
let pub: MqttClient;
const { api, ok } = careApi(() => t);
// Prefixes unique to this run: the broker is shared by every test file.
const run = randomUUID().slice(0, 6);
const pre = (name: string) => `${EXT_TEST_PREFIX}browse-${run}/${name}`;
const retained: string[] = [];

const browse = (body: object) => ok("POST", "/api/external/browse", body) as Promise<ExtBrowseView>;
const counts = async () => ({
  devices: (await t.db.select().from(extDevice)).length,
  mappings: (await t.db.select().from(extMapping)).length,
  samples: (await t.db.select().from(extSample)).length,
});

beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  await ensureExtPublisher(inject("mqttUrl"), inject("mqttAdminPassword"));
  ingest = await startExternalIngest({
    db: t.db,
    url: inject("mqttUrl"),
    password: inject("mqttAdminPassword"),
    clientId: "rhizel-server-browsetest-ext",
    bus: t.app.bus,
    log: { warn: () => {} },
  });
  t.app.external.ingest = ingest;
  pub = await connectPublisher(inject("mqttUrl"));
});
afterAll(async () => {
  for (const topic of retained) await pub?.publishAsync(topic, "", { retain: true, qos: 1 });
  await pub?.endAsync();
  t.app.external.ingest = null;
  await ingest?.stop();
  await t?.close();
});

const keep = async (topic: string, payload: string | Buffer) => {
  retained.push(topic);
  await pub.publishAsync(topic, payload, { retain: true, qos: 1 });
};

describe("external topic browser", () => {
  it("lists retained and live topics under a prefix, with their values and the device reading one", async () => {
    const p = pre("z2m");
    await keep(`${p}/sill`, JSON.stringify({ illuminance: 321, battery: 90, linkquality: 120 }));
    await keep(`${p}/big`, JSON.stringify({ blob: "x".repeat(17 * 1024) }));
    await keep(`${pre("other")}/elsewhere`, JSON.stringify({ temperature: 20 }));
    const d = (await ok(
      "POST",
      "/api/external/devices",
      { name: "Sill sensor", topic: `${p}/sill` },
      201,
    )) as ExtDeviceView;
    const before = await counts();

    const pending = browse({ prefix: p, wait_s: 2 });
    await new Promise((r) => setTimeout(r, 500));
    await pub.publishAsync(`${p}/plug/state`, "ON", { qos: 1 });
    await pub.publishAsync(`${p}/plug/state`, "OFF", { qos: 1 });
    const r = await pending;

    expect(r.prefixes).toEqual([p]);
    expect(r.truncated).toBe(false);
    expect(r.topics.map((x) => x.topic)).toEqual([`${p}/big`, `${p}/plug/state`, `${p}/sill`]);
    const [big, plug, sill] = r.topics;
    expect(sill).toMatchObject({ retained: true, json: true, device_id: d.id, device_name: "Sill sensor" });
    expect(sill!.values).toContainEqual({ path: "illuminance", value: 321, metric: "lux" });
    expect(Number.isNaN(Date.parse(sill!.last_at))).toBe(false);
    // Over 16 KiB: its size, no values.
    expect(big).toMatchObject({ retained: true, json: false, values: [], device_id: null });
    expect(big!.size).toBeGreaterThan(17 * 1024);
    // The newest message counts.
    expect(plug).toMatchObject({ retained: false, json: false, size: 3, device_id: null });
    expect(plug!.values).toEqual([{ path: "", value: "OFF", metric: null }]);

    // Stores nothing and creates nothing.
    expect(await counts()).toEqual(before);
  });

  it("browses a login's prefixes", async () => {
    const a = pre("login-a");
    const b = pre("login-b");
    await keep(`${a}/one`, "1");
    await keep(`${b}/two`, JSON.stringify({ power: 5 }));
    const login = (await ok(
      "POST",
      "/api/external/logins",
      { name: "Bridge", prefixes: [a, b] },
      201,
    )) as ExtLoginMadeView;
    const r = await browse({ login_id: login.login.id, wait_s: 1 });
    expect(r.prefixes).toEqual([a, b]);
    expect(r.topics.map((x) => x.topic)).toEqual([`${a}/one`, `${b}/two`]);
    expect(r.topics[1]!.values).toContainEqual({ path: "power", value: 5, metric: "watts" });

    const missing = await api("POST", "/api/external/browse", { login_id: randomUUID(), wait_s: 1 });
    expect(missing.statusCode).toBe(404);
  });

  it("refuses Rhizel's own, the broker's and wildcard prefixes, and asks for a login or a prefix", async () => {
    for (const prefix of ["rhizel", "rhizel/x", "RHIZEL/x", "$SYS", "home/+", "home/#", "home/", "%u"]) {
      const r = await api("POST", "/api/external/browse", { prefix, wait_s: 1 });
      expect(r.statusCode, prefix).toBe(400);
    }
    expect((await api("POST", "/api/external/browse", { wait_s: 1 })).statusCode).toBe(400);
    expect(
      (await api("POST", "/api/external/browse", { prefix: pre("x"), login_id: randomUUID(), wait_s: 1 })).statusCode,
    ).toBe(400);
    expect((await api("POST", "/api/external/browse", { prefix: pre("x"), wait_s: 31 })).statusCode).toBe(400);
  });

  it(`keeps at most ${EXT_BROWSE_TOPICS_MAX} topics per prefix and says it cut the list`, async () => {
    const p = pre("many");
    const pending = browse({ prefix: p, wait_s: 3 });
    await new Promise((r) => setTimeout(r, 500));
    for (let i = 0; i < EXT_BROWSE_TOPICS_MAX + 20; i++) pub.publish(`${p}/t${String(i).padStart(3, "0")}`, "1");
    const r = await pending;
    expect(r.topics).toHaveLength(EXT_BROWSE_TOPICS_MAX);
    expect(r.truncated).toBe(true);
  });

  it("one browse at a time: a second is refused (429)", async () => {
    const first = api("POST", "/api/external/browse", { prefix: pre("busy"), wait_s: 2 });
    await new Promise((r) => setTimeout(r, 300));
    const second = await api("POST", "/api/external/browse", { prefix: pre("busy2"), wait_s: 1 });
    expect(second.statusCode).toBe(429);
    expect((await first).statusCode).toBe(200);
    // Free again once the first ends.
    expect((await api("POST", "/api/external/browse", { prefix: pre("busy3"), wait_s: 1 })).statusCode).toBe(200);
  });

  it("without a broker it's 503", async () => {
    t.app.external.ingest = null;
    try {
      expect((await api("POST", "/api/external/browse", { prefix: pre("off"), wait_s: 1 })).statusCode).toBe(503);
    } finally {
      t.app.external.ingest = ingest;
    }
  });
});
