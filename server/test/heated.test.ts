import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import type { Sql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../src/db/schema.js";
import {
  envReading,
  equipment,
  equipmentServes,
  extDevice,
  extMapping,
  lightBeside,
  system,
  vessel,
} from "../src/db/schema.js";
import { gearOf, heatedBy } from "../src/gear/reach.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { ok, room, vessel: newVessel, pot, plant } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

type Pick = { type: string; id: string };
/** A heater (or other kind) in `roomId` with stored picks, written straight to the tables. */
async function heater(roomId: string, picks: Pick[], extra: Partial<typeof equipment.$inferInsert> = {}) {
  const [e] = await t.db
    .insert(equipment)
    .values({
      locationId: roomId,
      kind: "heater",
      name: `Heater ${Math.random().toString(36).slice(2, 6)}`,
      watts: 20,
      hoursPerDay: 24,
      ...extra,
    })
    .returning();
  for (const p of picks)
    await t.db.insert(equipmentServes).values({ equipmentId: e!.id, targetType: p.type, targetId: p.id });
  return e!;
}
const inArea = async (roomId: string, name: string) =>
  ((await ok("POST", "/api/areas", { location_id: roomId, name }, 201)) as { id: string }).id;
const heated = async (...targets: { type: "vessel" | "system" | "plant" | "batch"; id: string }[]) =>
  heatedBy(t.db, targets);
const one = async (type: "vessel" | "system" | "plant" | "batch", id: string) =>
  (await heated({ type, id })).get(`${type}:${id}`) ?? null;
const newBatch = async (vessel_id: string) => {
  const p = (await ok(
    "POST",
    "/api/packets",
    { species_id: "capsicum-annuum", count_kind: "exact", count: 10 },
    201,
  )) as {
    id: string;
  };
  return (await ok("POST", "/api/seed-batches", { vessel_id, packet_id: p.id, sown_count: 10 }, 201)) as { id: string };
};

describe("heatedBy", () => {
  it("a heater with a pick on a vessel heats it", async () => {
    const r = await room();
    const v = await newVessel(r);
    const h = await heater(r, [{ type: "vessel", id: v.id }], { setpointC: 27 });
    expect(await one("vessel", v.id)).toMatchObject({ equipment_id: h.id, name: h.name, setpoint_c: 27 });
  });

  it("a heater with a pick on a system heats it", async () => {
    const r = await room();
    const s = await pot(r);
    const h = await heater(r, [{ type: "system", id: s.id }]);
    expect((await one("system", s.id))?.equipment_id).toBe(h.id);
  });

  it("a heater reaching an area heats the vessels and systems in that area", async () => {
    const r = await room();
    const a = await inArea(r, "Shelf");
    const v = await newVessel(r);
    const s = await pot(r);
    const outside = await newVessel(r);
    await t.db.update(vessel).set({ areaId: a }).where(eq(vessel.id, v.id));
    await t.db.update(system).set({ areaId: a }).where(eq(system.id, s.id));
    const h = await heater(r, [{ type: "area", id: a }]);
    expect((await one("vessel", v.id))?.equipment_id).toBe(h.id);
    expect((await one("system", s.id))?.equipment_id).toBe(h.id);
    expect(await one("vessel", outside.id)).toBeNull();
  });

  it("a whole-room heater gives no badge", async () => {
    const r = await room();
    const v = await newVessel(r);
    await heater(r, [], { wholeRoom: true });
    expect(await one("vessel", v.id)).toBeNull();
  });

  it("a retired heater gives no badge", async () => {
    const r = await room();
    const v = await newVessel(r);
    await heater(r, [{ type: "vessel", id: v.id }], { status: "retired", retiredAt: new Date() });
    expect(await one("vessel", v.id)).toBeNull();
  });

  it("a light with a pick gives no badge", async () => {
    const r = await room();
    const v = await newVessel(r);
    await heater(r, [{ type: "vessel", id: v.id }], { kind: "light" });
    expect(await one("vessel", v.id)).toBeNull();
  });

  it("beside tags do not heat", async () => {
    const r = await room();
    const v = await newVessel(r);
    const h = await heater(r, [{ type: "vessel", id: v.id }]);
    const other = await newVessel(r);
    await t.db.insert(lightBeside).values({ equipmentId: h.id, targetType: "vessel", targetId: other.id });
    expect(await one("vessel", other.id)).toBeNull();
  });

  it("a heater in another room does not heat a thing that moved away", async () => {
    const v = await newVessel(await room());
    await heater(await room(), [{ type: "vessel", id: v.id }]);
    expect(await one("vessel", v.id)).toBeNull();
  });

  it("a batch is heated by its vessel", async () => {
    const r = await room();
    const v = await newVessel(r);
    const b = await newBatch(v.id);
    const h = await heater(r, [{ type: "vessel", id: v.id }]);
    expect((await one("batch", b.id))?.equipment_id).toBe(h.id);
  });

  it("a plant is heated by its vessel, its system, or its own pick", async () => {
    const r = await room();
    const v = await newVessel(r);
    const inVessel = await plant({ type: "vessel", id: v.id }, { name: "A" });
    const s = await pot(r);
    const inSystem = await plant({ type: "site", id: s.sites[0]!.id }, { name: "B" });
    const hv = await heater(r, [{ type: "vessel", id: v.id }]);
    const hs = await heater(r, [{ type: "system", id: s.id }]);
    expect((await one("plant", inVessel.id))?.equipment_id).toBe(hv.id);
    expect((await one("plant", inSystem.id))?.equipment_id).toBe(hs.id);
    const lone = await newVessel(r);
    const own = await plant({ type: "vessel", id: lone.id }, { name: "C" });
    const hp = await heater(r, [{ type: "plant", id: own.id }]);
    expect((await one("plant", own.id))?.equipment_id).toBe(hp.id);
  });

  it("a plant with no home and no pick is not heated", async () => {
    const r = await room();
    const v = await newVessel(r);
    const p = await plant({ type: "vessel", id: v.id }, { name: "Gone" });
    await heater(r, [{ type: "vessel", id: v.id }]);
    expect((await one("plant", p.id))?.name).toBeTruthy();
    await ok("POST", `/api/plants/${p.id}/end`, { status: "composted" }, 200);
    expect(await one("plant", p.id)).toBeNull();
    // An unplaced plant, and one that doesn't exist, answer nothing.
    expect(await one("plant", crypto.randomUUID())).toBeNull();
  });

  it("with two heaters the nearest direct pick wins and the choice is stable by name", async () => {
    const r = await room();
    const a = await inArea(r, "Rack");
    const v = await newVessel(r);
    await t.db.update(vessel).set({ areaId: a }).where(eq(vessel.id, v.id));
    await heater(r, [{ type: "area", id: a }], { name: "Aaa area" });
    const direct2 = await heater(r, [{ type: "vessel", id: v.id }], { name: "Mmm" });
    const direct1 = await heater(r, [{ type: "vessel", id: v.id }], { name: "Bbb" });
    expect((await one("vessel", v.id))?.equipment_id).toBe(direct1.id);
    await t.db.update(equipment).set({ status: "retired", retiredAt: new Date() }).where(eq(equipment.id, direct1.id));
    expect((await one("vessel", v.id))?.equipment_id).toBe(direct2.id);
  });

  it("heated carries the setpoint and the latest probe and its time", async () => {
    const r = await room();
    const v = await newVessel(r);
    const h = await heater(r, [{ type: "vessel", id: v.id }]);
    expect(await one("vessel", v.id)).toMatchObject({ setpoint_c: null, probe_c: null, probe_time: null });
    await t.db.insert(envReading).values({ targetType: "equipment", targetId: h.id, metric: "probe_c", value: 25.5 });
    await t.db.update(equipment).set({ setpointC: 26 }).where(eq(equipment.id, h.id));
    const got = await one("vessel", v.id);
    expect(got).toMatchObject({ setpoint_c: 26, probe_c: 25.5 });
    expect(got?.probe_time).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("heatedBy answers 30 targets in a constant number of queries", async () => {
    const r = await room();
    const make = async (n: number) => {
      const out: { type: "vessel" | "system" | "plant" | "batch"; id: string }[] = [];
      for (let i = 0; i < n; i++) {
        const v = await newVessel(r);
        await heater(r, [{ type: "vessel", id: v.id }]);
        out.push({ type: "vessel", id: v.id });
        out.push({ type: "batch", id: (await newBatch(v.id)).id });
        out.push({ type: "plant", id: (await plant({ type: "vessel", id: v.id }, { name: "P" })).id });
        out.push({ type: "system", id: (await pot(r)).id });
      }
      return out;
    };
    const count = async (targets: Parameters<typeof heatedBy>[1]) => {
      let n = 0;
      const db = drizzle((t.db as unknown as { $client: Sql }).$client, {
        schema,
        logger: { logQuery: () => void n++ },
      });
      const res = await heatedBy(db, targets);
      return { n, size: res.size };
    };
    const few = await count(await make(1));
    const many = await count((await make(8)).slice(0, 30));
    expect(many.size).toBeGreaterThan(few.size);
    expect(many.n).toBe(few.n);
  });
});

describe("gearOf", () => {
  const gear = async (type: "vessel" | "system" | "plant" | "batch", id: string) =>
    (await gearOf(t.db, [{ type, id }])).get(`${type}:${id}`)?.gear ?? [];

  it("lists own, area and whole-room equipment of the five kinds, by kind then nearest", async () => {
    const r = await room();
    const a = await inArea(r, "Bench");
    const v = await newVessel(r);
    await t.db.update(vessel).set({ areaId: a }).where(eq(vessel.id, v.id));
    const roomHeat = await heater(r, [], { wholeRoom: true, setpointC: 22 });
    const mat = await heater(r, [{ type: "vessel", id: v.id }], { setpointC: 27 });
    const lamp = await heater(r, [{ type: "area", id: a }], { kind: "light", setpointC: 9 });
    const fan = await heater(r, [{ type: "vessel", id: v.id }], { kind: "fan" });
    await heater(r, [{ type: "vessel", id: v.id }], { kind: "tool" });
    await heater(r, [{ type: "vessel", id: v.id }], { kind: "pump", status: "retired", retiredAt: new Date() });
    const got = await gear("vessel", v.id);
    expect(got.map((x) => [x.equipment_id, x.kind, x.whole_room, x.setpoint_c])).toEqual([
      [lamp.id, "light", false, null],
      [mat.id, "heater", false, 27],
      [roomHeat.id, "heater", true, 22],
      [fan.id, "fan", false, null],
    ]);
    expect((await one("vessel", v.id))?.equipment_id).toBe(mat.id);
  });

  it("a whole-room heater shows as gear but does not make a thing heated", async () => {
    const r = await room();
    const v = await newVessel(r);
    await heater(r, [], { wholeRoom: true });
    expect(await gear("vessel", v.id)).toHaveLength(1);
    expect(await one("vessel", v.id)).toBeNull();
  });

  it("a plant has its own pick, its pot's and the room's", async () => {
    const r = await room();
    const v = await newVessel(r);
    const p = await plant({ type: "vessel", id: v.id }, { name: "Own" });
    const own = await heater(r, [{ type: "plant", id: p.id }], { name: "Zzz" });
    const pots = await heater(r, [{ type: "vessel", id: v.id }], { name: "Aaa" });
    const rooms = await heater(r, [], { wholeRoom: true, name: "Bbb" });
    expect((await gear("plant", p.id)).map((x) => x.equipment_id)).toEqual([own.id, pots.id, rooms.id]);
  });

  it("says off only when a fresh plug reading does", async () => {
    const r = await room();
    const v = await newVessel(r);
    const h = await heater(r, [{ type: "vessel", id: v.id }]);
    const off = async () => (await gear("vessel", v.id))[0]?.off;
    expect(await off()).toBe(false);
    const [d] = await t.db.insert(extDevice).values({ name: "Plug", topic: "test/gear-plug" }).returning();
    const [m] = await t.db
      .insert(extMapping)
      .values({
        deviceId: d!.id,
        metric: "on",
        targetType: "equipment",
        targetId: h.id,
        lastValue: 0,
        lastAt: new Date(),
      })
      .returning();
    expect(await off()).toBe(true);
    await t.db
      .update(extMapping)
      .set({ lastAt: new Date(0) })
      .where(eq(extMapping.id, m!.id));
    expect(await off()).toBe(false);
  });
});
