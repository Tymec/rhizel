import { randomUUID } from "node:crypto";
import { addDays, EQUIPMENT_MESSAGES, type EquipmentView, parseLocalTime, todayIn } from "@rhizel/shared";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { energyDays, notCounted } from "../src/costs/engine.js";
import { costSummary } from "../src/costs/summary.js";
import { equipment, equipmentPeriod } from "../src/db/schema.js";
import { meteredFrom } from "../src/external/energy.js";
import { timezoneFor } from "../src/settings/service.js";
import { careApi } from "./careHelpers.js";
import { addDevice, addMapping } from "./extHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

/**
 * Energy counted by a plug (design: Energy from a plug, D13): watts averages held up to the device's stale time,
 * per local day; under half a day covered falls back to the estimate.
 */
const TZ = "Europe/Warsaw";
const at = (day: string, hhmm = "00:00", tz = TZ) => parseLocalTime(`${day}T${hhmm}`, tz)!;
const REAL_NOW = new Date();
/** A day a few days back: raw values are still kept and not yet compressed. */
const D = addDays(todayIn(TZ, REAL_NOW), -3);

let t: TestApp;
const { api, ok, room, tote } = careApi(() => t);
let roomId: string;

beforeAll(async () => {
  t = await makeTestApp();
  roomId = await room();
});
afterAll(async () => {
  await t?.close();
});

/** Equipment with one period from `since` (local midnight): metered with an estimate of `watts` x `hours`. */
async function plugged(
  name: string,
  o: { watts?: number | null; hours?: number | null; since?: string; periods?: { from: Date; power: string }[] } = {},
) {
  const watts = o.watts === undefined ? 60 : o.watts;
  const hours = o.hours === undefined ? 10 : o.hours;
  const [e] = await t.db
    .insert(equipment)
    .values({
      locationId: roomId,
      kind: "light",
      name,
      power: "metered",
      watts,
      hoursPerDay: hours,
      inUseSince: "2025-01-01",
    })
    .returning();
  const periods = o.periods ?? [{ from: at(o.since ?? "2025-01-01"), power: "metered" }];
  for (const p of periods)
    await t.db.insert(equipmentPeriod).values({
      equipmentId: e!.id,
      startsAt: p.from,
      active: true,
      power: p.power,
      watts,
      hoursPerDay: hours,
      usedWatts: watts,
      serves: [],
    });
  return e!.id;
}

async function plug(eq: string, staleAfterS = 7200) {
  const deviceId = await addDevice(t.db, { topic: `plug/${randomUUID()}`, name: "Plug", staleAfterS });
  return addMapping(t.db, { deviceId, metric: "watts", target: { type: "equipment", id: eq } });
}

/** Raw watts values every `step` from `from` (inclusive) to `to` (exclusive). */
async function samples(mappingId: string, eq: string, from: Date, to: Date, step: string, value: number) {
  await t.db.execute(sql`
    INSERT INTO ext_sample (time, mapping_id, target_type, target_id, metric, value)
    SELECT g, ${mappingId}::uuid, 'equipment', ${eq}::uuid, 'watts', ${value}
    FROM generate_series(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz - interval '1 ms',
      ${step}::interval) g`);
}

async function averages(
  table: "ext_sample_5m" | "ext_sample_1h",
  mappingId: string,
  eq: string,
  from: Date,
  to: Date,
  value: number,
) {
  const step = table === "ext_sample_5m" ? "5 minutes" : "1 hour";
  await t.db.execute(sql`
    INSERT INTO ${sql.raw(table)} (bucket, mapping_id, target_type, target_id, metric, avg, min, max, n)
    SELECT g, ${mappingId}::uuid, 'equipment', ${eq}::uuid, 'watts', ${value}, ${value}, ${value}, 1
    FROM generate_series(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz - interval '1 ms',
      ${step}::interval) g`);
}

const daysOf = async (eq: string, from: string, to = from, now = REAL_NOW, tz = TZ) =>
  (await energyDays(t.db, tz, { from, to }, now)).filter((r) => r.equipment_id === eq);

describe("metered energy", () => {
  it("100 W every 10 seconds for a day: 2.4 kWh, counted by the plug", async () => {
    const eq = await plugged("Every 10 s");
    const m = await plug(eq);
    await samples(m, eq, at(D), at(addDays(D, 1)), "10 seconds", 100);
    const [row] = await daysOf(eq, D);
    expect(row).toMatchObject({ day: D, metered: true, estimated: false });
    expect(row!.kwh).toBeGreaterThan(2.4 * 0.99);
    expect(row!.kwh).toBeLessThan(2.4 * 1.01);
    expect(row!.hours_per_day).toBeCloseTo(24, 6);
    expect(row!.watts).toBeCloseTo(100, 3);
  });

  it("a steady plug that reports once an hour is held: the same 2.4 kWh", async () => {
    const eq = await plugged("Hourly");
    const m = await plug(eq);
    await samples(m, eq, at(D), at(addDays(D, 1)), "1 hour", 100);
    const [row] = await daysOf(eq, D);
    expect(row).toMatchObject({ metered: true, estimated: false });
    expect(row!.kwh).toBeCloseTo(2.4, 6);
  });

  it("quiet half the day (stale 1 h): the estimate stands in, marked estimated", async () => {
    const eq = await plugged("Quiet");
    const m = await plug(eq, 3600);
    // 00:00 to 10:00, each held an hour: 11 hours known, under half.
    await samples(m, eq, at(D), at(D, "10:30"), "1 hour", 100);
    const [row] = await daysOf(eq, D);
    expect(row).toMatchObject({ metered: false, estimated: true, watts: 60, hours_per_day: 10 });
    expect(row!.kwh).toBeCloseTo(0.6, 9);
  });

  it("exactly half the day known counts the plug", async () => {
    const eq = await plugged("Half");
    const m = await plug(eq, 3600);
    await samples(m, eq, at(D), at(D, "11:30"), "1 hour", 100);
    const [row] = await daysOf(eq, D);
    expect(row).toMatchObject({ metered: true, estimated: false });
    expect(row!.kwh).toBeCloseTo(1.2, 6);
  });

  it("no watts reading and no estimate: no energy, listed as not counted; a placed plug clears that", async () => {
    const eq = await plugged("Bare", { watts: null, hours: null });
    expect(await daysOf(eq, D)).toEqual([]);
    expect((await notCounted(t.db)).find((n) => n.equipment_id === eq)?.reason).toBe("metered");
    await plug(eq);
    expect((await notCounted(t.db)).find((n) => n.equipment_id === eq)).toBeUndefined();
    // Placed but quiet, and no estimate: still nothing.
    expect(await daysOf(eq, D)).toEqual([]);
  });

  it("days before the switch keep the fixed estimate; the switch day is the plug's", async () => {
    const d0 = addDays(D, -3);
    const eq = await plugged("Switched", {
      periods: [
        { from: at(d0), power: "fixed" },
        { from: at(addDays(d0, 2), "18:00"), power: "metered" },
      ],
    });
    const m = await plug(eq);
    await samples(m, eq, at(addDays(d0, -1)), at(addDays(d0, 4)), "1 hour", 100);
    const rows = await daysOf(eq, d0, addDays(d0, 3));
    expect(rows.map((r) => [r.day, r.metered, r.estimated, Number(r.kwh.toFixed(6))])).toEqual([
      [d0, false, false, 0.6],
      [addDays(d0, 1), false, false, 0.6],
      [addDays(d0, 2), true, false, 2.4],
      [addDays(d0, 3), true, false, 2.4],
    ]);
  });

  it("two readings on one equipment add up; their held time counts once", async () => {
    const eq = await plugged("Two plugs");
    const a = await plug(eq);
    const b = await plug(eq);
    await samples(a, eq, at(D), at(addDays(D, 1)), "1 hour", 40);
    await samples(b, eq, at(D), at(addDays(D, 1)), "1 hour", 60);
    const [row] = await daysOf(eq, D);
    expect(row!.kwh).toBeCloseTo(2.4, 6);
    expect(row!.hours_per_day).toBeCloseTo(24, 6);
  });

  it("values of a reading that is gone hold for the default stale time", async () => {
    const eq = await plugged("Gone reading");
    await samples(randomUUID(), eq, at(D), at(addDays(D, 1)), "2 hours", 100);
    const [row] = await daysOf(eq, D);
    expect(row).toMatchObject({ metered: true });
    expect(row!.kwh).toBeCloseTo(2.4, 6);
  });

  it("today counts the hours so far", async () => {
    const eq = await plugged("Today");
    const m = await plug(eq);
    await samples(m, eq, at(D), at(D, "12:00"), "5 minutes", 100);
    const [row] = await daysOf(eq, D, D, at(D, "12:00"));
    expect(row).toMatchObject({ metered: true, estimated: false });
    expect(row!.kwh).toBeCloseTo(1.2, 6);
    expect(row!.hours_per_day).toBeCloseTo(12, 6);
  });

  it("a 25-hour day (clocks go back) from 5-minute averages: 2.5 kWh", async () => {
    const day = "2026-10-25";
    const eq = await plugged("Autumn", { since: "2026-10-01" });
    const m = await plug(eq);
    await averages("ext_sample_5m", m, eq, at(day), at(addDays(day, 1)), 100);
    expect(at(addDays(day, 1)).getTime() - at(day).getTime()).toBe(25 * 3_600_000);
    const [row] = await daysOf(eq, day);
    expect(row).toMatchObject({ metered: true });
    expect(row!.kwh).toBeCloseTo(2.5, 6);
    expect(row!.hours_per_day).toBeCloseTo(25, 6);
  });

  it("past a year, hourly averages", async () => {
    const day = "2025-06-01";
    const eq = await plugged("Old");
    const m = await plug(eq);
    await averages("ext_sample_1h", m, eq, at(day), at(addDays(day, 1)), 100);
    const [row] = await daysOf(eq, day);
    expect(row).toMatchObject({ metered: true });
    expect(row!.kwh).toBeCloseTo(2.4, 6);
  });

  it("an hour with 5-minute data ignores that hour's average", () => {
    const h = Date.parse("2026-06-01T10:00:00Z");
    const base = { equipmentId: "e", mappingId: "m", staleMs: 7_200_000 };
    // The pure part gets what the loader picked: here both, to show the hold stops at the next bucket.
    const got = meteredFrom(
      [
        { ...base, t: h, width: 300_000, watts: 100 },
        { ...base, t: h + 300_000, width: 300_000, watts: 200 },
      ],
      "UTC",
      new Date(h + 600_000),
    );
    const d = got.get("e")!.get("2026-06-01")!;
    expect(d.kwh).toBeCloseTo((100 * 5 + 200 * 5) / 60 / 1000, 9);
    expect(d.hours).toBeCloseTo(10 / 60, 9);
  });

  it("a year of 5-minute averages formats days, not buckets (no stall on the event loop)", () => {
    const start = Date.parse("2025-12-01T00:00:00Z");
    const buckets = Array.from({ length: 105_120 }, (_, i) => ({
      equipmentId: "e",
      mappingId: "m",
      t: start + i * 300_000,
      width: 300_000,
      watts: 60,
      staleMs: 7_200_000,
    }));
    const Real = Intl.DateTimeFormat;
    let made = 0;
    const Counting = function (this: unknown, ...args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
      made++;
      return new Real(...args);
    } as unknown as typeof Intl.DateTimeFormat;
    Object.assign(Counting, Real);
    Intl.DateTimeFormat = Counting;
    try {
      const got = meteredFrom(buckets, "Europe/Warsaw", new Date(start + 105_120 * 300_000));
      expect(got.get("e")!.size).toBe(366); // UTC midnight is 01:00 in Warsaw: one more local day
      // Across a DST change too: every day holds 24 hours (23 or 25 on the change days) of 60 W.
      for (const d of got.get("e")!.values()) expect(d.kwh).toBeCloseTo((60 * d.hours) / 1000, 6);
    } finally {
      Intl.DateTimeFormat = Real;
    }
    // A formatter per bucket made this take seconds; per day (local midnights) is fine.
    expect(made).toBeLessThan(5_000);
  });

  it("the cost summary counts metered and estimated days", async () => {
    const tz = await timezoneFor(t.db, t.app.config);
    const day = addDays(todayIn(tz, REAL_NOW), -3);
    const eq = await plugged("Summary", { since: "2025-01-01" });
    const m = await plug(eq);
    await samples(m, eq, at(day, "00:00", tz), at(addDays(day, 1), "00:00", tz), "1 hour", 100);
    const s = await costSummary(t.db, t.app.config, { from: addDays(day, -1), to: day }, { now: REAL_NOW });
    expect(s.electricity.find((e) => e.equipment_id === eq)).toMatchObject({ metered_days: 2, estimated_days: 1 });
  });
});

describe("power counted by its plug (API)", () => {
  it("is refused without a placed watts reading, allowed with one; the view shows the plug", async () => {
    const res = await api("POST", "/api/equipment", {
      location_id: roomId,
      kind: "light",
      name: "New plug light",
      power: "metered",
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe(EQUIPMENT_MESSAGES.meteredNeedsPlug);

    const e = (await ok(
      "POST",
      "/api/equipment",
      { location_id: roomId, kind: "light", name: "Lamp", power: "fixed", watts: 30, hours_per_day: 12 },
      201,
    )) as EquipmentView;
    expect(e.plug).toBeNull();
    const refused = await api("PATCH", `/api/equipment/${e.id}`, { power: "metered" });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error.message).toBe(EQUIPMENT_MESSAGES.meteredNeedsPlug);

    // An on/off reading alone is not enough.
    const deviceId = await addDevice(t.db, { topic: `plug/${randomUUID()}`, name: "Desk plug" });
    await addMapping(t.db, { deviceId, metric: "on", path: "state", target: { type: "equipment", id: e.id } });
    expect((await api("PATCH", `/api/equipment/${e.id}`, { power: "metered" })).statusCode).toBe(400);

    const w = await addMapping(t.db, {
      deviceId,
      metric: "watts",
      path: "power",
      target: { type: "equipment", id: e.id },
    });
    await t.db.execute(sql`UPDATE ext_mapping SET last_value = 42.5, last_at = now() WHERE id = ${w}::uuid`);
    await t.db.execute(sql`UPDATE ext_mapping SET last_value = 1, last_at = now() - interval '1 minute'
      WHERE device_id = ${deviceId}::uuid AND metric = 'on'`);
    const v = (await ok("PATCH", `/api/equipment/${e.id}`, { power: "metered" })) as EquipmentView;
    expect(v.power).toBe("metered");
    expect(v.plug).toMatchObject({ watts: 42.5, on: true, stale: false, device: "Desk plug" });

    // Its watts reading moves away: it stays metered (Costs lists it if there is no estimate either).
    await t.db.execute(sql`UPDATE ext_mapping SET target_type = NULL, target_id = NULL WHERE id = ${w}::uuid`);
    expect((await ok("PATCH", `/api/equipment/${e.id}`, { name: "Lamp 2" })).power).toBe("metered");
  });
});

describe("a heater's probe from a device", () => {
  it("shows on the heater and on what it warms when newer than the hand reading", async () => {
    const sys = await tote(roomId);
    const heater = (await ok(
      "POST",
      "/api/equipment",
      { location_id: roomId, kind: "heater", name: "Mat", power: "none", serves: [{ type: "system", id: sys.id }] },
      201,
    )) as EquipmentView;
    await ok(
      "POST",
      "/api/env-readings",
      {
        target_type: "equipment",
        target_id: heater.id,
        metric: "probe_c",
        value: 22,
        time: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      },
      201,
    );
    const hand = (await ok("GET", `/api/equipment/${heater.id}`)) as EquipmentView;
    expect(hand.latest_probe).toMatchObject({ value: 22, source: "hand" });

    const deviceId = await addDevice(t.db, { topic: `probe/${randomUUID()}`, name: "Mat probe" });
    const m = await addMapping(t.db, { deviceId, metric: "probe_c", target: { type: "equipment", id: heater.id } });
    await t.db.execute(sql`INSERT INTO ext_sample (time, mapping_id, target_type, target_id, metric, value)
      VALUES (now() - interval '10 minutes', ${m}::uuid, 'equipment', ${heater.id}::uuid, 'probe_c', 26.5)`);
    const dev = (await ok("GET", `/api/equipment/${heater.id}`)) as EquipmentView;
    expect(dev.latest_probe).toMatchObject({ value: 26.5, source: "device", stale: false });
    const view = await ok("GET", `/api/systems/${sys.id}`);
    expect(view.heated).toMatchObject({ equipment_id: heater.id, probe_c: 26.5 });
  });
});
