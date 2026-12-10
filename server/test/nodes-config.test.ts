import { topic } from "@rhizel/protocol";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nodeConfig, nodeEvent } from "../src/db/schema.js";
import { handleMessage } from "../src/ingest/handle.js";
import { SampleWriter } from "../src/ingest/writer.js";
import { syncConfigs } from "../src/nodes/config.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
/** Retained config/desired messages the broker holds, by node. */
const desired = new Map<string, Record<string, unknown>>();
beforeAll(async () => {
  t = await makeTestApp({ nodes: true });
  const c = t.app.nodes!.client;
  c.on("message", (tp, p) => {
    const m = /^rhizel\/([^/]+)\/config\/desired$/.exec(tp);
    if (m) desired.set(m[1]!, p.length ? JSON.parse(p.toString()) : {});
  });
  await c.subscribeAsync("rhizel/+/config/desired", { qos: 1 });
});
afterAll(async () => t?.close());

const id = (role = "pot") => nodeId(role, 0xa10000);
const until = async (check: () => boolean, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end && !check(); ) await new Promise((r) => setTimeout(r, 50));
  return check();
};
const potNode = async () => {
  const nid = id();
  await h.ok("POST", "/api/nodes", { id: nid }, 201);
  await seedMeta(t, potMeta(nid));
  return nid;
};

describe("config to nodes", () => {
  it("adding a node sends its first config: the timezone as a POSIX string", async () => {
    const sentAfter = Math.floor(Date.now() / 1000);
    const nid = await potNode();
    expect(await until(() => desired.has(nid))).toBe(true);
    expect(desired.get(nid)).toMatchObject({ tz: "UTC0" });
    // The rev is the unix time it was made (a node keeps the newest): made while the node was being added. One more
    // than that if a second config went out within the same second.
    expect(desired.get(nid)!.rev).toBeGreaterThanOrEqual(sentAfter);
    expect(desired.get(nid)!.rev).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 1);
  });

  it("a new wake interval is sent retained and waits for the node to apply it", async () => {
    const nid = await potNode();
    const view = await h.ok("PATCH", `/api/nodes/${nid}`, { report_s: 3600 });
    expect(view.report_s).toBe(3600);
    expect(view.config).toMatchObject({ pending: true });
    expect(await until(() => (desired.get(nid)?.intervals as { report_s?: number })?.report_s === 3600)).toBe(true);
    const rev = desired.get(nid)!.rev as number;
    // The node wakes, applies it and echoes it.
    await handleMessage(
      { db: t.db, writer: new SampleWriter(t.db), now: () => new Date(), log: { warn() {}, debug() {} } },
      topic.configReported(nid),
      Buffer.from(JSON.stringify({ rev, intervals: { report_s: 3600 } })),
      false,
    );
    const after = await h.ok("GET", `/api/nodes/${nid}`);
    expect(after.config).toMatchObject({ pending: false, reported_rev: rev });
    expect(after.events.map((e: { type: string }) => e.type)).toContain("config_applied");
  });

  it("a node's events name the sensor they came from", async () => {
    const nid = await potNode();
    await t.db
      .insert(nodeEvent)
      .values({ time: new Date(), nodeId: nid, type: "leak_detected", entityId: "leak_tray_2" });
    const view = await h.ok("GET", `/api/nodes/${nid}`);
    expect(view.events.find((e: { type: string }) => e.type === "leak_detected")).toMatchObject({
      entity_id: "leak_tray_2",
    });
  });

  it("two changes in one second still get a newer rev", async () => {
    const nid = await potNode();
    await h.ok("PATCH", `/api/nodes/${nid}`, { report_s: 900 });
    const [a] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nid));
    await h.ok("PATCH", `/api/nodes/${nid}`, { report_s: 1800 });
    const [b] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nid));
    expect(b!.rev).toBeGreaterThan(a!.rev);
  });

  it("only battery nodes sleep", async () => {
    const nid = nodeId("unit", 0xa20000);
    await h.ok("POST", "/api/nodes", { id: nid }, 201);
    await seedMeta(t, unitMeta(nid));
    const res = await h.api("PATCH", `/api/nodes/${nid}`, { report_s: 3600 });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("Only battery nodes sleep");
  });

  it("a rename is sent to the node too", async () => {
    const nid = await potNode();
    await h.ok("PATCH", `/api/nodes/${nid}`, { name: "Monstera pot" });
    expect(await until(() => desired.get(nid)?.name === "Monstera pot")).toBe(true);
  });

  it("changing the timezone in Settings sends every node its new config", async () => {
    const a = await potNode();
    const b = await potNode();
    await h.ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
    const tz = "<+01>-1<+02>,M3.5.0,M10.5.0/3";
    expect(await until(() => desired.get(a)?.tz === tz && desired.get(b)?.tz === tz)).toBe(true);
    await h.ok("PATCH", "/api/settings", { timezone: "UTC" });
  });

  it("when the broker connects (or comes back), configs made while it was away reach the nodes", async () => {
    const nid = await potNode();
    const [before] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nid));
    // The timezone changed (to Tokyo) while the broker was down: the stored config still has UTC.
    desired.delete(nid);
    await syncConfigs(t.db, t.app.nodes!, "Asia/Tokyo");
    expect(await until(() => desired.get(nid)?.tz === "<+09>-9")).toBe(true);
    expect(desired.get(nid)!.rev as number).toBeGreaterThan(before!.rev);
    // Nothing changed since: the same config again, at the same rev (a broker that lost its retained messages).
    const [now] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nid));
    desired.delete(nid);
    await syncConfigs(t.db, t.app.nodes!, "Asia/Tokyo");
    expect(await until(() => desired.get(nid)?.rev === now!.rev)).toBe(true);
  });

  it("a new password sends the node its config again (a fresh broker has none retained)", async () => {
    const nid = await potNode();
    expect(await until(() => desired.has(nid))).toBe(true);
    desired.delete(nid);
    await h.ok("POST", `/api/nodes/${nid}/password`);
    expect(await until(() => desired.has(nid))).toBe(true);
  });
});
