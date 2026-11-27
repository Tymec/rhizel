import { readFileSync } from "node:fs";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { equipment, equipmentPeriod, equipmentServes } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { room, tote } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

/** The backfill statements at the end of 0020: equipment made before periods existed gets them. */
const backfill = readFileSync(new URL("../drizzle/0020_costs.sql", import.meta.url), "utf8")
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter((s) => s.startsWith('INSERT INTO "equipment_period"'));

it("0020 backfills one period per equipment, and an off one from its retired time", async () => {
  expect(backfill).toHaveLength(2);
  const r = await room();
  const a = await tote(r);
  const created = new Date("2026-10-01T08:00:00Z");
  const retiredAt = new Date("2026-11-05T15:00:00Z");
  const [on] = await t.db
    .insert(equipment)
    .values({ locationId: r, kind: "light", name: "Old light", watts: 40, hoursPerDay: 12, createdAt: created })
    .returning();
  await t.db.insert(equipmentServes).values({ equipmentId: on!.id, targetType: "system", targetId: a.id });
  const [off] = await t.db
    .insert(equipment)
    .values({
      locationId: r,
      kind: "fan",
      name: "Old fan",
      watts: 5,
      hoursPerDay: 24,
      createdAt: created,
      status: "retired",
      retiredAt,
    })
    .returning();
  await t.db.delete(equipmentPeriod);
  for (const s of backfill) await t.db.execute(sql.raw(s));

  const of = (id: string) =>
    t.db
      .select()
      .from(equipmentPeriod)
      .where(eq(equipmentPeriod.equipmentId, id))
      .orderBy(asc(equipmentPeriod.startsAt));
  expect(await of(on!.id)).toEqual([
    expect.objectContaining({
      startsAt: created,
      active: true,
      power: "fixed",
      watts: 40,
      hoursPerDay: 12,
      serves: [{ type: "system", id: a.id }],
    }),
  ]);
  expect((await of(off!.id)).map((p) => [p.startsAt, p.active, p.watts])).toEqual([
    [created, true, 5],
    [retiredAt, false, 5],
  ]);
});
