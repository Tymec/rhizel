import type { CareStatus, PlantView, ScopeCareView, TaskView } from "@rhizel/shared";
import { todayIn } from "@rhizel/shared";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, careRule, extMapping, task } from "../src/db/schema.js";
import { timezoneFor } from "../src/settings/service.js";
import { careApi } from "./careHelpers.js";
import { addDevice, addMapping } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { potNode } from "./nodeHelpers.js";

// MQ: a device's soil moisture on a soil pot decides its watering as a pot node's probe does; a stale one decides
// nothing (the interval runs), a watching node wins, and nothing of it reaches safety or the nodes.

let t: TestApp;
const h = careApi(() => t);
let today = "";

beforeAll(async () => {
  t = await makeTestApp({ nodes: true, species: true });
  today = todayIn(await timezoneFor(t.db, t.app.config));
});
afterAll(async () => {
  await t?.close();
});

const MIN = 60_000;
let topics = 0;

/** A soil pot with a plant, and a device reading its soil moisture (on the pot, or on the plant). */
async function soilPot(on: "system" | "plant" = "system", staleAfterS = 3600) {
  const pot = await h.pot(await h.room(), { name: `Soil pot ${++topics}` });
  const plant = await h.plant({ type: "site", id: pot.sites[0]!.id });
  const deviceId = await addDevice(t.db, { topic: `soil/${topics}`, name: `Soil sensor ${topics}`, staleAfterS });
  const mappingId = await addMapping(t.db, {
    deviceId,
    metric: "soil_moisture",
    path: "soil",
    target: on === "system" ? { type: "system", id: pot.id } : { type: "plant", id: plant.id },
  });
  return { systemId: pot.id, plantId: plant.id, deviceId, mappingId };
}

/** A value as the writer stores and announces it, `ago` ms before now. */
async function value(p: { mappingId: string; deviceId: string; systemId: string }, v: number, ago = 0) {
  const at = new Date(Date.now() - ago);
  await t.db.update(extMapping).set({ lastValue: v, lastAt: at }).where(eq(extMapping.id, p.mappingId));
  t.app.bus.emit({
    type: "ext_value",
    mappingId: p.mappingId,
    deviceId: p.deviceId,
    target: { type: "system", id: p.systemId },
    metric: "soil_moisture",
    value: v,
    at,
  });
  await t.app.external.soil.settled();
}

const readingTasks = (systemId: string) =>
  t.db
    .select()
    .from(task)
    .where(and(eq(task.scopeType, "system"), eq(task.scopeId, systemId), eq(task.source, "reading")));
const openOn = async (systemId: string) => (await readingTasks(systemId)).filter((x) => x.state === "open");

const overdue = (systemId: string) =>
  t.db
    .update(careRule)
    .set({ anchorAt: new Date("2020-01-01T00:00:00Z") })
    .where(and(eq(careRule.scopeType, "system"), eq(careRule.scopeId, systemId), eq(careRule.kind, "water")));
const intervalTask = async (systemId: string) =>
  ((await h.ok("GET", "/api/tasks?days=7")) as TaskView[]).find(
    (x) => x.source === "rule" && x.kind === "water" && x.scope.type === "system" && x.scope.id === systemId,
  );
const watchOf = async (systemId: string): Promise<CareStatus["watch"]> => {
  const groups = (await h.ok("GET", `/api/care/status?scope_type=system&scope_id=${systemId}`)) as ScopeCareView[];
  return groups[0]!.kinds.find((k) => k.kind === "water")?.watch;
};

describe("device soil moisture", () => {
  it("is read only on a soil pot or a plant potted in one", async () => {
    const room = await h.room();
    const tote = await h.tote(room);
    const inTote = await h.plant({ type: "site", id: tote.sites[0]!.id });
    const pot = await h.pot(room);
    const inPot = await h.plant({ type: "site", id: pot.sites[0]!.id });
    const add = (target_type: string, target_id: string) =>
      h.api("POST", "/api/external/devices", {
        name: `Probe ${++topics}`,
        topic: `soil/check/${topics}`,
        readings: [{ path: "soil", metric: "soil_moisture", target_type, target_id }],
      });
    for (const [type, id] of [
      ["system", tote.id],
      ["plant", inTote.id],
    ] as const) {
      const res = await add(type, id);
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain("soil pot");
    }
    expect((await add("area", room)).statusCode).toBe(400);
    expect((await add("system", pot.id)).statusCode).toBe(201);
    expect((await add("plant", inPot.id)).statusCode).toBe(201);
  });

  it("a fresh dry value opens Water due today; recovering closes it and moves the interval's anchor", async () => {
    const p = await soilPot();
    await value(p, 35);
    expect(await openOn(p.systemId)).toHaveLength(0);
    await value(p, 27);
    const [open] = await openOn(p.systemId);
    expect(open).toMatchObject({
      kind: "water",
      due: today,
      metric: "soil_moisture",
      text: "Dry now · 27 %, dry at 30 %",
    });
    const [line] = await t.db
      .select()
      .from(activity)
      .where(and(eq(activity.action, "task.open"), eq(activity.entryId, open!.id)));
    expect(line).toMatchObject({ actorLabel: "Sensor check" });
    expect(line!.reason).toMatchObject({ metric: "soil_moisture", value: 27, dry_pct: 30, via: "device" });
    // Newer value in the text, no second task.
    await value(p, 26);
    expect((await openOn(p.systemId)).map((x) => x.text)).toEqual(["Dry now · 26 %, dry at 30 %"]);

    await value(p, 50);
    expect(await openOn(p.systemId)).toHaveLength(0);
    const [closed] = await readingTasks(p.systemId);
    expect(closed).toMatchObject({ state: "done", closedBy: "sensor" });
    const [rule] = await t.db
      .select()
      .from(careRule)
      .where(and(eq(careRule.scopeType, "system"), eq(careRule.scopeId, p.systemId), eq(careRule.kind, "water")));
    expect(rule!.anchorAt!.getTime()).toBeGreaterThan(Date.now() - MIN);
  });

  it("on the plant counts for its pot", async () => {
    const p = await soilPot("plant");
    await value(p, 20);
    expect(await openOn(p.systemId)).toHaveLength(1);
  });

  it("fresh: watches the pot and hides the interval; the plant shows its dry level", async () => {
    const p = await soilPot();
    await overdue(p.systemId);
    expect(await intervalTask(p.systemId)).toBeDefined();
    await value(p, 60);
    expect(await intervalTask(p.systemId)).toBeUndefined();
    expect(await watchOf(p.systemId)).toEqual({
      state: "watched",
      kind: "water",
      node_id: p.deviceId,
      node_name: expect.stringMatching(/^Soil sensor/),
      reason: null,
      since: null,
      source: "device",
    });
    const plant = (await h.ok("GET", `/api/plants/${p.plantId}`)) as PlantView;
    expect(plant.dry_level).toMatchObject({ pct: 30, suggestion: null });
    expect(plant.soil_moisture).toEqual({
      value: 60,
      unit: "%",
      at: expect.any(String),
      calibrated: null,
      source: "device",
      node_id: null,
      entity_id: null,
      device_id: p.deviceId,
      device_name: expect.stringMatching(/^Soil sensor/),
      stale: false,
    });
  });

  it("stale: opens nothing and the interval runs as if no device were there", async () => {
    const p = await soilPot("system", 600);
    await overdue(p.systemId);
    // Heard 20 minutes ago, quiet past its 10 minutes.
    await value(p, 10, 20 * MIN);
    expect(await openOn(p.systemId)).toHaveLength(0);
    expect(await intervalTask(p.systemId)).toBeDefined();
    expect(await watchOf(p.systemId)).toMatchObject({ state: "schedule", reason: "offline", source: "device" });
    // The plant's card shows it as an older reading, never as fresh.
    expect(((await h.ok("GET", `/api/plants/${p.plantId}`)) as PlantView).soil_moisture).toMatchObject({
      value: 10,
      source: "device",
      stale: true,
    });
    // A switched-off device is not read at all.
    await t.db.execute(sql`update ext_device set enabled = false where id = ${p.deviceId}::uuid`);
    await value(p, 10);
    expect(await openOn(p.systemId)).toHaveLength(0);
    expect(await intervalTask(p.systemId)).toBeDefined();
    expect(await watchOf(p.systemId)).toBeUndefined();
    expect(((await h.ok("GET", `/api/plants/${p.plantId}`)) as PlantView).soil_moisture).toBeNull();
  });

  it("a pot node watching the pot decides: the device's value is ignored", async () => {
    const n = await potNode(t, { potType: "soil_pot" });
    await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
      VALUES (now(), ${n.nodeId}, 'soil_moisture', 55, 'ok')`);
    const deviceId = await addDevice(t.db, { topic: `soil/node/${++topics}`, name: "Second opinion" });
    const mappingId = await addMapping(t.db, {
      deviceId,
      metric: "soil_moisture",
      target: { type: "system", id: n.systemId },
    });
    await value({ mappingId, deviceId, systemId: n.systemId }, 5);
    expect(await openOn(n.systemId)).toHaveLength(0);
    expect(await watchOf(n.systemId)).toMatchObject({ state: "watched", node_id: n.nodeId });
    expect((await watchOf(n.systemId))?.source).toBeUndefined();
    // The card shows the probe that decides.
    expect(((await h.ok("GET", `/api/plants/${n.plantId}`)) as PlantView).soil_moisture).toMatchObject({
      value: 55,
      source: "node",
      node_id: n.nodeId,
      device_name: null,
    });
  });

  it("a probe that isn't watching: a fresh device reading decides and shows on the plant", async () => {
    const n = await potNode(t, { potType: "soil_pot" });
    await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
      VALUES (now(), ${n.nodeId}, 'soil_moisture', 70, 'uncalibrated')`);
    const plantView = async () => ((await h.ok("GET", `/api/plants/${n.plantId}`)) as PlantView).soil_moisture;
    expect(await plantView()).toMatchObject({ value: 70, source: "node", calibrated: false });
    const deviceId = await addDevice(t.db, { topic: `soil/node/${++topics}`, name: "Spare sensor" });
    const mappingId = await addMapping(t.db, {
      deviceId,
      metric: "soil_moisture",
      target: { type: "system", id: n.systemId },
    });
    await value({ mappingId, deviceId, systemId: n.systemId }, 33);
    expect(await watchOf(n.systemId)).toMatchObject({ state: "watched", source: "device" });
    expect(await plantView()).toMatchObject({
      value: 33,
      source: "device",
      device_name: "Spare sensor",
      calibrated: null,
      stale: false,
    });
  });

  it("changes nothing safety or the nodes show", async () => {
    // A watching node: an unwatched pot's Water task (which a device may open) lights its node's attention, as any
    // care task due on the pot does; that is care, not node health.
    const n = await potNode(t, { potType: "soil_pot" });
    await t.db.execute(sql`INSERT INTO sample (time, node_id, entity_id, value, quality)
      VALUES (now(), ${n.nodeId}, 'soil_moisture', 55, 'ok')`);
    const snapshot = async () => ({
      safety: await h.ok("GET", "/api/safety"),
      node: await h.ok("GET", `/api/nodes/${n.nodeId}`),
      nodes: await h.ok("GET", "/api/nodes"),
      samples: await t.db.execute(sql`select count(*)::int as n from sample`),
    });
    const before = await snapshot();
    const p = await soilPot();
    for (const v of [5, 80, 5]) await value(p, v);
    // The node's own pot too: it watches, so the value changes nothing there either.
    const deviceId = await addDevice(t.db, { topic: `soil/guard/${++topics}` });
    const mappingId = await addMapping(t.db, {
      deviceId,
      metric: "soil_moisture",
      target: { type: "system", id: n.systemId },
    });
    await value({ mappingId, deviceId, systemId: n.systemId }, 5);
    expect(await snapshot()).toEqual(before);
  });
});
