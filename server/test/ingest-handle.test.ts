import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { entity, node, nodeConfig, nodeEvent } from "../src/db/schema.js";
import { type BusEvent, EventBus } from "../src/events/bus.js";
import { handleMessage, type IngestContext } from "../src/ingest/handle.js";
import { SampleWriter } from "../src/ingest/writer.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
let ctx: IngestContext;
let now = new Date("2026-11-25T12:00:00Z");
const busEvents: BusEvent[] = [];
beforeAll(async () => {
  t = await makeTestApp();
  const bus = new EventBus();
  bus.on((e) => busEvents.push(e));
  ctx = {
    bus,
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

  it("a node without a clock yet (a time before 2024) or one ahead of now is stamped with the time it arrived", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/e/ec/state`, { val: 1.4, ts: 1000 });
    await send(`rhizel/${nid}/e/ph/state`, { val: 6, ts: ts("2026-11-25T12:30:00Z") });
    expect(new Date((await samples(nid, "ec"))[0]!.time).toISOString()).toBe(now.toISOString());
    expect(new Date((await samples(nid, "ph"))[0]!.time).toISOString()).toBe(now.toISOString());
  });

  it("readings a battery node kept for more than a day land at their own time, and a re-send is kept once", async () => {
    const nid = id("pot");
    await send(`rhizel/${nid}/meta`, potMeta(nid));
    const old = { val: 41, ts: ts("2026-11-23T09:00:00Z") };
    await send(`rhizel/${nid}/e/soil_moisture/state`, old);
    await send(`rhizel/${nid}/e/soil_moisture/state`, old);
    const rows = await samples(nid, "soil_moisture");
    expect(rows).toHaveLength(1);
    expect(new Date(rows[0]!.time).toISOString()).toBe("2026-11-23T09:00:00.000Z");
  });

  it("a retained reading replayed at connect keeps its own time; without a usable time it's dropped", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    // A node that's been gone three days: its last pH comes back on every reconnect.
    const stale = { val: 6.9, ts: ts("2026-11-22T12:00:00Z") };
    await send(`rhizel/${nid}/e/ph/state`, stale, true);
    await send(`rhizel/${nid}/e/ph/state`, stale, true);
    await send(`rhizel/${nid}/e/ec/state`, { val: 1.4 }, true);
    const ph = await samples(nid, "ph");
    expect(ph).toHaveLength(1);
    expect(new Date(ph[0]!.time).toISOString()).toBe("2026-11-22T12:00:00.000Z");
    expect(await samples(nid, "ec")).toHaveLength(0);
  });

  it("a fault with no value keeps its quality", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/e/water_temp/state`, { val: null, q: "fault" });
    expect((await samples(nid, "water_temp"))[0]).toMatchObject({ value: null, quality: "fault" });
  });

  it("last seen is written at most every 10 s per node (a chatty node doesn't cost a write per message)", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    const t0 = now;
    await send(`rhizel/${nid}/e/ph/state`, { val: 6 });
    now = new Date(t0.getTime() + 5000);
    await send(`rhizel/${nid}/e/ph/state`, { val: 6.1 });
    expect((await row(nid)).lastSeenAt?.toISOString()).toBe(t0.toISOString());
    now = new Date(t0.getTime() + 11_000);
    await send(`rhizel/${nid}/e/ph/state`, { val: 6.2 });
    expect((await row(nid)).lastSeenAt?.toISOString()).toBe(now.toISOString());
    now = t0;
  });

  it("an LWT replayed at connect keeps when the node really went offline", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/status`, "offline");
    const since = (await row(nid)).connAt?.toISOString();
    now = new Date(now.getTime() + 3 * 86_400_000);
    await send(`rhizel/${nid}/status`, "offline", true);
    expect((await row(nid)).connAt?.toISOString()).toBe(since);
    now = new Date("2026-11-25T12:00:00Z");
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
  it("a change of connection goes on the event bus", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/status`, "online");
    busEvents.length = 0;
    await send(`rhizel/${nid}/status`, "offline");
    await send(`rhizel/${nid}/status`, "offline");
    expect(busEvents.filter((e) => e.type === "node")).toEqual([
      { type: "node", nodeId: nid, conn: "offline", at: now },
    ]);
  });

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

  it("a retained status replayed at connect is the broker's latest: applied, but makes no event", async () => {
    const nid = id();
    await send(`rhizel/${nid}/meta`, unitMeta(nid));
    await send(`rhizel/${nid}/status`, "online");
    // The node dropped (its LWT) while the server was restarting: the replay says so.
    await send(`rhizel/${nid}/status`, "offline", true);
    expect((await row(nid)).conn).toBe("offline");
    expect(await events(nid)).toEqual(["came_online"]);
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
