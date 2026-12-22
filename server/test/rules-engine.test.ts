import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { activity, alert, node, nodeEvent, reservoir, site, system } from "../src/db/schema.js";
import { EventBus } from "../src/events/bus.js";
import { watchedKinds } from "../src/nodes/watch.js";
import type { AlertChange, AlertRow } from "../src/rules/alerts.js";
import { alertView } from "../src/rules/alerts.js";
import { RulesEngine } from "../src/rules/engine.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
let bus: EventBus;
let engine: RulesEngine;
let clock = new Date();
const sent: { alert: AlertRow; change: AlertChange }[] = [];
let failNotify = false;

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
  bus = new EventBus();
  engine = new RulesEngine({
    db: t.db,
    config: t.app.config,
    bus,
    log: { warn() {}, debug() {} },
    notify: async (a, change) => {
      sent.push({ alert: a, change });
      if (failNotify) throw new Error("push down");
    },
    now: () => clock,
  });
  engine.start();
});
afterAll(async () => {
  engine?.stop();
  await t?.close();
});
beforeEach(() => {
  sent.length = 0;
  failNotify = false;
});

const T0 = Date.now() - 6 * 3600_000;
const at = (min: number) => new Date(T0 + min * 60_000);

async function attach(kind: "unit" | "pot", systemId?: string) {
  const nid = nodeId(kind, kind === "unit" ? 0xe10000 : 0xe20000);
  await seedMeta(t, kind === "unit" ? unitMeta(nid) : potMeta(nid));
  const sys = systemId ? { id: systemId } : await h.tote(await h.room(), { name: `Tote ${nid.slice(-4)}` });
  await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: sys.id });
  await t.db.update(node).set({ conn: "online" }).where(eq(node.id, nid));
  return { nid, sys: sys as { id: string; sites?: { id: string }[] } };
}

/** A stored value at minute `min`, handled as ingest hands it over. */
async function feed(nid: string, entityId: string, value: number, min: number, quality = "ok") {
  clock = at(min);
  const row = { time: at(min), nodeId: nid, entityId, value, quality, data: null };
  await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
    VALUES (${row.time.toISOString()}::timestamptz, ${nid}, ${entityId}, ${value}, ${quality}) ON CONFLICT DO NOTHING`);
  bus.emit({ type: "sample", row });
  await engine.idle();
}
const sweep = async (min: number) => {
  clock = at(min);
  await engine.sweep(clock);
};
const openAlerts = (scopeId: string) =>
  t.db
    .select()
    .from(alert)
    .where(and(eq(alert.scopeId, scopeId), isNull(alert.closedAt)));
/** What was sent about one reservoir: the sweep checks every system the tests before left behind too. */
const changesOf = (scopeId: string) => sent.filter((s) => s.alert.scopeId === scopeId).map((s) => s.change);
const reservoirOf = async (systemId: string) =>
  (await t.db.select().from(reservoir).where(eq(reservoir.systemId, systemId)))[0]!.id;

describe("water temperature", () => {
  it("opens a warning only after 10 minutes out, raises, lowers and closes with hysteresis", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    for (const m of [0, 3, 6, 9]) await feed(nid, "water_temp", 24.5, m);
    expect(await openAlerts(res)).toHaveLength(0);
    await feed(nid, "water_temp", 24.5, 10);
    let [a] = await openAlerts(res);
    expect(a).toMatchObject({
      scopeType: "reservoir",
      kind: "out_of_range",
      metric: "water_c",
      severity: "warning",
      limit: 24,
    });
    expect(sent.map((s) => s.change)).toEqual(["opened"]);

    for (const m of [11, 15, 20]) await feed(nid, "water_temp", 26.5, m);
    expect((await openAlerts(res))[0]!.severity).toBe("warning");
    await feed(nid, "water_temp", 26.5, 21);
    [a] = await openAlerts(res);
    expect(a).toMatchObject({ severity: "critical", limit: 26 });
    await feed(nid, "water_temp", 25.0, 22);
    expect((await openAlerts(res))[0]!.severity).toBe("warning");
    // width 15–24 → margin 0.45: back only below 23.55
    await feed(nid, "water_temp", 23.6, 23);
    expect(await openAlerts(res)).toHaveLength(1);
    await feed(nid, "water_temp", 23.5, 24);
    expect(await openAlerts(res)).toHaveLength(0);
    expect(sent.map((s) => s.change)).toEqual(["opened", "raised", "lowered", "closed"]);

    const acts = await t.db
      .select()
      .from(activity)
      .where(sql`${activity.action} LIKE 'alert.%' AND ${activity.targetId} = ${sys.id}`)
      .orderBy(activity.time);
    expect(acts.map((x) => x.action)).toEqual(["alert.open", "alert.raise", "alert.lower", "alert.close"]);
    expect(new Set(acts.map((x) => x.actorLabel))).toEqual(new Set(["Sensor check"]));
    expect(acts[0]!.reason).toMatchObject({ value: 24.5, limit: 24, out_for_min: 10 });
  });

  it("ignores values that aren't ok", async () => {
    const { nid, sys } = await attach("unit");
    for (const m of [0, 5, 11]) await feed(nid, "water_temp", 30, m, "uncalibrated");
    expect(await openAlerts(await reservoirOf(sys.id))).toHaveLength(0);
  });

  it("a notification that fails doesn't stop the alert", async () => {
    const { nid, sys } = await attach("unit");
    failNotify = true;
    await feed(nid, "water_temp", 27, 0);
    await feed(nid, "water_temp", 27, 10);
    expect(await openAlerts(await reservoirOf(sys.id))).toHaveLength(1);
  });
});

describe("pH and EC", () => {
  it("off target is a task's job; only a critical band the grower set opens an alert", async () => {
    const { nid, sys } = await attach("unit");
    await h.plant({ type: "site", id: sys.sites![0]!.id });
    const res = await reservoirOf(sys.id);
    await feed(nid, "ph", 7.0, 0);
    await feed(nid, "ph", 7.0, 10);
    expect(await openAlerts(res)).toHaveLength(0);
    await h.ok("PUT", `/api/systems/${sys.id}/targets`, { ph: { min: 5.8, max: 6.3, crit_max: 6.8 } });
    await sweep(10);
    await feed(nid, "ph", 7.0, 11);
    await feed(nid, "ph", 7.0, 21);
    expect(await openAlerts(res)).toEqual([
      expect.objectContaining({ metric: "ph", severity: "critical", limit: 6.8 }),
    ]);
  });
});

describe("levels", () => {
  it("a critical level opens an urgent alert at once and closes 2 minutes after it's gone", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    // true = water above the mark (03 §2): false is the alarm.
    await feed(nid, "level_critical", 0, 0);
    expect(await openAlerts(res)).toEqual([expect.objectContaining({ kind: "level_critical", severity: "critical" })]);
    await feed(nid, "level_critical", 1, 3);
    // Water back above the mark has to stay there 2 minutes (a float bounces).
    expect(await openAlerts(res)).toHaveLength(1);
    await sweep(5.1);
    expect(await openAlerts(res)).toHaveLength(0);
  });

  it("a low level opens an urgent alert after 10 minutes and closes 2 minutes after it's gone", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    await feed(nid, "level_low", 0, 0);
    await feed(nid, "level_low", 0, 9);
    expect(await openAlerts(res)).toHaveLength(0);
    await feed(nid, "level_low", 0, 10);
    expect(await openAlerts(res)).toEqual([expect.objectContaining({ kind: "level_low", severity: "critical" })]);
    await feed(nid, "level_low", 1, 11);
    // A bounce neither closes it nor opens a second one.
    await feed(nid, "level_low", 0, 12);
    await feed(nid, "level_low", 1, 13);
    expect(await openAlerts(res)).toHaveLength(1);
    await sweep(15.1);
    expect(await openAlerts(res)).toHaveLength(0);
    expect(changesOf(res)).toEqual(["opened", "closed"]);
  });

  it("a low level that isn't ok quality says nothing about the water", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    await feed(nid, "level_low", 0, 0);
    await feed(nid, "level_low", 0, 10);
    await feed(nid, "level_low", 1, 11, "fault");
    await sweep(20);
    expect(await openAlerts(res)).toHaveLength(1);
  });

  it("a shared reservoir has one low-level alert that shows on both systems", async () => {
    const r = await h.room();
    const a = await h.tote(r, { name: "Rack tote" });
    const b = await h.tote(r, { name: "Second tote" });
    const res = await reservoirOf(a.id);
    await t.db.update(site).set({ reservoirId: res }).where(eq(site.systemId, b.id));
    const { nid } = await attach("unit", a.id);
    await feed(nid, "level_low", 0, 0);
    await feed(nid, "level_low", 0, 10);
    const open = await openAlerts(res);
    expect(open).toHaveLength(1);
    expect(new Set((await alertView(t.db, open[0]!)).scope.system_ids)).toEqual(new Set([a.id, b.id]));
  });

  it("a level alert whose node moved away closes without saying back to normal", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    await feed(nid, "level_critical", 0, 0);
    await feed(nid, "level_low", 0, 0);
    await feed(nid, "level_low", 0, 10);
    expect(await openAlerts(res)).toHaveLength(2);
    const other = await h.tote(await h.room());
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: other.id });
    await sweep(11);
    expect(await openAlerts(res)).toHaveLength(0);
    expect(changesOf(res)).toEqual(["opened", "opened"]);
  });

  it("a retired system's level says nothing and closes what was open, unless another system uses the water", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    const other = await h.tote(await h.room());
    await t.db.update(site).set({ reservoirId: res }).where(eq(site.systemId, other.id));
    await feed(nid, "level_critical", 0, 0);
    await t.db.update(system).set({ status: "retired" }).where(eq(system.id, sys.id));
    await sweep(1);
    expect(await openAlerts(res)).toHaveLength(1);
    await t.db.update(system).set({ status: "retired" }).where(eq(system.id, other.id));
    await sweep(2);
    await feed(nid, "level_critical", 0, 3);
    expect(await openAlerts(res)).toHaveLength(0);
    expect(changesOf(res)).toEqual(["opened"]);
  });
});

describe("air", () => {
  it("humidity waits 30 minutes; the alert is on the system", async () => {
    const { nid, sys } = await attach("pot");
    await h.ok("PUT", `/api/systems/${sys.id}/targets`, { humidity_pct: { min: 50, max: 70 } });
    await sweep(0);
    await feed(nid, "air_rh", 38, 0);
    await feed(nid, "air_rh", 38, 20);
    expect(await openAlerts(sys.id)).toHaveLength(0);
    await feed(nid, "air_rh", 38, 30);
    expect(await openAlerts(sys.id)).toEqual([
      expect.objectContaining({ scopeType: "system", metric: "humidity_pct", severity: "warning", limit: 50 }),
    ]);
  });
});

describe("scope changes", () => {
  it("a reservoir shared by two systems has one alert that shows on both", async () => {
    const r = await h.room();
    const a = await h.tote(r, { name: "Rack tote" });
    const b = await h.tote(r, { name: "Second tote" });
    const res = await reservoirOf(a.id);
    await t.db.update(site).set({ reservoirId: res }).where(eq(site.systemId, b.id));
    const { nid } = await attach("unit", a.id);
    await feed(nid, "water_temp", 25, 0);
    await feed(nid, "water_temp", 25, 10);
    const open = await openAlerts(res);
    expect(open).toHaveLength(1);
    const view = await alertView(t.db, open[0]!);
    expect(view.scope).toMatchObject({ type: "reservoir", name: "Rack tote" });
    expect(new Set(view.scope.system_ids)).toEqual(new Set([a.id, b.id]));
  });

  it("moving the node closes the old system's alert at the next sweep", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    await feed(nid, "water_temp", 25, 0);
    await feed(nid, "water_temp", 25, 10);
    expect(await openAlerts(res)).toHaveLength(1);
    const other = await h.tote(await h.room());
    await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: other.id });
    await sweep(11);
    expect(await openAlerts(res)).toHaveLength(0);
    expect(sent.at(-1)?.change).toBe("closed");
  });

  it("a target edit that puts the value in range closes the alert at the next sweep", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    await feed(nid, "water_temp", 24.5, 0);
    await feed(nid, "water_temp", 24.5, 10);
    expect(await openAlerts(res)).toHaveLength(1);
    await h.ok("PUT", `/api/systems/${sys.id}/targets`, { water_c: { min: 15, max: 26 } });
    await sweep(11);
    expect(await openAlerts(res)).toHaveLength(0);
  });

  it("marks alerts of test systems", async () => {
    const r = await h.room();
    const sys = await h.tote(r);
    await t.db.execute(sql`UPDATE system SET is_test = true WHERE id = ${sys.id}`);
    const { nid } = await attach("unit", sys.id);
    await feed(nid, "water_temp", 25, 0);
    await feed(nid, "water_temp", 25, 10);
    expect((await openAlerts(await reservoirOf(sys.id)))[0]!.test).toBe(true);
  });
});

describe("restarts and flapping (review)", () => {
  it("a restart keeps an open alert open and quiet until the value comes back", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    await feed(nid, "water_temp", 27, 0);
    await feed(nid, "water_temp", 27, 10);
    expect((await openAlerts(res))[0]).toMatchObject({ severity: "critical" });
    // A new server: its clocks start empty.
    const bus2 = new EventBus();
    const sent2: AlertChange[] = [];
    const engine2 = new RulesEngine({
      db: t.db,
      config: t.app.config,
      bus: bus2,
      log: { warn() {}, debug() {} },
      notify: async (_a, c) => {
        sent2.push(c);
      },
      now: () => clock,
    });
    engine2.start();
    const feed2 = async (value: number, min: number) => {
      clock = at(min);
      bus2.emit({
        type: "sample",
        row: { time: at(min), nodeId: nid, entityId: "water_temp", value, quality: "ok", data: null },
      });
      await engine2.idle();
    };
    await feed2(27, 11);
    await engine2.sweep(at(12));
    expect((await openAlerts(res))[0]).toMatchObject({ severity: "critical" });
    expect(sent2).toEqual([]);
    await feed2(22, 13);
    expect(await openAlerts(res)).toHaveLength(0);
    expect(sent2).toEqual(["closed"]);
    engine2.stop();
  });

  it("after a restart a value inside the hysteresis margin keeps the open alert as it is", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    // Built-in 15–24 °C: back in range only below 24 − 0.45.
    await feed(nid, "water_temp", 24.6, 0);
    await feed(nid, "water_temp", 24.6, 10);
    expect((await openAlerts(res))[0]).toMatchObject({ severity: "warning" });
    const bus2 = new EventBus();
    const sent2: AlertChange[] = [];
    const engine2 = new RulesEngine({
      db: t.db,
      config: t.app.config,
      bus: bus2,
      log: { warn() {}, debug() {} },
      notify: async (_a, c) => {
        sent2.push(c);
      },
      now: () => clock,
    });
    engine2.start();
    const feed2 = async (value: number, min: number) => {
      clock = at(min);
      bus2.emit({
        type: "sample",
        row: { time: at(min), nodeId: nid, entityId: "water_temp", value, quality: "ok", data: null },
      });
      await engine2.idle();
    };
    await feed2(23.8, 11);
    await engine2.sweep(at(12));
    expect((await openAlerts(res))[0]).toMatchObject({ severity: "warning" });
    expect(sent2).toEqual([]);
    await feed2(23.4, 13);
    expect(await openAlerts(res)).toHaveLength(0);
    engine2.stop();
  });

  it("readings a battery node buffered for hours count from their own times, not from now", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    // Delivered at once at minute 180: out at 0, back at 1.
    clock = at(180);
    for (const [value, min] of [
      [27, 0],
      [22, 1],
    ] as const)
      bus.emit({
        type: "sample",
        row: { time: at(min), nodeId: nid, entityId: "water_temp", value, quality: "ok", data: null },
      });
    await engine.idle();
    expect(await openAlerts(res)).toHaveLength(0);
    expect(sent).toEqual([]);
  });

  it("a float bouncing at the mark is one alert; it clears after 2 minutes above it", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    await feed(nid, "level_critical", 0, 0);
    await feed(nid, "level_critical", 1, 0.5);
    await feed(nid, "level_critical", 0, 1);
    await feed(nid, "level_critical", 1, 1.5);
    expect(await openAlerts(res)).toHaveLength(1);
    expect(sent.map((x) => x.change)).toEqual(["opened"]);
    await sweep(3);
    expect(await openAlerts(res)).toHaveLength(1);
    await sweep(3.6);
    expect(await openAlerts(res)).toHaveLength(0);
  });
});

describe("a level sensor in fault", () => {
  const before = { startedAt: new Date(), brokerUpSince: null as Date | null };
  beforeAll(() => {
    Object.assign(before, { startedAt: engine.health.startedAt, brokerUpSince: engine.health.brokerUpSince });
    // Up for long enough that the node checks don't wait.
    Object.assign(engine.health, { startedAt: at(-600), brokerUpSince: at(-600) });
  });
  afterAll(() => {
    Object.assign(engine.health, before);
  });
  const faults = async (nid: string) => (await openAlerts(nid)).filter((a) => a.kind === "level_fault");
  const faultsSent = (nid: string) =>
    sent.filter((s) => s.alert.scopeId === nid && s.alert.kind === "level_fault").map((s) => s.change);
  const event = (nid: string, type: "fault" | "fault_cleared", min: number, entityId = "level_low") =>
    t.db.insert(nodeEvent).values({ nodeId: nid, type, entityId, time: at(min) });

  it("opens one warning after 5 minutes, repeats nothing, and closes at the next good value", async () => {
    const { nid, sys } = await attach("unit");
    // The timed top-up steps aside while the sensor watches the level, and is back while it is in fault.
    const watches = async (min: number) => (await watchedKinds(t.db, at(min))).get(sys.id)?.has("top_up") ?? false;
    await feed(nid, "level_low", 1, 0);
    await feed(nid, "level_low", 0, 1, "fault");
    await sweep(5);
    expect(await watches(5)).toBe(true);
    expect(await faults(nid)).toHaveLength(0);
    await sweep(6);
    const [a] = await faults(nid);
    expect(a).toMatchObject({ scopeType: "node", metric: "level_low", severity: "warning", value: null });
    expect((await alertView(t.db, a!)).scope.system_ids).toEqual([sys.id]);
    expect(await watches(6)).toBe(false);
    await feed(nid, "level_low", 0, 7, "fault");
    await event(nid, "fault", 8);
    await sweep(20);
    expect((await faults(nid)).map((x) => x.id)).toEqual([a!.id]);
    // Its value was never read as the level.
    expect(await openAlerts(await reservoirOf(sys.id))).toHaveLength(0);
    await feed(nid, "level_low", 1, 21);
    expect(await faults(nid)).toHaveLength(0);
    expect(await watches(21)).toBe(true);
    expect(faultsSent(nid)).toEqual(["opened", "closed"]);
  });

  it("a short glitch opens nothing", async () => {
    const { nid } = await attach("unit");
    await feed(nid, "level_low", 1, 0, "fault");
    await sweep(4);
    await feed(nid, "level_low", 1, 4.5);
    await feed(nid, "level_low", 1, 6, "fault");
    await sweep(8);
    await feed(nid, "level_low", 1, 9);
    await sweep(30);
    expect(faultsSent(nid)).toEqual([]);
  });

  it("goes by the node's fault and fault_cleared events too, each sensor on its own", async () => {
    const { nid } = await attach("unit");
    await feed(nid, "level_low", 1, 0);
    await event(nid, "fault", 1);
    await event(nid, "fault", 1, "level_critical");
    await event(nid, "fault", 1, "ph");
    await sweep(6);
    expect(new Set((await faults(nid)).map((a) => a.metric))).toEqual(new Set(["level_low", "level_critical"]));
    await event(nid, "fault_cleared", 7);
    await sweep(8);
    expect((await faults(nid)).map((a) => a.metric)).toEqual(["level_critical"]);
  });

  it("a good value sent late doesn't clear a newer fault", async () => {
    const { nid } = await attach("unit");
    await feed(nid, "level_low", 1, 5, "fault");
    await sweep(10);
    await feed(nid, "level_low", 1, 2);
    await sweep(11);
    expect(await faults(nid)).toHaveLength(1);
    expect(faultsSent(nid)).toEqual(["opened"]);
  });

  it("a battery node gets its next report to take it back", async () => {
    const { nid } = await attach("unit");
    await t.db
      .update(node)
      .set({ power: "battery", conn: "asleep", reportS: 1800, lastSeenAt: at(0) })
      .where(eq(node.id, nid));
    await feed(nid, "level_low", 1, 0, "fault");
    await sweep(34);
    expect(await faults(nid)).toHaveLength(0);
    await sweep(35);
    expect(await faults(nid)).toHaveLength(1);
  });

  it("an offline node has its own alert; a fault already open stays", async () => {
    const { nid } = await attach("unit");
    const offline = (min: number) =>
      t.db
        .update(node)
        .set({ conn: "offline", connAt: at(min) })
        .where(eq(node.id, nid));
    await feed(nid, "level_low", 1, 0, "fault");
    await offline(1);
    await sweep(10);
    expect(await faults(nid)).toHaveLength(0);
    await t.db.update(node).set({ conn: "online" }).where(eq(node.id, nid));
    await sweep(11);
    expect(await faults(nid)).toHaveLength(1);
    await offline(12);
    await sweep(20);
    expect(await faults(nid)).toHaveLength(1);
  });

  it("a retired system's sensor stays quiet, unless another system uses the water; a moved node's alert closes", async () => {
    const { nid, sys } = await attach("unit");
    const other = await h.tote(await h.room());
    await t.db
      .update(site)
      .set({ reservoirId: await reservoirOf(sys.id) })
      .where(eq(site.systemId, other.id));
    await t.db.update(system).set({ status: "retired" }).where(eq(system.id, sys.id));
    await feed(nid, "level_low", 1, 0, "fault");
    await sweep(6);
    expect(await faults(nid)).toHaveLength(1);
    await t.db.update(system).set({ status: "retired" }).where(eq(system.id, other.id));
    await sweep(7);
    expect(await faults(nid)).toHaveLength(0);
    await sweep(20);
    expect(faultsSent(nid)).toEqual(["opened", "closed"]);

    const moved = await attach("unit");
    await feed(moved.nid, "level_low", 1, 0, "fault");
    await sweep(26);
    expect(await faults(moved.nid)).toHaveLength(1);
    await h.ok("POST", `/api/nodes/${moved.nid}/detach`);
    await sweep(27);
    expect(await faults(moved.nid)).toHaveLength(0);
  });

  it.each(["level_low", "level_critical"])("never closes an open %s alert that was waiting to clear", async (kind) => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    await feed(nid, kind, 0, 0);
    await feed(nid, kind, 0, 10);
    expect(await openAlerts(res)).toHaveLength(1);
    // Above the mark for a minute, then the sensor fails: the water level isn't known to be back.
    await feed(nid, kind, 1, 11);
    await feed(nid, kind, 1, 12, "fault");
    await sweep(14);
    await sweep(30);
    expect(await openAlerts(res)).toEqual([expect.objectContaining({ kind, severity: "critical" })]);
    expect(await faults(nid)).toHaveLength(1);
    // Good again: it has to stay above the mark for the whole 2 minutes once more.
    await feed(nid, kind, 1, 31);
    await sweep(32);
    expect(await openAlerts(res)).toHaveLength(1);
    await sweep(33.1);
    expect(await openAlerts(res)).toHaveLength(0);
    expect(changesOf(res)).toEqual(["opened", "closed"]);
  });

  it.each(["level_low", "level_critical"])(
    "low again after a fault tells an acknowledged %s alert anew",
    async (kind) => {
      const { nid, sys } = await attach("unit");
      const res = await reservoirOf(sys.id);
      const ack = () => t.db.update(alert).set({ ackedAt: clock, notifiedAt: clock }).where(eq(alert.scopeId, res));
      await feed(nid, kind, 0, 0);
      await feed(nid, kind, 0, 10);
      await ack();
      // Still low through a fault: nothing new, "Got it" stands.
      await feed(nid, kind, 0, 11, "fault");
      await feed(nid, kind, 0, 12);
      expect(changesOf(res)).toEqual(["opened"]);
      // Refilled, then a fault before it could close, then low: that is new.
      await feed(nid, kind, 1, 20);
      await feed(nid, kind, 1, 21, "fault");
      await sweep(22);
      expect((await openAlerts(res))[0]!.ackedAt).not.toBeNull();
      await feed(nid, kind, 0, 40);
      expect(await openAlerts(res)).toEqual([expect.objectContaining({ kind, ackedAt: null, notifiedAt: null })]);
      expect(changesOf(res)).toEqual(["opened", "raised"]);
      await ack();
      await feed(nid, kind, 0, 45);
      expect(changesOf(res)).toEqual(["opened", "raised"]);
    },
  );

  it("a fault event alone holds the low-water alert open too", async () => {
    const { nid, sys } = await attach("unit");
    const res = await reservoirOf(sys.id);
    await feed(nid, "level_low", 0, 0);
    await feed(nid, "level_low", 0, 10);
    await feed(nid, "level_low", 1, 11);
    await event(nid, "fault", 12);
    await sweep(14);
    expect(await openAlerts(res)).toHaveLength(1);
  });

  it("a fault while the water was already low doesn't stop the low-water alert from opening", async () => {
    const { nid, sys } = await attach("unit");
    await feed(nid, "level_low", 0, 0);
    await feed(nid, "level_low", 1, 8, "fault");
    await sweep(10);
    expect(await openAlerts(await reservoirOf(sys.id))).toEqual([expect.objectContaining({ kind: "level_low" })]);
  });
});
