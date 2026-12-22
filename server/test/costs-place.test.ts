import { parseLocalTime, todayIn } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { nowOn } from "../src/costs/engine.js";
import { scopeMoney } from "../src/costs/scope.js";
import { costSummary } from "../src/costs/summary.js";
import { systemCosts } from "../src/costs/system.js";
import { placement, plant } from "../src/db/schema.js";
import { buildFixture, type Fixture, NOW } from "./costsFixture.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let f: Fixture;
const MONTH = { from: "2026-11-01", to: "2026-11-26" };
const TODAY = "2026-11-26";
const NOWHERE = "00000000-0000-4000-8000-000000000000";

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  f = await buildFixture(t);
});
afterAll(() => t?.close());

const summary = (room?: string) => costSummary(t.db, t.app.config, MONTH, { now: NOW, room });
const sum = (ns: number[]) => ns.reduce((a, n) => a + n, 0);

describe("costSummary for one room", () => {
  it("every room and No room add up to the whole home", async () => {
    const all = await summary();
    const rooms = await Promise.all(all.by_room.flatMap((r) => (r.room_id ? [summary(r.room_id)] : [])));
    const noRoom = rooms[0]!.place!.no_room_minor;
    expect(sum(rooms.map((r) => r.spent_minor)) + noRoom).toBe(all.spent_minor);
    expect(sum(rooms.map((r) => r.grown_minor))).toBeLessThanOrEqual(all.grown_minor);
    expect(sum(rooms.map((r) => r.electricity_minor))).toBeCloseTo(all.electricity_minor, 0);
    expect(sum(rooms.map((r) => r.kwh))).toBeCloseTo(all.kwh, 6);
    for (const r of rooms) {
      expect(r.spent_minor).toBe(r.bought_minor + r.electricity_minor);
      expect(sum(r.by_kind.map((k) => k.minor))).toBe(r.spent_minor);
      expect(r.place!.all_minor).toBe(all.spent_minor);
    }
  });

  it("is that room's row of the whole home, with each purchase's part of its whole", async () => {
    const all = await summary();
    const s = await summary(f.living);
    expect(s.spent_minor).toBe(all.by_room.find((r) => r.room_id === f.living)!.minor);
    expect(s.place).toMatchObject({ id: f.living, name: "Living room", no_room_minor: 25139 + 3297 });
    expect(s.by_room).toEqual([]);
    expect(s.electricity).toEqual([]);
    expect(sum(s.purchases.map((p) => p.part_minor!))).toBe(s.bought_minor);
    for (const p of s.purchases) expect(p.part_minor!).toBeLessThanOrEqual(p.total_minor);
  });

  it("a room that isn't there is not found", async () => {
    for (const id of [NOWHERE, "nope"]) await expect(summary(id)).rejects.toThrow("No such room");
  });
});

describe("systemCosts", () => {
  const costs = (from: string | null) => systemCosts(t.db, t.app.config, f.toteA.id, { from, to: TODAY }, TODAY);

  it("counts as the system's Money card does", async () => {
    const card = await scopeMoney(t.db, t.app.config, { type: "system", id: f.toteA.id }, TODAY);
    const month = await costs("2026-11-01");
    expect(month.total_minor).toBe(card.month_minor);
    expect((await costs(null)).total_minor).toBe(card.lifetime_minor);
    expect(month.place).toMatchObject({ name: "Tote A", room: "Grow tent", room_id: f.grow });
    expect(sum(month.parts.map((p) => p.minor))).toBe(month.total_minor);
    expect(month.electricity.map((e) => e.equipment_id)).toEqual([f.led]);
    expect(month.electricity[0]!.also).toHaveLength(1);
  });

  it("a system that isn't there is not found", async () => {
    for (const id of [NOWHERE, "nope"])
      await expect(systemCosts(t.db, t.app.config, id, MONTH, TODAY)).rejects.toThrow("No such system");
  });

  it("takes the id in capitals too", async () => {
    const lower = await costs(null);
    expect(lower.total_minor).toBeGreaterThan(0);
    expect(await systemCosts(t.db, t.app.config, f.toteA.id.toUpperCase(), { from: null, to: TODAY }, TODAY)).toEqual(
      lower,
    );
  });
});

describe("a harvest logged after its plant ended", () => {
  it("still counts for the room and system it grew in", async () => {
    const system = () => systemCosts(t.db, t.app.config, f.toteA.id, MONTH, TODAY);
    const before = [await system(), await summary(f.grow)].map((s) => [s.grown_minor, s.grown]);
    expect(before[0]![0]).toBe(1980);
    // Basil 1 was harvested on the 23rd at 10:00.
    const ended = parseLocalTime("2026-11-21T09:00", "Europe/Warsaw")!;
    await t.db.update(plant).set({ status: "dead", endedAt: ended }).where(eq(plant.id, f.basil[0]!));
    await t.db.update(placement).set({ validTo: ended }).where(eq(placement.plantId, f.basil[0]!));
    expect([await system(), await summary(f.grow)].map((s) => [s.grown_minor, s.grown])).toEqual(before);
    expect((await summary(f.living)).grown_minor).toBe(0);
  });
});

describe("nowOn", () => {
  it("counts today up to now, any other day up to its noon", () => {
    const tz = "Europe/Warsaw";
    expect(nowOn(tz, todayIn(tz, NOW), NOW)).toEqual(NOW);
    expect(nowOn(tz, "2026-11-25", NOW)).toEqual(new Date("2026-11-25T11:00:00Z"));
  });
});
