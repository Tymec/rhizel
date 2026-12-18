import type { TaskView } from "@rhizel/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sensorHooks } from "../src/care/sensorTasks.js";
import { careRule, maintenance, node, reservoir, site, task } from "../src/db/schema.js";
import { EventBus } from "../src/events/bus.js";
import { RulesEngine } from "../src/rules/engine.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { nodeId, seedMeta, unitMeta } from "./nodeHelpers.js";

let t: TestApp;
const h = careApi(() => t);
let bus: EventBus;
let engine: RulesEngine;
let clock = new Date();

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
  await h.ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
  bus = new EventBus();
  engine = new RulesEngine({
    db: t.db,
    config: t.app.config,
    bus,
    log: { warn() {}, debug() {} },
    notify: async () => {},
    now: () => clock,
    ...sensorHooks(t.db, t.app.config),
  });
  engine.start();
});
afterAll(async () => {
  engine?.stop();
  await t?.close();
});

const T0 = Date.now() - 20 * 3600_000;
const at = (min: number) => new Date(T0 + min * 60_000);

async function setup(o: { name?: string; systemId?: string } = {}) {
  const nid = nodeId("unit", 0xc10000);
  await seedMeta(t, unitMeta(nid));
  const sys = o.systemId
    ? ({ id: o.systemId } as { id: string; sites: { id: string }[] })
    : await h.tote(await h.room(), { name: o.name ?? "Pepper bucket" });
  if (!o.systemId) await h.plant({ type: "site", id: sys.sites[0]!.id }); // pH 5.8–6.3
  await h.ok("POST", `/api/nodes/${nid}/attach`, { system_id: sys.id });
  await t.db.update(node).set({ conn: "online" }).where(eq(node.id, nid));
  return { nid, sys };
}
async function feed(nid: string, entityId: string, value: number, min: number) {
  clock = at(min);
  await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value) VALUES
    (${at(min).toISOString()}::timestamptz, ${nid}, ${entityId}, ${value}) ON CONFLICT DO NOTHING`);
  bus.emit({ type: "sample", row: { time: at(min), nodeId: nid, entityId, value, quality: "ok", data: null } });
  await engine.idle();
}
const tasksOf = (systemId: string, kind: string) =>
  t.db
    .select()
    .from(task)
    .where(and(eq(task.scopeId, systemId), eq(task.kind, kind)))
    .orderBy(task.createdAt);
const openOf = async (systemId: string, kind: string) =>
  (await tasksOf(systemId, kind)).filter((x) => x.state === "open");
/** The grower's close happened at minute `min` of the test clock. */
const closedAt = (id: string, min: number) =>
  t.db
    .update(task)
    .set({ doneAt: at(min) })
    .where(eq(task.id, id));

describe("pH from the node", () => {
  it("opens after 10 minutes out, with hysteresis on the way back", async () => {
    const { nid, sys } = await setup();
    for (const m of [0, 5, 9]) await feed(nid, "ph", 6.6, m);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(0);
    await feed(nid, "ph", 6.6, 10);
    const [open] = await openOf(sys.id, "ph_adjust");
    expect(open).toMatchObject({ source: "reading", metric: "ph" });
    expect(open!.text).toMatch(/^pH 6\.6 · target 5\.8–6\.3/);
    // margin 0.025: back only below 6.275
    await feed(nid, "ph", 6.28, 11);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(1);
    await feed(nid, "ph", 6.27, 12);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(0);
    expect((await tasksOf(sys.id, "ph_adjust"))[0]).toMatchObject({ state: "done", closedBy: "sensor" });
  });

  it("says how much pH-down when it's on the shelf", async () => {
    await h.ok(
      "POST",
      "/api/products",
      { name: "pH Down", product_role: "ph_down", unit: "ml", size: 250, dose_per_l: 0.0667 },
      201,
    );
    const { nid, sys } = await setup();
    await feed(nid, "ph", 6.6, 0);
    await feed(nid, "ph", 6.6, 10);
    expect((await openOf(sys.id, "ph_adjust"))[0]!.text).toBe(
      "pH 6.6 · target 5.8–6.3 · about 1.2 ml pH Down for 18 L",
    );
  });

  it("a pH care log on a reservoir system doesn't pause the node (the log pause is for passive pots)", async () => {
    const { nid, sys } = await setup();
    await t.db.insert(maintenance).values({ scopeType: "system", scopeId: sys.id, kind: "ph_adjust", time: at(-5) });
    await feed(nid, "ph", 6.6, 0);
    await feed(nid, "ph", 6.6, 10);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(1);
  });

  it("after the grower does it, waits 30 minutes for the water to mix", async () => {
    const { nid, sys } = await setup();
    await feed(nid, "ph", 6.6, 0);
    await feed(nid, "ph", 6.6, 10);
    const [open] = await openOf(sys.id, "ph_adjust");
    await h.ok("POST", `/api/tasks/${open!.id}/done`, {}, 201);
    await closedAt(open!.id, 12);
    expect((await tasksOf(sys.id, "ph_adjust"))[0]).toMatchObject({ closedBy: "grower" });
    for (const m of [13, 25, 41]) await feed(nid, "ph", 6.6, m);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(0);
    await feed(nid, "ph", 6.6, 42);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(1);
  });

  it("a hand reading in range closes it; the pen and the node disagreeing twice asks for a calibration", async () => {
    const { nid, sys } = await setup();
    const pen = async (min: number) => {
      const [open] = await openOf(sys.id, "ph_adjust");
      await h.ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 6.0 }, 201);
      const row = (await tasksOf(sys.id, "ph_adjust")).find((x) => x.id === open!.id)!;
      expect(row).toMatchObject({ state: "done", closedBy: "reading" });
      await closedAt(row.id, min);
    };
    await feed(nid, "ph", 6.6, 0);
    await feed(nid, "ph", 6.6, 10);
    await pen(11);
    await feed(nid, "ph", 6.6, 30);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(0);
    await feed(nid, "ph", 6.6, 41);
    let [open] = await openOf(sys.id, "ph_adjust");
    expect(open!.text).not.toContain("calibrate");
    await pen(42);
    await feed(nid, "ph", 6.6, 73);
    [open] = await openOf(sys.id, "ph_adjust");
    expect(open!.text).toContain("the pen and the node disagree: calibrate the probe");
  });

  it("a reservoir shared by two systems gets one task, on its own system", async () => {
    const r = await h.room();
    const a = await h.tote(r, { name: "Rack tote" });
    const b = await h.tote(r, { name: "Second tote" });
    await h.plant({ type: "site", id: a.sites[0]!.id });
    const [res] = await t.db.select().from(reservoir).where(eq(reservoir.systemId, a.id));
    await t.db.update(site).set({ reservoirId: res!.id }).where(eq(site.systemId, b.id));
    const { nid } = await setup({ systemId: a.id });
    await feed(nid, "ph", 6.6, 0);
    await feed(nid, "ph", 6.6, 10);
    expect(await openOf(a.id, "ph_adjust")).toHaveLength(1);
    expect(await openOf(b.id, "ph_adjust")).toHaveLength(0);
  });
});

describe("water level", () => {
  it("low for 10 minutes opens a top-up; the timed one hides while the node watches", async () => {
    const { nid, sys } = await setup();
    // The template rule's top-up, due today.
    await t.db
      .update(careRule)
      .set({ anchorAt: new Date(Date.now() - 30 * 86_400_000) })
      .where(and(eq(careRule.scopeId, sys.id), eq(careRule.kind, "top_up")));
    const listed = async () =>
      ((await h.ok("GET", "/api/tasks?days=2")) as TaskView[]).filter(
        (x) => x.scope.id === sys.id && x.kind === "top_up",
      );
    expect((await listed()).map((x) => x.source)).toEqual([]);
    await feed(nid, "level_low", 0, 0);
    await feed(nid, "level_low", 0, 10);
    const [open] = await openOf(sys.id, "top_up");
    expect(open).toMatchObject({ source: "reading", metric: "level" });
    expect(open!.text).toMatch(/^Level is low · about [\d.]+ L$/);
    expect((await listed()).map((x) => x.source)).toEqual(["reading"]);
    await feed(nid, "level_low", 1, 11);
    expect(await openOf(sys.id, "top_up")).toHaveLength(0);
    expect((await listed()).map((x) => x.source)).toEqual([]);
    await t.db.update(node).set({ conn: "offline" }).where(eq(node.id, nid));
    expect((await listed()).map((x) => x.source)).toEqual(["rule"]);
  });
});

describe("restarts and moves (review)", () => {
  const freshEngine = () => {
    const bus2 = new EventBus();
    const e = new RulesEngine({
      db: t.db,
      config: t.app.config,
      bus: bus2,
      log: { warn() {}, debug() {} },
      notify: async () => {},
      now: () => clock,
      ...sensorHooks(t.db, t.app.config),
    });
    e.start();
    return {
      e,
      feed: async (nid: string, entityId: string, value: number, min: number) => {
        clock = at(min);
        bus2.emit({ type: "sample", row: { time: at(min), nodeId: nid, entityId, value, quality: "ok", data: null } });
        await e.idle();
      },
    };
  };

  it("a restart doesn't close what the node opened", async () => {
    const { nid, sys } = await setup();
    await feed(nid, "ph", 6.6, 0);
    await feed(nid, "ph", 6.6, 10);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(1);
    const two = freshEngine();
    await two.feed(nid, "ph", 6.6, 11);
    await two.e.sweep(at(12));
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(1);
    two.e.stop();
  });

  it("after a restart a pH inside the margin doesn't close what the node opened", async () => {
    const { nid, sys } = await setup();
    await feed(nid, "ph", 6.6, 0);
    await feed(nid, "ph", 6.6, 10);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(1);
    const two = freshEngine();
    // 5.8–6.3: back in range only below 6.275.
    await two.feed(nid, "ph", 6.29, 11);
    await two.e.sweep(at(12));
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(1);
    await two.feed(nid, "ph", 6.1, 13);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(0);
    two.e.stop();
  });

  it("a node that agrees but hasn't waited its 10 minutes leaves the grower's task alone", async () => {
    const { nid, sys } = await setup();
    await h.ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph: 7.2 }, 201);
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(1);
    const two = freshEngine();
    await two.feed(nid, "ph", 6.9, 0);
    await two.e.sweep(at(1));
    expect(await openOf(sys.id, "ph_adjust")).toHaveLength(1);
    two.e.stop();
  });

  it("a node moved away while pH was off opens nothing on the old system and closes what it had opened", async () => {
    const a1 = await setup();
    await feed(a1.nid, "ph", 6.6, 0);
    await feed(a1.nid, "ph", 6.6, 5);
    const elsewhere = await h.tote(await h.room());
    await h.ok("POST", `/api/nodes/${a1.nid}/attach`, { system_id: elsewhere.id });
    clock = at(12);
    await engine.sweep(at(12));
    expect(await tasksOf(a1.sys.id, "ph_adjust")).toHaveLength(0);

    const a2 = await setup();
    await feed(a2.nid, "ph", 6.6, 20);
    await feed(a2.nid, "ph", 6.6, 30);
    expect(await openOf(a2.sys.id, "ph_adjust")).toHaveLength(1);
    await h.ok("POST", `/api/nodes/${a2.nid}/attach`, { system_id: elsewhere.id });
    clock = at(31);
    await engine.sweep(at(31));
    expect(await openOf(a2.sys.id, "ph_adjust")).toHaveLength(0);
  });
});

describe("calibrate hint (review)", () => {
  it("counts only pen readings that closed what the node opened", async () => {
    const { nid, sys } = await setup();
    // Two hand-on-hand closes: pen opens, pen closes. Not a disagreement with the node.
    for (const ph of [7.2, 6.0, 7.2, 6.0])
      await h.ok("POST", "/api/readings", { scope_type: "system", scope_id: sys.id, ph }, 201);
    await t.db
      .update(task)
      .set({ doneAt: at(-60) })
      .where(eq(task.scopeId, sys.id));
    await feed(nid, "ph", 6.6, 0);
    await feed(nid, "ph", 6.6, 10);
    const [open] = await openOf(sys.id, "ph_adjust");
    expect(open!.text).not.toContain("calibrate");
  });
});
