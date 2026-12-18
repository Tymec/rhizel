import { addDays, todayIn } from "@rhizel/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SENSOR_CHECK, withActor } from "../src/activity/context.js";
import { potHooks } from "../src/care/potTasks.js";
import { binding, careRule, maintenance, node, placement, plant, task } from "../src/db/schema.js";
import { EventBus } from "../src/events/bus.js";
import { leadPlant } from "../src/plants/dryLevel.js";
import { type PotHook, RulesEngine } from "../src/rules/engine.js";
import { timezoneFor } from "../src/settings/service.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, potMeta, potNode, seedMeta, unitMeta } from "./nodeHelpers.js";

// MG design, Behaviour: a pot node's readings make Water / Top up due and close them on recovery.

let t: TestApp;
const h = careApi(() => t);
let bus: EventBus;
let engine: RulesEngine;
let clock = new Date();
let today = "";

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
  bus = new EventBus();
  engine = new RulesEngine({
    db: t.db,
    config: t.app.config,
    bus,
    log: { warn() {}, debug() {} },
    notify: async () => {},
    now: () => clock,
    ...potHooks(t.db, t.app.config),
  });
  engine.start();
  today = todayIn(await timezoneFor(t.db, t.app.config));
});
afterAll(async () => {
  engine?.stop();
  await t?.close();
});

const T0 = Date.now() - 6 * 3600_000;
const at = (min: number) => new Date(T0 + min * 60_000);

async function send(nid: string, entityId: string, value: number, min: number, quality = "ok") {
  clock = at(min);
  const row = { time: at(min), nodeId: nid, entityId, value, quality, data: null };
  await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
    VALUES (${row.time.toISOString()}::timestamptz, ${nid}, ${entityId}, ${value}, ${quality}) ON CONFLICT DO NOTHING`);
  bus.emit({ type: "sample", row });
  await engine.idle();
}

const tasksOn = (systemId: string) =>
  t.db
    .select()
    .from(task)
    .where(and(eq(task.scopeType, "system"), eq(task.scopeId, systemId), eq(task.source, "reading")));
const openOn = async (systemId: string) => (await tasksOn(systemId)).filter((x) => x.state === "open");

const log = (scopeType: "system" | "plant", scopeId: string, kind: string, min: number) =>
  t.db.insert(maintenance).values({ scopeType, scopeId, kind, time: at(min) });

describe("soil pot", () => {
  it("27 % with dry level 30 opens Water due today with the reading as text", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await send(p.nodeId, "soil_moisture", 27, 0);
    const open = await openOn(p.systemId);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ kind: "water", due: today, text: "Dry now · 27 %, dry at 30 %" });
  });

  it("31 % opens nothing; 30 % opens (at or below)", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await send(p.nodeId, "soil_moisture", 31, 0);
    expect(await openOn(p.systemId)).toHaveLength(0);
    await send(p.nodeId, "soil_moisture", 30, 5);
    expect(await openOn(p.systemId)).toHaveLength(1);
  });

  it("a plant override dry_pct 40 opens at 38 %", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await t.db
      .update(plant)
      .set({ careOverrides: { default: { dry_pct: 40 } } })
      .where(eq(plant.id, p.plantId!));
    await send(p.nodeId, "soil_moisture", 38, 0);
    const open = await openOn(p.systemId);
    expect(open[0]?.text).toBe("Dry now · 38 %, dry at 40 %");
  });

  it("34 % keeps the task open with the newest value, 35 % closes it as sensor and re-anchors the rule", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await send(p.nodeId, "soil_moisture", 27, 0);
    await send(p.nodeId, "soil_moisture", 34, 30);
    // Above the dry level but not yet recovered: it says the value, not "Dry now".
    expect((await openOn(p.systemId))[0]?.text).toBe("Now 34 %, dry at 30 %");
    await send(p.nodeId, "soil_moisture", 35, 60);
    const all = await tasksOn(p.systemId);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ state: "done", closedBy: "sensor" });
    const logs = await t.db.select().from(maintenance).where(eq(maintenance.scopeId, p.systemId));
    expect(logs).toHaveLength(0);
    const [rule] = await t.db
      .select()
      .from(careRule)
      .where(and(eq(careRule.scopeId, p.systemId), eq(careRule.kind, "water")));
    expect(rule?.anchorAt.getTime()).toBe(at(60).getTime());
  });

  it("an uncalibrated reading opens nothing", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await send(p.nodeId, "soil_moisture", 10, 0, "uncalibrated");
    expect(await openOn(p.systemId)).toHaveLength(0);
  });

  it("an empty pot opens nothing", async () => {
    const p = await potNode(t, { potType: "soil_pot", plant: false });
    await send(p.nodeId, "soil_moisture", 10, 0);
    expect(await openOn(p.systemId)).toHaveLength(0);
  });

  it("a plant settling in still gets Water opened", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await h.ok("POST", `/api/plants/${p.plantId}/recovery`, { action: "start", days: 7 });
    await send(p.nodeId, "soil_moisture", 20, 0);
    expect(await openOn(p.systemId)).toHaveLength(1);
  });
});

describe("float pots", () => {
  it("hydroculture: level_pot false opens Top up due in 2 days; after_days 3 makes it 3", async () => {
    const p = await potNode(t, { potType: "hydroculture", trigger: { mode: "after_days", days: 2 } });
    await send(p.nodeId, "level_pot", 0, 0);
    const open = await openOn(p.systemId);
    expect(open[0]).toMatchObject({ kind: "top_up", due: addDays(today, 2) });
    expect(open[0]?.text).toMatch(/^At MIN since \d{4}-\d{2}-\d{2}/);
    const q = await potNode(t, { potType: "hydroculture", trigger: { mode: "after_days", days: 3 } });
    await send(q.nodeId, "level_pot", 0, 0);
    expect((await openOn(q.systemId))[0]?.due).toBe(addDays(today, 3));
  });

  it("kratky: level_pot false opens Top up due today; true closes it", async () => {
    const p = await potNode(t, { potType: "kratky" });
    await send(p.nodeId, "level_pot", 0, 0);
    const open = await openOn(p.systemId);
    expect(open[0]).toMatchObject({ kind: "top_up", due: today });
    expect(open[0]?.text).toMatch(/^Water dropped/);
    await send(p.nodeId, "level_pot", 1, 60);
    expect(await openOn(p.systemId)).toHaveLength(0);
  });

  it("water_culture: level_pot false opens Top up due today", async () => {
    const p = await potNode(t, { potType: "water_culture" });
    await send(p.nodeId, "level_pot", 0, 0);
    expect((await openOn(p.systemId))[0]).toMatchObject({ kind: "top_up", due: today });
  });

  it("a float not yet verified (WS-VER-01b) opens nothing", async () => {
    const p = await potNode(t, { potType: "kratky", verified: false });
    await send(p.nodeId, "level_pot", 0, 0);
    expect(await openOn(p.systemId)).toHaveLength(0);
  });
});

describe("guards", () => {
  it("a float that lost its trigger check never closes an open Top up", async () => {
    const p = await potNode(t, { potType: "kratky" });
    await send(p.nodeId, "level_pot", 0, 0);
    expect(await openOn(p.systemId)).toHaveLength(1);
    await t.db.execute(sql`UPDATE binding SET verified_at = NULL WHERE node_id = ${p.nodeId}`);
    await send(p.nodeId, "level_pot", 1, 60);
    expect(await openOn(p.systemId)).toHaveLength(1);
  });

  it("trigger off opens nothing but a recovery still closes an open task", async () => {
    const p = await potNode(t, { potType: "kratky" });
    await send(p.nodeId, "level_pot", 0, 0);
    expect(await openOn(p.systemId)).toHaveLength(1);
    await t.db.execute(sql`UPDATE node SET pot_trigger = '{"mode":"off"}'::jsonb WHERE id = ${p.nodeId}`);
    await send(p.nodeId, "level_pot", 1, 60);
    expect(await openOn(p.systemId)).toHaveLength(0);
    await send(p.nodeId, "level_pot", 0, 120);
    expect(await openOn(p.systemId)).toHaveLength(0);
  });

  it("a care log of the kind 10 min ago on the pot pauses opening for 30 min", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await log("system", p.systemId, "water", 0);
    await send(p.nodeId, "soil_moisture", 20, 10);
    expect(await openOn(p.systemId)).toHaveLength(0);
    await send(p.nodeId, "soil_moisture", 20, 31);
    expect(await openOn(p.systemId)).toHaveLength(1);
  });

  it("a care log of the kind on the pot's plant pauses too", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await log("plant", p.plantId!, "water", 0);
    await send(p.nodeId, "soil_moisture", 20, 10);
    expect(await openOn(p.systemId)).toHaveLength(0);
  });

  it("a reading taken before the latest water log (plus 2 min) never opens Water", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await log("system", p.systemId, "water", 100);
    await send(p.nodeId, "soil_moisture", 20, 0);
    await send(p.nodeId, "soil_moisture", 20, 101);
    expect(await openOn(p.systemId)).toHaveLength(0);
  });

  it("a node on a dwc system with a soil_moisture binding opens nothing", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const tote = await h.tote(await h.room());
    await h.ok("PUT", `/api/nodes/${p.nodeId}/bindings`, {
      bindings: [{ entity_id: "soil_moisture", target_type: "system", target_id: tote.id, role: "soil_moisture" }],
    });
    await send(p.nodeId, "soil_moisture", 10, 0);
    expect(await openOn(tote.id)).toHaveLength(0);
    expect(await openOn(p.systemId)).toHaveLength(0);
  });

  it("moving the node to a kratky pot makes level_pot mean top_up there", async () => {
    const p = await potNode(t, { potType: "hydroculture", trigger: { mode: "after_days", days: 2 } });
    const k = await potNode(t, { potType: "kratky" });
    await h.ok("PUT", `/api/nodes/${p.nodeId}/bindings`, {
      bindings: [{ entity_id: "level_pot", target_type: "system", target_id: k.systemId, role: "level_pot" }],
    });
    await t.db
      .update(binding)
      .set({ verifiedAt: new Date() })
      .where(and(eq(binding.nodeId, p.nodeId), isNull(binding.validTo)));
    await send(p.nodeId, "level_pot", 0, 0);
    expect(await openOn(p.systemId)).toHaveLength(0);
    // Its trigger (after 2 days) is the node's own, the meaning (top_up) comes from the kratky pot.
    expect((await openOn(k.systemId))[0]).toMatchObject({ kind: "top_up", due: addDays(today, 2) });
  });

  it("two samples processed out of order: an older dry value after a newer wet one does not reopen", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    await send(p.nodeId, "soil_moisture", 60, 60);
    await send(p.nodeId, "soil_moisture", 10, 0);
    expect(await openOn(p.systemId)).toHaveLength(0);
  });

  it("a second node on the pot: its reading older than the first node's newest still counts", async () => {
    const hooks = potHooks(t.db, t.app.config);
    const onPot: PotHook = (i) => withActor(SENSOR_CHECK, () => hooks.onPot(i));
    const p = await potNode(t, { potType: "soil_pot" });
    await onPot({
      nodeId: p.nodeId,
      systemId: p.systemId,
      role: "soil_moisture",
      value: 60,
      quality: "ok",
      at: at(60),
    });
    // A new node takes the pot over; its first (buffered) reading is stamped before the old node's last one.
    const b = nodeId("pot", 0xf48000);
    await seedMeta(t, potMeta(b));
    await h.ok("POST", `/api/nodes/${b}/adopt`, {
      bindings: [{ entity_id: "soil_moisture", target_type: "system", target_id: p.systemId, role: "soil_moisture" }],
    });
    await t.db
      .update(node)
      .set({ potTrigger: { mode: "now" } })
      .where(eq(node.id, b));
    await onPot({ nodeId: b, systemId: p.systemId, role: "soil_moisture", value: 10, quality: "ok", at: at(30) });
    expect(await openOn(p.systemId)).toHaveLength(1);
  });

  it("a reading whose work failed doesn't move the newest time: an older one after it still counts", async () => {
    let fail = true;
    const flaky = new Proxy(t.db, {
      get(target, prop, recv) {
        if (fail && prop === "execute")
          return () => {
            throw new Error("database went away");
          };
        return Reflect.get(target, prop, recv);
      },
    });
    const hooks = potHooks(flaky, t.app.config);
    const onPot: PotHook = (i) => withActor(SENSOR_CHECK, () => hooks.onPot(i));
    const p = await potNode(t, { potType: "soil_pot" });
    await expect(
      onPot({ nodeId: p.nodeId, systemId: p.systemId, role: "soil_moisture", value: 60, quality: "ok", at: at(60) }),
    ).rejects.toThrow("database went away");
    fail = false;
    await onPot({
      nodeId: p.nodeId,
      systemId: p.systemId,
      role: "soil_moisture",
      value: 10,
      quality: "ok",
      at: at(30),
    });
    expect(await openOn(p.systemId)).toHaveLength(1);
  });

  it("a unit node's level_low binding still never goes through the pot hook", async () => {
    const nid = nodeId("unit", 0xf50000);
    await seedMeta(t, unitMeta(nid));
    const tote = await h.tote(await h.room());
    await h.ok("POST", `/api/nodes/${nid}/adopt`, {
      bindings: [{ entity_id: "level_low", target_type: "system", target_id: tote.id, role: "level_low" }],
    });
    await send(nid, "level_low", 0, 0);
    expect((await tasksOn(tote.id)).filter((x) => x.metric !== "level")).toHaveLength(0);
  });
});

describe("lead plant", () => {
  it("is the earliest placed living plant", async () => {
    const p = await potNode(t, { potType: "soil_pot" });
    const second = await h.plant({ type: "site", id: p.siteId });
    const placedAt = (plantId: string, iso: string) =>
      t.db
        .update(placement)
        .set({ validFrom: new Date(iso) })
        .where(and(eq(placement.plantId, plantId), isNull(placement.validTo)));
    await placedAt(p.plantId!, "2021-01-01T00:00:00Z");
    await placedAt(second.id, "2021-06-01T00:00:00Z");
    expect(await leadPlant(t.db, p.systemId)).toBe(p.plantId);
    await placedAt(second.id, "2020-01-01T00:00:00Z");
    expect(await leadPlant(t.db, p.systemId)).toBe(second.id);
    // A tie goes to the lower id, so the answer never depends on the row order.
    await placedAt(p.plantId!, "2020-01-01T00:00:00Z");
    expect(await leadPlant(t.db, p.systemId)).toBe([p.plantId!, second.id].sort()[0]);
  });
});
