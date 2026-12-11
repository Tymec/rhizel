import { parseLocalTime } from "@rhizel/shared";
import { asc, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attribute } from "../src/costs/engine.js";
import { area, energyPrice, equipment, equipmentPeriod, equipmentServes, system, vessel } from "../src/db/schema.js";
import { reachChanged, syncPeriods } from "../src/gear/reach.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { room, tote, vessel: tray, ok } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const newArea = async (locationId: string, name = `Shelf ${Math.random()}`) =>
  (await t.db.insert(area).values({ locationId, name }).returning())[0]!.id;
const lamp = async (locationId: string, extra: object = {}) =>
  (await ok(
    "POST",
    "/api/equipment",
    { location_id: locationId, kind: "light", name: "Lamp", watts: 45, hours_per_day: 16, ...extra },
    201,
  )) as { id: string };
const pickArea = (equipmentId: string, areaId: string) =>
  t.db.insert(equipmentServes).values({ equipmentId, targetType: "area", targetId: areaId });
const periods = (equipmentId: string) =>
  t.db
    .select()
    .from(equipmentPeriod)
    .where(eq(equipmentPeriod.equipmentId, equipmentId))
    .orderBy(asc(equipmentPeriod.startsAt), asc(equipmentPeriod.id));
const latest = async (equipmentId: string) => (await periods(equipmentId)).at(-1)!;
const sorted = (xs: { type: string; id: string }[]) =>
  [...xs].sort((a, b) => `${a.type}:${a.id}`.localeCompare(`${b.type}:${b.id}`));

describe("reach", () => {
  it("an area pick reaches the area's live systems and vessels, never the area", async () => {
    const r = await room();
    const shelf = await newArea(r);
    const a = await tote(r);
    const v = await tray(r);
    const old = await tote(r);
    const gone = await tray(r);
    await t.db.update(system).set({ areaId: shelf }).where(eq(system.id, a.id));
    await t.db.update(vessel).set({ areaId: shelf }).where(eq(vessel.id, v.id));
    await t.db.update(system).set({ areaId: shelf, status: "retired" }).where(eq(system.id, old.id));
    await t.db.update(vessel).set({ areaId: shelf, status: "archived" }).where(eq(vessel.id, gone.id));
    const l = await lamp(r);
    await pickArea(l.id, shelf);
    await syncPeriods(t.db, [l.id]);
    expect(sorted((await latest(l.id)).serves)).toEqual(
      sorted([
        { type: "system", id: a.id },
        { type: "vessel", id: v.id },
      ]),
    );
  });

  it("a whole-room device reaches nothing in its periods (a room cost)", async () => {
    const r = await room();
    const a = await tote(r);
    const l = await lamp(r, { serves: [{ type: "system", id: a.id }] });
    await t.db.update(equipment).set({ wholeRoom: true }).where(eq(equipment.id, l.id));
    await syncPeriods(t.db, [l.id]);
    expect((await latest(l.id)).serves).toEqual([]);
  });

  it("reachChanged adds a period only when the expansion changed", async () => {
    const r = await room();
    const shelf = await newArea(r);
    const a = await tote(r);
    const b = await tote(r);
    await t.db.update(system).set({ areaId: shelf }).where(eq(system.id, a.id));
    const l = await lamp(r);
    await pickArea(l.id, shelf);
    await syncPeriods(t.db, [l.id]);
    const n = (await periods(l.id)).length;
    await reachChanged(t.db, { areas: [shelf] });
    expect(await periods(l.id)).toHaveLength(n);
    // b steps onto the shelf: found through b's current area.
    await t.db.update(system).set({ areaId: shelf }).where(eq(system.id, b.id));
    await reachChanged(t.db, { systems: [b.id] });
    expect(await periods(l.id)).toHaveLength(n + 1);
    // a steps off: only the old area finds the lamp.
    await t.db.update(system).set({ areaId: null }).where(eq(system.id, a.id));
    await reachChanged(t.db, { systems: [a.id] });
    expect(await periods(l.id)).toHaveLength(n + 1);
    await reachChanged(t.db, { systems: [a.id], areas: [shelf] });
    expect(await periods(l.id)).toHaveLength(n + 2);
    expect((await latest(l.id)).serves).toEqual([{ type: "system", id: b.id }]);
  });

  it("the costs engine's fallback (no periods) splits over the area's members", async () => {
    const TZ = "UTC";
    const r = await room();
    const shelf = await newArea(r);
    const a = await tote(r);
    const v = await tray(r);
    await t.db.update(system).set({ areaId: shelf }).where(eq(system.id, a.id));
    await t.db.update(vessel).set({ areaId: shelf }).where(eq(vessel.id, v.id));
    const [e] = await t.db
      .insert(equipment)
      .values({ locationId: r, kind: "light", name: "Old lamp", watts: 50, hoursPerDay: 10, inUseSince: "2026-11-01" })
      .returning();
    await pickArea(e!.id, shelf);
    expect(
      (await t.db.select({ n: count() }).from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, e!.id)))[0]!.n,
    ).toBe(0);
    await t.db.insert(energyPrice).values({ fromOn: "2026-11-01", perKwh: 1 }).onConflictDoNothing();
    const got = (
      await attribute(t.db, TZ, { from: "2026-11-01", to: "2026-11-02" }, parseLocalTime("2026-11-02T20:00", TZ)!)
    ).filter((x) => x.ref.equipment_id === e!.id);
    expect(got.length).toBeGreaterThan(0);
    expect(new Set(got.map((x) => `${x.first.type}:${x.first.id}`))).toEqual(
      new Set([`system:${a.id}`, `vessel:${v.id}`]),
    );
  });
});
