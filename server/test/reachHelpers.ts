import { addDays, todayIn } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { attribute } from "../src/costs/engine.js";
import { energyPrice, equipment, equipmentPeriod, equipmentServes } from "../src/db/schema.js";
import { syncPeriods } from "../src/gear/reach.js";
import type { TestApp } from "./helpers.js";

/** Cost-history checks for reach changes: days in UTC, "today" is the real today. */
export const TZ = "UTC";
export const today = () => todayIn(TZ);
export const yesterday = () => addDays(today(), -1);

/**
 * A 40 W x 10 h lamp in `roomId` whose stored scope is `picks` (areas included), its whole history moved back three
 * days so yesterday has a cost to compare. Electricity at 1.00 a kWh from long ago.
 */
export async function lampOn(t: TestApp, roomId: string, picks: { type: string; id: string }[], extra: object = {}) {
  await t.db.insert(energyPrice).values({ fromOn: "2020-01-01", perKwh: 1 }).onConflictDoNothing();
  const [e] = await t.db
    .insert(equipment)
    .values({
      locationId: roomId,
      kind: "light",
      name: `Lamp ${Math.random().toString(36).slice(2, 6)}`,
      watts: 40,
      hoursPerDay: 10,
      inUseSince: addDays(today(), -3),
      ...extra,
    })
    .returning();
  for (const p of picks)
    await t.db.insert(equipmentServes).values({ equipmentId: e!.id, targetType: p.type, targetId: p.id });
  await syncPeriods(t.db, [e!.id]);
  await t.db
    .update(equipmentPeriod)
    .set({ startsAt: new Date(Date.now() - 3 * 86_400_000) })
    .where(eq(equipmentPeriod.equipmentId, e!.id));
  return e!.id;
}

/** One day's electricity of one device, by where it first landed ("system:<id>" → minor units). */
export async function dayCost(t: TestApp, equipmentId: string, day: string): Promise<Record<string, number>> {
  const atoms = await attribute(t.db, TZ, { from: day, to: day }, new Date());
  const out: Record<string, number> = {};
  for (const a of atoms.filter((x) => x.ref.equipment_id === equipmentId)) {
    const k = `${a.first.type}:${a.first.id}`;
    out[k] = Math.round(((out[k] ?? 0) + a.minor) * 1e6) / 1e6;
  }
  return out;
}

/** The share each target gets of one day: 0.4 kWh at 1.00 = 40 minor, split evenly. */
export const split = (keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, Math.round((40 / keys.length) * 1e6) / 1e6]));
