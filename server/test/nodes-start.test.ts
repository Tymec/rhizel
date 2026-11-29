import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { type BusEvent, EventBus } from "../src/events/bus.js";
import { serverClientId, startNodes } from "../src/nodes/start.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, seedMeta } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
const log = { warn() {}, debug() {}, info() {} };
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => t?.close());

describe("starting the broker connection", () => {
  it("uses a client id of this Rhizel's own, so two Rhizels sharing a broker don't push each other off", () => {
    expect(serverClientId("1234abcd-ffff-4fff-8fff-ffffffffffff")).toBe("rhizel-server-1234abcd");
  });

  it("a broker it can't reach is reported down, so the sensor check can raise broker_down", async () => {
    const bus = new EventBus();
    const seen: BusEvent[] = [];
    bus.on((e) => seen.push(e));
    const mqtt = { url: "mqtt://127.0.0.1:9", adminPassword: "x", nodeHost: null, nodePort: 1883 };
    await expect(startNodes({ db: t.db, config: { ...t.app.config, mqtt }, log, bus })).rejects.toThrow();
    expect(seen).toContainEqual(expect.objectContaining({ type: "broker", up: false }));
  });

  it("connects, takes in messages, resends configs, and again after a reconnect", async () => {
    const nid = nodeId("pot", 0xf10000);
    await seedMeta(t, potMeta(nid));
    const mqtt = { url: inject("mqttUrl"), adminPassword: inject("mqttAdminPassword"), nodeHost: null, nodePort: 1883 };
    const up = await startNodes({ db: t.db, config: { ...t.app.config, mqtt }, log });
    try {
      const rt = up.runtime;
      const got: string[] = [];
      rt.client.on("message", (tp) => tp.endsWith(`${nid}/config/desired`) && got.push(tp));
      await rt.client.subscribeAsync(`rhizel/${nid}/config/desired`, { qos: 1 });
      const until = async () => {
        for (let i = 0; i < 40 && got.length === 0; i++) await new Promise((r) => setTimeout(r, 50));
        return got.length;
      };
      expect(await until()).toBeGreaterThan(0);
      got.length = 0;
      rt.client.emit("connect", {} as never);
      expect(await until()).toBeGreaterThan(0);
      expect(up.ingest.status()).toBe("connected");
      expect(rt.client.options.clientId).toMatch(/^rhizel-server-[0-9a-f]{8}$/);
    } finally {
      await up.stop();
    }
  });
});
void h;
