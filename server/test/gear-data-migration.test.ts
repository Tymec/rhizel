import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { envReading, equipment, equipmentPeriod } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { room } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

async function pgCode(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (e) {
    const err = e as { code?: string; cause?: { code?: string } };
    return err.cause?.code ?? err.code;
  }
  return undefined;
}

describe("0029 gear data", () => {
  it("is additive only", () => {
    const sql = readFileSync(new URL("../drizzle/0029_gear_data.sql", import.meta.url), "utf8");
    expect(sql).not.toMatch(/\b(UPDATE|DELETE|DROP|NOT NULL.*ADD COLUMN)\b/i);
    for (const line of sql.split("\n").filter((l) => l.includes("ADD COLUMN"))) expect(line).not.toMatch(/NOT NULL/);
  });

  it("rows written as before leave every new column null", async () => {
    const r = await room();
    const [e] = await t.db
      .insert(equipment)
      .values({ locationId: r, kind: "light", name: "Old", watts: 40, hoursPerDay: 16 })
      .returning();
    await t.db
      .insert(equipmentPeriod)
      .values({ equipmentId: e!.id, active: true, power: "fixed", watts: 40, hoursPerDay: 16 });
    const [row] = await t.db.select().from(equipment).where(eq(equipment.id, e!.id));
    expect([
      row!.level,
      row!.levelMax,
      row!.measuredLevel,
      row!.onAt,
      row!.offAt,
      row!.setpointC,
      row!.measuredWatts,
    ]).toEqual([null, null, null, null, null, null, null]);
    const [p] = await t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, e!.id));
    expect(p!.usedWatts).toBeNull();
  });

  it("the checks refuse bad raw writes", async () => {
    const r = await room();
    const add = (v: Partial<typeof equipment.$inferInsert>) =>
      pgCode(t.db.insert(equipment).values({ locationId: r, kind: "light", name: "x", ...v }));
    const CHECK = "23514";
    expect(await add({ level: 0, levelMax: 100 })).toBe(CHECK);
    expect(await add({ level: 60, levelMax: 50 })).toBe(CHECK);
    expect(await add({ level: 5 })).toBe(CHECK);
    expect(await add({ levelMax: 1 })).toBe(CHECK);
    expect(await add({ onAt: "06:00" })).toBe(CHECK);
    expect(await add({ onAt: "06:00", offAt: "06:00" })).toBe(CHECK);
    expect(await add({ setpointC: 50 })).toBe(CHECK);
    expect(await add({ measuredWatts: 0 })).toBe(CHECK);
    expect(
      await add({ level: 20, levelMax: 100, onAt: "22:00", offAt: "06:00", setpointC: 27, measuredWatts: 41 }),
    ).toBeUndefined();
  });

  it("env_reading round-trips jsonb and refuses unknown targets and metrics", async () => {
    const id = crypto.randomUUID();
    const data = { lights: [{ equipment_id: id, level: 20 }] };
    const [row] = await t.db
      .insert(envReading)
      .values({ targetType: "plant", targetId: id, metric: "lux", value: 23000, data })
      .returning();
    expect(row!.data).toEqual(data);
    expect(
      await pgCode(t.db.insert(envReading).values({ targetType: "batch", targetId: id, metric: "lux", value: 1 })),
    ).toBe("23514");
    expect(
      await pgCode(t.db.insert(envReading).values({ targetType: "plant", targetId: id, metric: "ph", value: 1 })),
    ).toBe("23514");
  });
});
