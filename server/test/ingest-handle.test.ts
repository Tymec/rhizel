import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { entity, node, nodeConfig, nodeEvent } from "../src/db/schema.js";
import { handleMessage, type IngestContext } from "../src/ingest/handle.js";
import { SampleWriter } from "../src/ingest/writer.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
let ctx: IngestContext;
const now = new Date("2026-11-25T12:00:00Z");
beforeAll(async () => {
  t = await makeTestApp();
  ctx = {
    db: t.db,
    writer: new SampleWriter(t.db, { flushMs: 60_000 }),
    now: () => now,
    log: { warn() {}, debug() {} },
  };
});
afterAll(async () => {
  await ctx.writer.close();
  await t.close();
});

const id = (role = "unit") => nodeId(role, 0xf00000);
const send = (topic: string, payload: unknown, retained = false) =>
  handleMessage(ctx, topic, Buffer.from(typeof payload === "string" ? payload : JSON.stringify(payload)), retained);
const row = async (nid: string) => (await t.db.select().from(node).where(eq(node.id, nid)))[0]!;
const samples = async (nid: string, entityId: string) => {
  await ctx.writer.flush();
  return (await t.db.execute(
    sql`SELECT time, value, quality, data FROM sample WHERE node_id = ${nid} AND entity_id = ${entityId} ORDER BY time`,
  )) as unknown as { time: string; value: number | null; quality: string; data: Record<string, unknown> | null }[];
};
const events = async (nid: string) =>
  (await t.db.select().from(nodeEvent).where(eq(nodeEvent.nodeId, nid)).orderBy(nodeEvent.time)).map((e) => e.type);
const ts = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

describe("meta", () => {
  it("an unknown node describing itself becomes a waiting node with its sensors", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid), true);
    expect(await row(nid)).toMatchObject({ status: "waiting", credential: "outside", role: "unit" });
    const ents = await t.db.select().from(entity).where(eq(entity.nodeId, nid));
    expect(ents.map((e) => e.entityId).sort()).toEqual(["ec", "level_critical", "level_low", "ph", "water_temp"]);
  });

  it("a sensor it stops listing is marked gone, its history kept; it comes back when listed again", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/e/ph/state`, { val: 6.1, ts: ts("2026-11-25T11:00:00Z") });
    const without = unitMeta(nid);
    without.entities = without.entities.filter((e) => e.id !== "ph");
    await send(`rhizel/${nid}/meta`, without);
    const [ph] = await t.db
      .select()
      .from(entity)
      .where(and(eq(entity.nodeId, nid), eq(entity.entityId, "ph")));
    expect(ph?.goneAt).not.toBeNull();
    expect(await samples(nid, "ph")).toHaveLength(1);
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    const [back] = await t.db
      .select()
      .from(entity)
      .where(and(eq(entity.nodeId, nid), eq(entity.entityId, "ph")));
    expect(back?.goneAt).toBeNull();
  });

  it("a meta whose id isn't its topic's is a bad message", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/meta`, unitMeta(id()));
    expect((await row(nid)).badCount).toBe(1);
    expect((await row(nid)).badLast?.error).toContain("doesn't match");
  });
});

describe("state", () => {
  it("stores the value at the node's time, booleans as 1 / 0, battery volts in data", async () => {
    const nid = id("pot");
    await send(`rhizel/${nid}/meta`, potMeta(nid));
    await send(`rhizel/${nid}/e/battery/state`, { val: 82, volts: 3.91, q: "ok", ts: ts("2026-11-25T11:30:00Z") });
    await send(`rhizel/${nid}/e/level_min/state`, { val: true });
    const b = await samples(nid, "battery");
    expect(b).toHaveLength(1);
    expect(new Date(b[0]!.time).toISOString()).toBe("2026-11-25T11:30:00.000Z");
    expect(b[0]).toMatchObject({ value: 82, quality: "ok", data: { volts: 3.91 } });
    const l = await samples(nid, "level_min");
    expect(l[0]).toMatchObject({ value: 1 });
    expect(new Date(l[0]!.time).toISOString()).toBe(now.toISOString());
  });

  it("the same reading sent twice (a battery node re-sending buffered values) is kept once", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    const msg = { val: 6.2, q: "ok", ts: ts("2026-11-25T10:00:00Z") };
    await send(`rhizel/${nid}/e/ph/state`, msg);
    await send(`rhizel/${nid}/e/ph/state`, msg);
    expect(await samples(nid, "ph")).toHaveLength(1);
  });

  it("a time more than a day off is replaced by the time it arrived", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/e/ec/state`, { val: 1.4, ts: 1000 });
    const [s] = await samples(nid, "ec");
    expect(new Date(s!.time).toISOString()).toBe(now.toISOString());
  });

  it("a fault with no value keeps its quality", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/e/water_temp/state`, { val: null, q: "fault" });
    expect((await samples(nid, "water_temp"))[0]).toMatchObject({ value: null, quality: "fault" });
  });

  it("moves last seen on live messages, not on retained ones replayed at connect", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid), true);
    expect((await row(nid)).lastSeenAt).toBeNull();
    await send(`rhizel/${nid}/e/ph/state`, { val: 6 });
    expect((await row(nid)).lastSeenAt?.toISOString()).toBe(now.toISOString());
  });
});

describe("bad messages", () => {
  it("count and keep the last error, never throw", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/e/ph/state`, { val: "x" });
    await send(`rhizel/${nid}/e/ph/state`, "x".repeat(27_000));
    const r = await row(nid);
    expect(r.badCount).toBe(2);
    expect(r.badLast).toMatchObject({ topic: `rhizel/${nid}/e/ph/state` });
    expect(r.badLast?.error).toContain("too large");
  });

  it("from an unknown node, or on a topic the protocol doesn't have, are dropped", async () => {
    await send("rhizel/rz-unit-eeeee1/e/ph/state", { val: 6 });
    await send("rhizel/nonsense", "x");
    expect(await t.db.select().from(node).where(eq(node.id, "rz-unit-eeeee1"))).toHaveLength(0);
  });
});

describe("status", () => {
  it("sleeping battery nodes: asleep with their next wake; came online / went offline only on a change", async () => {
    const nid = id("pot");
    await send(`rhizel/${nid}/meta`, potMeta(nid));
    await send(`rhizel/${nid}/status`, "online");
    await send(`rhizel/${nid}/status`, {
      state: "asleep",
      ts: ts("2026-11-25T12:00:00Z"),
      next_wake: ts("2026-11-25T15:00:00Z"),
    });
    const r = await row(nid);
    expect(r.conn).toBe("asleep");
    expect(r.nextWakeAt?.toISOString()).toBe("2026-11-25T15:00:00.000Z");
    await send(`rhizel/${nid}/status`, "offline");
    await send(`rhizel/${nid}/status`, "offline");
    expect(await events(nid)).toEqual(["came_online", "went_offline"]);
  });

  it("a retained status replayed at connect doesn't overwrite what the server already knows", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/status`, "offline");
    await send(`rhizel/${nid}/status`, "online", true);
    expect((await row(nid)).conn).toBe("offline");
    // A node the server has never seen online takes the retained status.
    const fresh = id();
    await send(`rhizel/${fresh}/meta`, unitMeta(fresh), true);
    await send(`rhizel/${fresh}/status`, "online", true);
    expect((await row(fresh)).conn).toBe("online");
    expect(await events(fresh)).toEqual([]);
  });

  it("messages from a removed node are ignored", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await t.db.update(node).set({ status: "removed" }).where(eq(node.id, nid));
    await send(`rhizel/${nid}/status`, "online");
    await send(`rhizel/${nid}/e/ph/state`, { val: 6 });
    expect((await row(nid)).conn).toBe("unknown");
    expect(await samples(nid, "ph")).toHaveLength(0);
  });
});

describe("events and config", () => {
  it("node events are stored; a config rejection keeps its reasons", async () => {
    const nid = id("pot");
    await send(`rhizel/${nid}/meta`, potMeta(nid));
    await t.db.insert(nodeConfig).values({ nodeId: nid, rev: 100, desired: { rev: 100 }, desiredAt: now });
    await send(`rhizel/${nid}/event`, { type: "boot", ts: ts("2026-11-25T11:59:00Z") });
    await send(`rhizel/${nid}/event`, { type: "config_rejected", data: { rev: 100, reasons: ["out_of_range"] } });
    expect(await events(nid)).toEqual(["boot", "config_rejected"]);
    const [c] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nid));
    expect(c?.rejected).toEqual(["out_of_range"]);
  });

  it("config/reported with the current rev marks it applied", async () => {
    const nid = id("pot");
    await send(`rhizel/${nid}/meta`, potMeta(nid));
    await t.db.insert(nodeConfig).values({ nodeId: nid, rev: 200, desired: { rev: 200 }, desiredAt: now });
    await send(`rhizel/${nid}/config/reported`, { rev: 200, intervals: { report_s: 3600 } });
    const [c] = await t.db.select().from(nodeConfig).where(eq(nodeConfig.nodeId, nid));
    expect(c).toMatchObject({ reportedRev: 200, rejected: null });
    expect(await events(nid)).toEqual(["config_applied"]);
  });
});
