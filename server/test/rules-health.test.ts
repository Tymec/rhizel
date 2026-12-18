import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alert, binding, node } from "../src/db/schema.js";
import { EventBus } from "../src/events/bus.js";
import { watchedKinds } from "../src/nodes/watch.js";
import { RulesEngine } from "../src/rules/engine.js";
import { checkHealth, type HealthState } from "../src/rules/health.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(() => t?.close());

const T0 = Date.now() - 12 * 3600_000;
const at = (min: number) => new Date(T0 + min * 60_000);

/** An attached node, last heard `heardMin` (minutes from T0). */
async function mkNode(kind: "unit" | "pot", o: { conn?: string; heardMin?: number; reportS?: number } = {}) {
  const nid = nodeId(kind, kind === "unit" ? 0xa10000 : 0xa20000);
  await seedMeta(t, kind === "unit" ? unitMeta(nid) : potMeta(nid), at(-600));
  const sys = await h.tote(await h.room());
  await t.db
    .update(node)
    .set({
      status: "attached",
      power: kind === "pot" ? "battery" : "usb",
      conn: o.conn ?? "online",
      connAt: at(o.heardMin ?? 0),
      lastSeenAt: at(o.heardMin ?? 0),
      reportS: o.reportS ?? null,
    })
    .where(eq(node.id, nid));
  const entity = kind === "unit" ? "ph" : "air_temp";
  await t.db.insert(binding).values({
    nodeId: nid,
    entityId: entity,
    targetType: "system",
    targetId: sys.id,
    role: entity,
    validFrom: at(-600),
  });
  return { nid, sys, entity };
}
const sample = (nid: string, entity: string, value: number, min: number) =>
  t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value) VALUES
    (${at(min).toISOString()}::timestamptz, ${nid}, ${entity}, ${value}) ON CONFLICT DO NOTHING`);
const open = (scopeId: string, kind?: string) =>
  t.db
    .select()
    .from(alert)
    .where(and(eq(alert.scopeId, scopeId), isNull(alert.closedAt), kind ? eq(alert.kind, kind) : undefined));
const up = (fromMin: number): HealthState => ({
  startedAt: at(-600),
  brokerUpSince: at(fromMin),
  brokerDownSince: null,
});
const run = (state: HealthState, min: number) => checkHealth(t.db, state, at(min));

describe("node offline", () => {
  it("a mains node offline for more than 5 minutes", async () => {
    const { nid } = await mkNode("unit", { conn: "offline", heardMin: 0 });
    await run(up(-600), 4);
    expect(await open(nid)).toHaveLength(0);
    const changes = await run(up(-600), 6);
    expect(await open(nid, "node_offline")).toEqual([
      expect.objectContaining({ scopeType: "node", severity: "warning" }),
    ]);
    expect(changes.map((c) => [c.alert.scopeId, c.change])).toContainEqual([nid, "opened"]);
    await t.db
      .update(node)
      .set({ conn: "online", connAt: at(7), lastSeenAt: at(7) })
      .where(eq(node.id, nid));
    await run(up(-600), 7);
    expect(await open(nid, "node_offline")).toHaveLength(0);
    // Its pH has never sent a value: that's a quiet sensor now.
    expect(await open(nid, "stale_entity")).toHaveLength(1);
  });

  it("waits 5 minutes after the server starts, then says it once", async () => {
    const { nid } = await mkNode("unit", { conn: "offline", heardMin: -180 });
    const state: HealthState = { startedAt: at(0), brokerUpSince: at(0), brokerDownSince: null };
    for (const m of [1, 2, 3, 4]) await run(state, m);
    expect(await open(nid)).toHaveLength(0);
    await run(state, 5);
    await run(state, 6);
    expect(await open(nid, "node_offline")).toHaveLength(1);
  });

  it("a battery node is offline after two missed reports plus 5 minutes", async () => {
    const { nid } = await mkNode("pot", { conn: "asleep", heardMin: 0, reportS: 600 });
    await run(up(-600), 24);
    expect(await open(nid, "node_offline")).toHaveLength(0);
    await run(up(-600), 26);
    expect(await open(nid, "node_offline")).toHaveLength(1);
  });

  it("once a battery node is offline it no longer watches the level, so the timed top-up is back", async () => {
    // A 3 h node, last heard at 0 and due to wake at 180: its alert opens at 6 h 05.
    const { nid, sys } = await mkNode("pot", { conn: "asleep", heardMin: 0, reportS: 10_800 });
    await t.db
      .update(node)
      .set({ nextWakeAt: at(180) })
      .where(eq(node.id, nid));
    await t.db.insert(binding).values({
      nodeId: nid,
      entityId: "level_low",
      targetType: "system",
      targetId: sys.id,
      role: "level_low",
      validFrom: at(-600),
    });
    expect((await watchedKinds(t.db, at(360))).get(sys.id)?.has("top_up")).toBe(true);
    await run(up(-600), 420);
    expect(await open(nid, "node_offline")).toHaveLength(1);
    expect((await watchedKinds(t.db, at(420))).get(sys.id)?.has("top_up") ?? false).toBe(false);
  });
});

describe("broker", () => {
  it("down 5 minutes: one alert, and no per-node ones meanwhile", async () => {
    const a = await mkNode("unit", { conn: "offline", heardMin: 0 });
    const b = await mkNode("unit", { conn: "offline", heardMin: 0 });
    const down: HealthState = { startedAt: at(-600), brokerUpSince: null, brokerDownSince: at(0) };
    await run(down, 4);
    expect(await open("broker")).toHaveLength(0);
    await run(down, 6);
    expect(await open("broker", "broker_down")).toHaveLength(1);
    expect(await open(a.nid)).toHaveLength(0);
    expect(await open(b.nid)).toHaveLength(0);
    // Back: the broker alert closes and nodes get 5 more minutes.
    const back: HealthState = { startedAt: at(-600), brokerUpSince: at(10), brokerDownSince: null };
    await run(back, 11);
    expect(await open("broker")).toHaveLength(0);
    expect(await open(a.nid)).toHaveLength(0);
    await run(back, 15);
    expect(await open(a.nid, "node_offline")).toHaveLength(1);
    expect(await open(b.nid, "node_offline")).toHaveLength(1);
  });

  it("while the broker is down, open node alerts stay as they are: a blip neither closes nor re-announces them", async () => {
    const { nid } = await mkNode("unit", { conn: "offline", heardMin: 0 });
    await run(up(-600), 6);
    const [before] = await open(nid, "node_offline");
    expect(before).toBeDefined();
    const blip = await run({ startedAt: at(-600), brokerUpSince: null, brokerDownSince: at(7) }, 8);
    expect(blip.filter((c) => c.alert.scopeId === nid)).toEqual([]);
    const back = { startedAt: at(-600), brokerUpSince: at(9), brokerDownSince: null };
    expect((await run(back, 10)).filter((c) => c.alert.scopeId === nid)).toEqual([]);
    expect((await run(back, 15)).filter((c) => c.alert.scopeId === nid)).toEqual([]);
    expect((await open(nid, "node_offline"))[0]!.id).toBe(before!.id);
  });

  it("without a broker yet, no node checks", async () => {
    const { nid } = await mkNode("unit", { conn: "offline", heardMin: 0 });
    await run({ startedAt: at(-600), brokerUpSince: null, brokerDownSince: null }, 60);
    expect(await open(nid)).toHaveLength(0);
  });
});

describe("battery", () => {
  it("opens at 20 % and closes at 25 %", async () => {
    const { nid } = await mkNode("pot", { conn: "asleep", heardMin: 100, reportS: 3600 });
    await sample(nid, "battery", 19, 100);
    await run(up(-600), 101);
    expect(await open(nid, "battery_low")).toEqual([expect.objectContaining({ value: 19 })]);
    await sample(nid, "battery", 22, 102);
    await run(up(-600), 103);
    expect(await open(nid, "battery_low")).toHaveLength(1);
    await sample(nid, "battery", 26, 104);
    await run(up(-600), 105);
    expect(await open(nid, "battery_low")).toHaveLength(0);
  });
});

describe("stale sensor", () => {
  it("a bound sensor silent for 3 intervals while its node is online", async () => {
    const { nid, entity } = await mkNode("unit", { conn: "online", heardMin: 300 });
    await sample(nid, entity, 6.1, 300);
    await run(up(-600), 302);
    expect(await open(nid, "stale_entity")).toHaveLength(0);
    await run(up(-600), 304);
    expect(await open(nid, "stale_entity")).toEqual([expect.objectContaining({ metric: entity })]);
    await sample(nid, entity, 6.1, 305);
    await run(up(-600), 305);
    expect(await open(nid, "stale_entity")).toHaveLength(0);
  });
});

describe("engine", () => {
  it("a broker that never came up is still a broker_down after 5 minutes", async () => {
    let clock = at(1000);
    const bus = new EventBus();
    const engine = new RulesEngine({
      db: t.db,
      config: t.app.config,
      bus,
      log: { warn() {}, debug() {} },
      notify: async () => {},
      now: () => clock,
    });
    engine.start();
    await t.db.execute(sql`UPDATE alert SET closed_at = now() WHERE scope_id = 'broker'`);
    bus.emit({ type: "broker", up: false, at: at(1000) });
    clock = at(1004);
    await engine.sweep(clock);
    expect(await open("broker")).toHaveLength(0);
    clock = at(1006);
    await engine.sweep(clock);
    expect(await open("broker", "broker_down")).toHaveLength(1);
    engine.stop();
  });

  it("follows the broker on the bus and sweeps health", async () => {
    const { nid } = await mkNode("unit", { conn: "offline", heardMin: 0 });
    let clock = at(0);
    const bus = new EventBus();
    const engine = new RulesEngine({
      db: t.db,
      config: t.app.config,
      bus,
      log: { warn() {}, debug() {} },
      notify: async () => {},
      now: () => clock,
    });
    engine.start();
    bus.emit({ type: "broker", up: true, at: at(0) });
    clock = at(4);
    await engine.sweep(clock);
    expect(await open(nid)).toHaveLength(0);
    clock = at(6);
    await engine.sweep(clock);
    expect(await open(nid, "node_offline")).toHaveLength(1);
    engine.stop();
  });
});
