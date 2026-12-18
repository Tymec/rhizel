import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { type BusEvent, EventBus } from "../src/events/bus.js";
import { type Ingest, startIngest } from "../src/ingest/client.js";
import { connectMqtt } from "../src/ingest/mqtt.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { unitMeta } from "./nodeHelpers.js";

let t: TestApp;
let ingest: Ingest;
const seen: BusEvent[] = [];
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  const bus = new EventBus();
  bus.on((e) => seen.push(e));
  ingest = await startIngest(t.db, t.app.nodes!, { warn() {}, debug() {} }, bus);
});
afterAll(async () => {
  await ingest?.stop();
  await t?.close();
});

const NID = "rz-unit-f1f1f1";
const until = async (check: () => Promise<boolean>, ms = 5000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100)))
    if (await check()) return true;
  return false;
};

describe("ingest through the broker", () => {
  it("a node with its login publishes meta and a reading; the server stores both", async () => {
    const { password } = await h.ok("POST", "/api/nodes", { id: NID }, 201);
    const node = await connectMqtt(inject("mqttUrl"), { clientId: NID, username: NID, password });
    await node.publishAsync(`rhizel/${NID}/meta`, JSON.stringify(unitMeta(NID)), { qos: 1, retain: true });
    await node.publishAsync(`rhizel/${NID}/status`, "online", { qos: 1, retain: true });
    await node.publishAsync(`rhizel/${NID}/e/ph/state`, JSON.stringify({ val: 6.05, q: "ok" }), { qos: 0 });
    const stored = await until(async () => {
      const [r] = (await t.db.execute(
        sql`SELECT count(*)::int AS n FROM sample WHERE node_id = ${NID} AND entity_id = 'ph'`,
      )) as unknown as { n: number }[];
      return (r?.n ?? 0) > 0;
    });
    expect(stored).toBe(true);
    expect(await until(async () => seen.some((e) => e.type === "sample" && e.row.nodeId === NID))).toBe(true);
    expect(seen.find((e) => e.type === "sample" && e.row.nodeId === NID)).toMatchObject({
      row: { entityId: "ph", value: 6.05, quality: "ok" },
    });
    expect(seen.some((e) => e.type === "node" && e.nodeId === NID && e.conn === "online")).toBe(true);
    const view = await h.ok("GET", `/api/nodes/${NID}`);
    expect(view.liveness).toBe("online");
    expect(view.entities.find((e: { id: string }) => e.id === "ph")).toMatchObject({ value: 6.05 });
    await node.endAsync();
  });

  it("reports connected, then down when the broker connection drops, and the app keeps answering", async () => {
    expect(ingest.status()).toBe("connected");
    expect((await t.app.inject({ method: "GET", url: "/api/health" })).json()).toMatchObject({
      ok: true,
      mqtt: "connected",
    });
    t.app.nodes!.client.end(true);
    expect(await until(async () => ingest.status() === "down")).toBe(true);
    expect(await until(async () => seen.some((e) => e.type === "broker" && !e.up))).toBe(true);
    const health = await t.app.inject({ method: "GET", url: "/api/health" });
    expect(health.statusCode).toBe(200);
    // The external connection is its own field (MQ); this test app doesn't start it.
    expect(health.json()).toMatchObject({ ok: true, mqtt: "down" });
  });
});
