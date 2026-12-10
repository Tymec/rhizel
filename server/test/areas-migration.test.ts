import { readFileSync } from "node:fs";
import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { area, equipment, equipmentPeriod, equipmentServes, lightBeside, system, vessel } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { room, tote, vessel: tray } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

/** The backfill at the end of 0026: fans with nothing picked become whole-room fans. */
const backfill = readFileSync(new URL("../drizzle/0026_areas.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter((s) => s.includes('UPDATE "equipment"'));

/** Postgres's own error code under Drizzle's wrapper. */
async function pgCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    return err.cause?.code ?? err.code;
  }
  return undefined;
}

describe("0026 whole-room backfill", () => {
  it("flips only fans with nothing picked, retired ones too, and leaves periods alone", async () => {
    expect(backfill).toHaveLength(1);
    const r = await room();
    const a = await tote(r);
    const add = async (kind: "fan" | "light", extra: Partial<typeof equipment.$inferInsert> = {}) => {
      const [row] = await t.db
        .insert(equipment)
        .values({ locationId: r, kind, name: `${kind} ${Math.random()}`, watts: 10, hoursPerDay: 12, ...extra })
        .returning();
      return row!.id;
    };
    const roomFan = await add("fan");
    const pickedFan = await add("fan");
    await t.db.insert(equipmentServes).values({ equipmentId: pickedFan, targetType: "system", targetId: a.id });
    const emptyLight = await add("light");
    const retiredFan = await add("fan", { status: "retired", retiredAt: new Date() });
    await t.db.insert(equipmentPeriod).values({ equipmentId: roomFan, active: true, power: "fixed", serves: [] });

    const periods = async () => (await t.db.select({ n: count() }).from(equipmentPeriod))[0]!.n;
    const before = await periods();
    const flags = async () =>
      Object.fromEntries(
        (await t.db.select({ id: equipment.id, w: equipment.wholeRoom }).from(equipment)).map((e) => [e.id, e.w]),
      );
    for (let i = 0; i < 2; i++) {
      for (const s of backfill) await t.db.execute(sql.raw(s));
      const f = await flags();
      expect([f[roomFan], f[pickedFan], f[emptyLight], f[retiredFan]]).toEqual([true, false, false, true]);
      expect(await periods()).toBe(before);
    }
  });
});

describe("area keys", () => {
  it("systems and vessels start with no area", async () => {
    const r = await room();
    const s = await tote(r);
    const v = await tray(r);
    const [sr] = await t.db.select({ a: system.areaId }).from(system).where(eq(system.id, s.id));
    const [vr] = await t.db.select({ a: vessel.areaId }).from(vessel).where(eq(vessel.id, v.id));
    expect([sr!.a, vr!.a]).toEqual([null, null]);
  });

  it("the composite key keeps an item's area in its room", async () => {
    const roomA = await room();
    const roomB = await room();
    const [inA] = await t.db.insert(area).values({ locationId: roomA, name: "Shelf" }).returning();
    const [inB] = await t.db.insert(area).values({ locationId: roomB, name: "Shelf" }).returning();
    const s = await tote(roomA);
    const v = await tray(roomA);
    // FK violation: an area of another room.
    expect(await pgCode(t.db.update(system).set({ areaId: inB!.id }).where(eq(system.id, s.id)))).toBe("23503");
    expect(await pgCode(t.db.update(vessel).set({ areaId: inB!.id }).where(eq(vessel.id, v.id)))).toBe("23503");
    await t.db.update(system).set({ areaId: inA!.id }).where(eq(system.id, s.id));
    await t.db.update(vessel).set({ areaId: inA!.id }).where(eq(vessel.id, v.id));
    // Moving rooms without clearing the area is refused.
    expect(await pgCode(t.db.update(system).set({ locationId: roomB }).where(eq(system.id, s.id)))).toBe("23503");
    expect(await pgCode(t.db.update(vessel).set({ locationId: roomB }).where(eq(vessel.id, v.id)))).toBe("23503");
    // In one statement with the area cleared (or replaced) it passes.
    await t.db.update(system).set({ locationId: roomB, areaId: null }).where(eq(system.id, s.id));
    await t.db.update(vessel).set({ locationId: roomB, areaId: inB!.id }).where(eq(vessel.id, v.id));
    // An area that still holds something can't be deleted under it.
    expect(await pgCode(t.db.delete(area).where(eq(area.id, inB!.id)))).toBe("23503");
  });

  it("area names are unique per room, ignoring case", async () => {
    const roomA = await room();
    const roomB = await room();
    await t.db.insert(area).values({ locationId: roomA, name: "Shelf" });
    expect(await pgCode(t.db.insert(area).values({ locationId: roomA, name: "shelf" }))).toBe("23505");
    await t.db.insert(area).values({ locationId: roomB, name: "shelf" });
    expect(await pgCode(t.db.insert(area).values({ locationId: roomA, name: "Sill", kind: "attic" }))).toBe("23514");
  });

  it("a beside tag goes with its light", async () => {
    const r = await room();
    const s = await tote(r);
    const [lamp] = await t.db.insert(equipment).values({ locationId: r, kind: "light", name: "Lamp" }).returning();
    await t.db.insert(lightBeside).values({ equipmentId: lamp!.id, targetType: "system", targetId: s.id });
    expect(
      await pgCode(t.db.insert(lightBeside).values({ equipmentId: lamp!.id, targetType: "area", targetId: s.id })),
    ).toBe("23514");
    await t.db.delete(equipment).where(eq(equipment.id, lamp!.id));
    expect(await t.db.select().from(lightBeside).where(eq(lightBeside.equipmentId, lamp!.id))).toEqual([]);
  });
});
