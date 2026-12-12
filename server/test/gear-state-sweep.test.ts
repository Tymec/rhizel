import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { energyDays } from "../src/costs/engine.js";
import { equipment, equipmentPeriod } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

/**
 * Every write that changes what a device draws goes through the periods: yesterday keeps its cost, today follows the
 * change. Each case backdates the device's first period to yesterday, acts, and reads both days from the engine.
 */
let t: TestApp;
const { ok, room } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

type Case = {
  name: string;
  make: object;
  kind?: string;
  act: (id: string, r: string) => Promise<unknown>;
  /** kWh today; null = not counted today. */
  today: number | null;
  newPeriod?: boolean;
};
const patch = (body: object) => (id: string) => ok("PATCH", `/api/equipment/${id}`, body);

const CASES: Case[] = [
  { name: "level change", make: { watts: 100, hours_per_day: 10, level: 50 }, act: patch({ level: 25 }), today: 0.25 },
  {
    name: "schedule change that changes hours",
    make: { watts: 100, on_at: "06:00", off_at: "16:00" },
    act: patch({ off_at: "12:00" }),
    today: 0.6,
  },
  {
    name: "schedule change with identical hours adds no period",
    make: { watts: 100, on_at: "06:00", off_at: "16:00" },
    act: patch({ on_at: "07:00", off_at: "17:00" }),
    today: 1,
    newPeriod: false,
  },
  {
    name: "measured watts set",
    make: { watts: 100, hours_per_day: 10 },
    act: patch({ measured_watts: 30 }),
    today: 0.3,
  },
  {
    name: "measured watts cleared",
    make: { watts: 100, hours_per_day: 10, measured_watts: 30 },
    act: patch({ measured_watts: null }),
    today: 1,
  },
  {
    name: "measured scales with a later level",
    make: { hours_per_day: 10, level: 20, measured_watts: 20 },
    act: patch({ level: 40 }),
    today: 0.4,
  },
  {
    name: "kind change that clears the level",
    make: { watts: 100, hours_per_day: 10, level: 50 },
    act: patch({ kind: "pump" }),
    today: 1,
  },
  { name: "power none", make: { watts: 100, hours_per_day: 10 }, act: patch({ power: "none" }), today: null },
  {
    name: "retire",
    make: { watts: 100, hours_per_day: 10 },
    act: (id) => ok("POST", `/api/equipment/${id}/retire`, {}),
    today: null,
  },
  {
    name: "watts edit after a level exists",
    make: { watts: 100, hours_per_day: 10, level: 50 },
    act: patch({ watts: 200 }),
    today: 1,
  },
  {
    name: "set point change alone",
    kind: "heater",
    make: { watts: 100, hours_per_day: 10, setpoint_c: 25 },
    act: patch({ setpoint_c: 30 }),
    today: 1,
    newPeriod: false,
  },
  {
    name: "moving room",
    make: { watts: 100, hours_per_day: 10, level: 50 },
    act: async (id) => patch({ location_id: await room() })(id),
    today: 0.5,
    newPeriod: false,
  },
];

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

describe("every gear change keeps past costs", () => {
  it.each(CASES)("$name", async (c) => {
    const r = await room();
    const e = await ok(
      "POST",
      "/api/equipment",
      { location_id: r, kind: c.kind ?? "light", name: "Dev", whole_room: true, ...c.make },
      201,
    );
    await t.db
      .update(equipment)
      .set({ inUseSince: dayKey(new Date(Date.now() - 3 * 86_400_000)) })
      .where(eq(equipment.id, e.id));
    await t.db
      .update(equipmentPeriod)
      .set({ startsAt: sql`now() - interval '30 hours'` })
      .where(eq(equipmentPeriod.equipmentId, e.id));
    const read = async () => {
      const rows = await energyDays(t.db, "UTC", { from: null, to: dayKey(new Date()) });
      return new Map(rows.filter((x) => x.equipment_id === e.id).map((x) => [x.day, x.kwh]));
    };
    const before = await read();
    const yesterday = dayKey(new Date(Date.now() - 86_400_000));
    const today = dayKey(new Date());
    const startKwh = before.get(yesterday);
    expect(startKwh).toBeDefined();
    const periodsBefore = (await t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, e.id)))
      .length;

    await c.act(e.id, r);

    const after = await read();
    expect(after.get(yesterday)).toBe(startKwh);
    if (c.today === null) expect(after.has(today)).toBe(false);
    else expect(after.get(today)).toBeCloseTo(c.today, 6);
    const periodsAfter = (await t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, e.id)))
      .length;
    expect(periodsAfter > periodsBefore).toBe(c.newPeriod ?? true);
  });
});
