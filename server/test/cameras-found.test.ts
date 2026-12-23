import { randomUUID } from "node:crypto";
import { CAMERAS_FOUND_MAX, type CamerasFoundView } from "@rhizel/shared";
import type { MqttClient } from "mqtt";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { type ExternalIngest, startExternalIngest } from "../src/external/ingest.js";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { type FakeCamera, fakeCamera, testNet } from "./cameraHelpers.js";
import { careApi } from "./careHelpers.js";
import { dynsec } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

/** Cameras that announce themselves, against a real Mosquitto: what is listed, and that nothing found is opened. */

let t: TestApp;
let cam: FakeCamera;
let ingest: ExternalIngest;
let pub: MqttClient;
const lookup = vi.fn(testNet().lookup);
const { ok, room } = careApi(() => t);
// Topics unique to this run: the broker is shared by every test file.
const run = `found-${randomUUID().slice(0, 6)}`;
const retained = new Set<string>();

beforeAll(async () => {
  cam = await fakeCamera();
  t = await makeTestApp({ nodes: true, cameras: { net: { allowed: testNet().allowed, lookup } } });
  ingest = await startExternalIngest({
    db: t.db,
    url: inject("mqttUrl"),
    password: inject("mqttAdminPassword"),
    clientId: "rhizel-server-foundtest-ext",
    bus: t.app.bus,
    log: { warn: () => {} },
  });
  t.app.external.ingest = ingest;
  // The server's login publishes under `rhizel/` only: discovery needs a publisher of its own.
  await dynsec(inject("mqttUrl"), inject("mqttAdminPassword"), [
    { command: "createRole", rolename: "found-test" },
    ...["homeassistant/#", "exttest/#"].map((topic) => ({
      command: "addRoleACL",
      rolename: "found-test",
      acltype: "publishClientSend",
      topic,
      allow: true,
    })),
    { command: "createClient", username: "found-publisher", password: "found-publisher-pw" },
    { command: "addClientRole", username: "found-publisher", rolename: "found-test" },
  ]);
  pub = await connectMqtt(inject("mqttUrl"), {
    clientId: `${run}-pub`,
    username: "found-publisher",
    password: "found-publisher-pw",
  });
});
afterEach(async () => {
  for (const topic of retained) await pub.publishAsync(topic, "", { retain: true, qos: 1 });
  retained.clear();
  t.app.external.ingest = ingest;
  vi.restoreAllMocks();
});
afterAll(async () => {
  await pub?.endAsync();
  if (t) t.app.external.ingest = null;
  await ingest?.stop();
  await t?.close();
  await cam?.close();
});

const found = async () => ((await ok("GET", "/api/cameras/found")) as CamerasFoundView).cameras;
const keep = async (topic: string, payload: string | Buffer | object) => {
  retained.add(topic);
  const body = typeof payload === "string" || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload);
  await pub.publishAsync(topic, body, { retain: true, qos: 1 });
};
const configTopic = (id: string) => `homeassistant/image/${run}-${id}/config`;
const urlTopic = (id: string) => `exttest/${run}/${id}/url`;
/** A camera as docs/cameras.md has it announce itself. */
const announce = async (id: string, url: string, config: object = {}) => {
  await keep(urlTopic(id), url);
  await keep(configTopic(id), { name: id, url_topic: urlTopic(id), ...config });
};

describe("found cameras", () => {
  it("lists a retained camera with its name and address, and opens neither", async () => {
    await announce("tent", `${cam.origin}/frame.jpg?src=tent#x`, { name: "Tent camera" });
    await announce("named", "http://camera.invalid/frame.jpg", { name: "By name" });
    expect(await found()).toEqual([
      { name: "By name", url: "http://camera.invalid/frame.jpg" },
      { name: "Tent camera", url: `${cam.origin}/frame.jpg?src=tent` },
    ]);
    expect(cam.asked).toEqual([]);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("reads Home Assistant's short keys, `~`, the node id form and the device's name", async () => {
    await keep(urlTopic("short"), "http://192.168.1.61/a.jpg");
    await keep(`homeassistant/image/${run}/short/config`, {
      "~": `exttest/${run}/short`,
      url_t: "~/url",
      dev: { name: "Shelf\u0007 camera" },
    });
    retained.add(`homeassistant/image/${run}/short/config`);
    await announce("long", "http://192.168.1.62/b.jpg", { name: null, device: { name: "x".repeat(200) } });
    expect(await found()).toEqual([
      { name: "Shelf camera", url: "http://192.168.1.61/a.jpg" },
      { name: "x".repeat(80), url: "http://192.168.1.62/b.jpg" },
    ]);
  });

  it("takes a camera announced while it listens, not one that came before without retain or comes after", async () => {
    await pub.publishAsync(configTopic("early"), JSON.stringify({ name: "Early", url_topic: urlTopic("early") }));
    await keep(urlTopic("early"), "http://192.168.1.63/early.jpg");
    await keep(urlTopic("live"), "http://192.168.1.64/live.jpg");
    const pending = found();
    await new Promise((r) => setTimeout(r, 400));
    await pub.publishAsync(configTopic("live"), JSON.stringify({ name: "Live", url_topic: urlTopic("live") }));
    expect(await pending).toEqual([{ name: "Live", url: "http://192.168.1.64/live.jpg" }]);
    expect(await found()).toEqual([]);
  });

  it("leaves out what it can't or mustn't use", async () => {
    await keep(configTopic("garbage"), "{not json");
    await keep(configTopic("list"), "[1,2]");
    await keep(configTopic("bytes"), { name: "Bytes", image_topic: urlTopic("bytes") });
    await announce("template", "http://192.168.1.70/a.jpg", { url_template: "{{ value_json.url }}" });
    await announce("big-config", "http://192.168.1.71/a.jpg", { pad: "x".repeat(17 * 1024) });
    await announce("big-url", `http://192.168.1.72/${"a".repeat(3000)}`);
    await announce("login", "http://viewer:secret@192.168.1.73/a.jpg");
    await announce("public", "http://8.8.8.8/a.jpg");
    await announce("loopback6", "http://[::1]/a.jpg");
    await announce("link-local", "http://169.254.169.254/a.jpg");
    await announce("ftp", "ftp://192.168.1.74/a.jpg");
    await announce("text", "hello");
    await keep(configTopic("no-address"), { name: "No address", url_topic: urlTopic("nothing") });
    for (const [i, bad] of [
      "rhizel/x/url",
      "exttest/+/url",
      "exttest/#",
      "$SYS/url",
      "/x",
      "a\u0001b",
      "a\u007fb",
      "a\uffffb",
    ].entries())
      await keep(configTopic(`topic-${i}`), { name: bad, url_topic: bad });
    await announce("good", "http://192.168.1.75/a.jpg", { name: "Good" });
    expect(await found()).toEqual([{ name: "Good", url: "http://192.168.1.75/a.jpg" }]);
  });

  it("lists one address once, and none that is connected already", async () => {
    const taken = `${cam.origin}/taken.jpg`;
    await ok(
      "POST",
      "/api/cameras",
      {
        location_id: await room(),
        name: "Shelf camera",
        power: "none",
        connection: { url: taken, login: { kind: "none" } },
      },
      201,
    );
    await announce("taken", taken);
    await announce("twin-a", "http://192.168.1.76/a.jpg", { name: "Twin A" });
    await announce("twin-b", "http://192.168.1.76/a.jpg", { name: "Twin B" });
    expect(await found()).toEqual([{ name: "Twin A", url: "http://192.168.1.76/a.jpg" }]);
  });

  it(`lists at most ${CAMERAS_FOUND_MAX}, and shares one listen between those who ask together`, async () => {
    for (let i = 1; i <= CAMERAS_FOUND_MAX + 1; i++) await announce(`n${i}`, `http://192.168.1.${i}/a.jpg`);
    const aside = vi.spyOn(ingest, "aside");
    const started = Date.now();
    const [a, b] = await Promise.all([found(), found()]);
    expect(Date.now() - started).toBeLessThan(2500);
    expect(a).toHaveLength(CAMERAS_FOUND_MAX);
    expect(a.map((c) => c.name)).not.toContain(`n${CAMERAS_FOUND_MAX + 1}`);
    expect(b).toEqual(a);
    expect(aside).toHaveBeenCalledTimes(1);
  });

  it("answers an empty list without a broker or when listening fails", async () => {
    await announce("there", "http://192.168.1.77/a.jpg");
    t.app.external.ingest = null;
    expect(await found()).toEqual([]);
    t.app.external.ingest = ingest;
    vi.spyOn(ingest, "aside").mockRejectedValue(new Error("refused"));
    expect(await found()).toEqual([]);
  });
});
