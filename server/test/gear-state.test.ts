import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { energyDays } from "../src/costs/engine.js";
import { equipmentPeriod } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const make = async (extra: object = {}, kind = "light") =>
  ok("POST", "/api/equipment", { location_id: await room(), kind, name: "Lamp", ...extra }, 201);
const periods = (id: string) =>
  t.db.select().from(equipmentPeriod).where(eq(equipmentPeriod.equipmentId, id)).orderBy(asc(equipmentPeriod.startsAt));
const refused = async (id: string, body: object) => {
  const r = await api("PATCH", `/api/equipment/${id}`, body);
  expect(r.statusCode).toBe(400);
  return r.json().error.message as string;
};

describe("gear state", () => {
  it("creates a light with level, times and watts: hours from the times, used watts from the level", async () => {
    const e = await make({ watts: 200, level: 20, on_at: "06:00", off_at: "22:00", hours_per_day: 3 });
    expect(e).toMatchObject({
      level: 20,
      level_max: 100,
      on_at: "06:00",
      off_at: "22:00",
      hours_per_day: 16,
      used_watts: 40,
    });
    const [p] = await periods(e.id);
    expect(p).toMatchObject({ watts: 200, usedWatts: 40, hoursPerDay: 16 });
  });

  it("refuses a first level on equipment with watts unless watts are sent too", async () => {
    const e = await make({ watts: 40, hours_per_day: 16 });
    const msg = await refused(e.id, { level: 20 });
    expect(msg).toMatch(/40 W/);
    expect(msg).toMatch(/full power/);
    const now = new Date();
    const before = await energyDays(t.db, "UTC", { from: null, to: "2999-01-01" }, now);
    const kwhBefore = before.filter((d) => d.equipment_id === e.id).at(-1)!.kwh;
    const fixed = await ok("PATCH", `/api/equipment/${e.id}`, { level: 20, watts: 200 });
    expect(fixed).toMatchObject({ watts: 200, level: 20, used_watts: 40 });
    const after = await energyDays(t.db, "UTC", { from: null, to: "2999-01-01" }, now);
    expect(after.filter((d) => d.equipment_id === e.id).at(-1)!.kwh).toBeCloseTo(kwhBefore, 6);
  });

  it("allows a first level when there are no watts, and later level changes freely", async () => {
    const e = await make({});
    await ok("PATCH", `/api/equipment/${e.id}`, { level: 20 });
    const w = await make({ watts: 100, level: 50 });
    const r = await ok("PATCH", `/api/equipment/${w.id}`, { level: 25 });
    expect(r.used_watts).toBe(25);
  });

  it("fans take speeds, heaters a set point, other kinds refuse them", async () => {
    const fan = await make({ watts: 200, level: 3, level_max: 4 }, "fan");
    expect(fan).toMatchObject({ level: 3, level_max: 4, used_watts: 150 });
    expect(
      (await api("POST", "/api/equipment", { location_id: fan.location_id, kind: "fan", name: "F", level: 1 }))
        .statusCode,
    ).toBe(400);
    const heater = await make({ setpoint_c: 27 }, "heater");
    expect(heater.setpoint_c).toBe(27);
    expect(await refused(fan.id, { setpoint_c: 20 })).toMatch(/heaters/);
    expect(await refused(heater.id, { level: 5 })).toMatch(/lights and fans/);
    expect(await refused(heater.id, { on_at: "06:00", off_at: "07:00" })).toMatch(/lights/);
  });

  it("times: both or neither, not equal, across midnight", async () => {
    const e = await make({});
    expect(await refused(e.id, { on_at: "06:00" })).toMatch(/both/);
    expect(await refused(e.id, { on_at: "06:00", off_at: "06:00" })).toMatch(/same/);
    const r = await ok("PATCH", `/api/equipment/${e.id}`, { on_at: "22:00", off_at: "06:00" });
    expect(r.hours_per_day).toBe(8);
    const cleared = await ok("PATCH", `/api/equipment/${e.id}`, { on_at: null, off_at: null });
    expect(cleared).toMatchObject({ on_at: null, hours_per_day: 8 });
  });

  it("a kind change clears what the new kind lacks and keeps measured watts", async () => {
    const e = await make({ level: 20, on_at: "06:00", off_at: "22:00", measured_watts: 41 });
    expect(e.measured_level).toBe(20);
    const r = await ok("PATCH", `/api/equipment/${e.id}`, { kind: "fan", level_max: 4, level: 2 });
    expect(r).toMatchObject({ kind: "fan", on_at: null, off_at: null, measured_watts: 41 });
    const pump = await ok("PATCH", `/api/equipment/${e.id}`, { kind: "pump" });
    expect(pump).toMatchObject({
      level: null,
      level_max: null,
      measured_level: null,
      measured_watts: 41,
      used_watts: 41,
    });
  });

  it("a fan's speed steps don't become a light's dim level; a fan in percent keeps it", async () => {
    const fan = await make({ level: 2, level_max: 4 }, "fan");
    const light = await ok("PATCH", `/api/equipment/${fan.id}`, { kind: "light" });
    expect(light).toMatchObject({ kind: "light", level: null, level_max: null });
    const pct = await make({ level: 60, level_max: 100 }, "fan");
    expect(await ok("PATCH", `/api/equipment/${pct.id}`, { kind: "light" })).toMatchObject({
      level: 60,
      level_max: 100,
    });
  });

  it("measured watts scale with a later level and start a period; measuring again returns to the estimate", async () => {
    const e = await make({ watts: 200, hours_per_day: 10, level: 20 });
    const m = await ok("PATCH", `/api/equipment/${e.id}`, { measured_watts: 41 });
    expect(m).toMatchObject({ measured_watts: 41, measured_level: 20, used_watts: 41 });
    const up = await ok("PATCH", `/api/equipment/${e.id}`, { level: 30 });
    expect(up.used_watts).toBeCloseTo(61.5, 6);
    expect((await periods(e.id)).map((p) => p.usedWatts)).toEqual([40, 41, 61.5]);
    const back = await ok("PATCH", `/api/equipment/${e.id}`, { measured_watts: null });
    expect(back).toMatchObject({ measured_watts: null, measured_level: null, used_watts: 60 });
  });

  it("a set point or time change that leaves energy alone adds no period", async () => {
    const h = await make({ watts: 50, hours_per_day: 10 }, "heater");
    await ok("PATCH", `/api/equipment/${h.id}`, { setpoint_c: 30 });
    expect(await periods(h.id)).toHaveLength(1);
    const l = await make({ watts: 50, on_at: "06:00", off_at: "22:00" });
    await ok("PATCH", `/api/equipment/${l.id}`, { on_at: "07:00", off_at: "23:00" });
    expect(await periods(l.id)).toHaveLength(1);
  });

  it("retire and restore keep the fields", async () => {
    const e = await make({ level: 20, on_at: "06:00", off_at: "22:00" });
    await ok("POST", `/api/equipment/${e.id}/retire`, {});
    const r = await ok("POST", `/api/equipment/${e.id}/restore`, {});
    expect(r).toMatchObject({ level: 20, on_at: "06:00", off_at: "22:00" });
  });

  it("latest probe: the newest reading on a heater, null otherwise", async () => {
    const h = await make({ setpoint_c: 27 }, "heater");
    expect(h.latest_probe).toBeNull();
    for (const [time, value] of [
      ["2026-03-01T10:00:00Z", 24],
      ["2026-03-02T10:00:00Z", 25.5],
    ] as const)
      await ok(
        "POST",
        "/api/env-readings",
        { target_type: "equipment", target_id: h.id, metric: "probe_c", value, time },
        201,
      );
    const list = await ok("GET", `/api/equipment?location_id=${h.location_id}`);
    expect(list[0].latest_probe).toEqual({ value: 25.5, time: "2026-03-02T10:00:00.000Z", source: "hand" });
    const l = await make({});
    expect(l.latest_probe).toBeNull();
  });

  it("records the changes in Activity", async () => {
    const e = await make({ watts: 10 });
    await ok("PATCH", `/api/equipment/${e.id}`, { level: 50, watts: 20, on_at: "06:00", off_at: "20:00" });
    const act = await ok("GET", "/api/activity?limit=5");
    const entry = act.entries.find((a: { action: string }) => a.action === "equipment.update");
    expect(JSON.stringify(entry)).toContain("schedule");
    expect(JSON.stringify(entry)).toContain("level");
  });
});
