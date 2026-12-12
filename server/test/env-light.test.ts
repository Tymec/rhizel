import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { envReading } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, plant, vessel, tote } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  // A species with a lux and a dli range for fruiting, and none for seedling.
  const { source: _s, edited: _e, ...doc } = await ok("GET", "/api/species/capsicum-chinense");
  await ok(
    "POST",
    "/api/species",
    {
      ...doc,
      id: "lux-test",
      names: { ...doc.names, common: "Lux test" },
      profiles: {
        ...doc.profiles,
        default: { ...doc.profiles.default, lux: undefined, dli: undefined },
        fruiting: { ...doc.profiles.fruiting, lux: [20000, 35000], dli: [20, 30] },
        seedling: {},
      },
    },
    201,
  );
});
afterAll(() => t?.close());

const DAY = 86_400_000;
const lux = (target_type: string, target_id: string, value: number, ago = 0, extra: object = {}) =>
  ok(
    "POST",
    "/api/env-readings",
    {
      target_type,
      target_id,
      metric: "lux",
      value,
      time: new Date(Date.now() - ago * DAY - 1000).toISOString(),
      ...extra,
    },
    201,
  );
const light = (type: string, id: string) => ok("GET", `/api/light?type=${type}&id=${id}`);
const lamp = (r: string, extra: object = {}) =>
  ok(
    "POST",
    "/api/equipment",
    { location_id: r, kind: "light", name: "Lamp", whole_room: true, hours_per_day: 16, ...extra },
    201,
  );

describe("a plant's light", () => {
  it("newest reading wins, ties go to the most specific", async () => {
    const r = await room();
    const v = await vessel(r);
    const p = await plant({ type: "vessel", id: v.id }, { species_id: "lux-test", stage: "fruiting" });
    await lux("vessel", v.id, 10000, 3);
    await lux("plant", p.id, 12000, 5);
    expect((await light("plant", p.id)).light).toMatchObject({ lux: 10000, from: { type: "vessel", name: "Tray" } });
    await lux("vessel", v.id, 15000, 1);
    expect((await light("plant", p.id)).light.lux).toBe(15000);
    const at = new Date(Date.now() - 1000).toISOString();
    await lux("plant", p.id, 21000, 0, { time: at });
    await lux("vessel", v.id, 22000, 0, { time: at });
    expect((await light("plant", p.id)).light).toMatchObject({ lux: 21000, from: { type: "plant" } });
  });

  it("stale after 30 days: date kept, no verdict", async () => {
    const r = await room();
    const v = await vessel(r);
    const p = await plant({ type: "vessel", id: v.id }, { species_id: "lux-test", stage: "fruiting" });
    await lux("vessel", v.id, 25000, 29);
    expect((await light("plant", p.id)).light).toMatchObject({ stale: false, verdict: "in_range" });
    await t.db.delete(envReading).where(eq(envReading.targetId, v.id));
    const old = await lux("vessel", v.id, 25000, 31);
    expect((await light("plant", p.id)).light).toMatchObject({ stale: true, verdict: null, time: old.time });
  });

  it("verdict against the stage range, override, fallback and none", async () => {
    const r = await room();
    const v = await vessel(r);
    const p = await plant({ type: "vessel", id: v.id }, { species_id: "lux-test", stage: "fruiting" });
    await lux("plant", p.id, 10000);
    expect((await light("plant", p.id)).light).toMatchObject({
      range: [20000, 35000],
      range_from: "stage",
      verdict: "low",
    });
    await ok("PATCH", `/api/plants/${p.id}`, { care_overrides: { fruiting: { lux: [5000, 9000] } } });
    expect((await light("plant", p.id)).light).toMatchObject({
      range: [5000, 9000],
      range_from: "override",
      verdict: "high",
    });
    const m = await plant({ type: "vessel", id: v.id }, { species_id: "ficus-elastica", stage: "growing" });
    await lux("plant", m.id, 12000);
    expect((await light("plant", m.id)).light).toMatchObject({
      range: [10000, 20000],
      range_from: "light",
      verdict: "in_range",
    });
    const none = await plant({ type: "vessel", id: v.id }, { species_id: "lux-test", stage: "seedling" });
    await lux("plant", none.id, 12000);
    expect((await light("plant", none.id)).light).toMatchObject({ range: null, range_from: null, verdict: null });
  });

  it("DLI only with a reaching lamp that has hours; beside counts; windowsill has none", async () => {
    const r = await room();
    const v = await vessel(r);
    const p = await plant({ type: "vessel", id: v.id }, { species_id: "lux-test", stage: "fruiting" });
    await lux("plant", p.id, 23000);
    expect((await light("plant", p.id)).light).toMatchObject({ dli: null, dli_verdict: null });
    const e = await lamp(r, { whole_room: false, serves: [], hours_per_day: null });
    expect((await light("plant", p.id)).light.dli).toBeNull();
    const other = await vessel(r);
    await ok("PATCH", `/api/equipment/${e.id}`, { serves: [{ type: "vessel", id: other.id }], hours_per_day: 16 });
    expect((await light("plant", p.id)).light.dli).toBeNull();
    await ok("PATCH", `/api/equipment/${e.id}`, {
      serves: [
        { type: "vessel", id: other.id },
        { type: "vessel", id: v.id },
      ],
    });
    expect((await light("plant", p.id)).light).toMatchObject({ dli: 19, dli_range: [20, 30], dli_verdict: "low" });
  });

  it("changed_since after a lamp is dimmed", async () => {
    const r = await room();
    const v = await vessel(r);
    const p = await plant({ type: "vessel", id: v.id }, { species_id: "lux-test", stage: "fruiting" });
    const e = await lamp(r, { level: 20 });
    await lux("plant", p.id, 23000);
    expect((await light("plant", p.id)).light.changed_since).toBe(false);
    await ok("PATCH", `/api/equipment/${e.id}`, { level: 30 });
    expect((await light("plant", p.id)).light.changed_since).toBe(true);
  });

  it("changed_since compares a reading on the area with the lights reaching the area, not the plant", async () => {
    const r = await room();
    const a = await ok("POST", "/api/areas", { location_id: r, name: "Shelf" }, 201);
    const v = await vessel(r, { area_id: a.id });
    const p = await plant({ type: "vessel", id: v.id }, { species_id: "lux-test", stage: "fruiting" });
    // Lights the vessel but not the area: the area's reading never saw it, and that isn't a change.
    await lamp(r, { whole_room: false, serves: [{ type: "vessel", id: v.id }], level: 20 });
    const onArea = await lamp(r, { whole_room: false, serves: [{ type: "area", id: a.id }], level: 50 });
    await lux("area", a.id, 15000);
    expect((await light("plant", p.id)).light).toMatchObject({ from: { type: "area" }, changed_since: false });
    await ok("PATCH", `/api/equipment/${onArea.id}`, { level: 60 });
    expect((await light("plant", p.id)).light.changed_since).toBe(true);
  });

  it("vessel, system, batch and area answer with lux only; ended plant has none; unknown is 404", async () => {
    const r = await room();
    const v = await vessel(r);
    const s = await tote(r);
    const a = await ok("POST", "/api/areas", { location_id: r, name: "Shelf" }, 201);
    expect(await light("vessel", v.id)).toEqual({ lux: null });
    await lux("vessel", v.id, 4000);
    await lux("system", s.id, 5000);
    await lux("area", a.id, 6000);
    expect((await light("vessel", v.id)).lux.value).toBe(4000);
    expect((await light("system", s.id)).lux.value).toBe(5000);
    expect((await light("area", a.id)).lux.value).toBe(6000);
    const packet = await ok(
      "POST",
      "/api/packets",
      { species_id: "capsicum-annuum", count_kind: "exact", count: 20 },
      201,
    );
    const batch = await ok("POST", "/api/seed-batches", { vessel_id: v.id, packet_id: packet.id, sown_count: 4 }, 201);
    expect((await light("batch", batch.id)).lux.value).toBe(4000);
    const p = await plant({ type: "vessel", id: v.id }, { species_id: "lux-test", stage: "fruiting" });
    await lux("plant", p.id, 9000);
    await ok("POST", `/api/plants/${p.id}/end`, { status: "dead" });
    expect(await light("plant", p.id)).toEqual({ light: null });
    expect((await api("GET", `/api/light?type=plant&id=${crypto.randomUUID()}`)).statusCode).toBe(404);
  });
});

describe("GET /api/equipment/:id", () => {
  it("a light lists the newest lux on what it reaches; a heater its probe readings; month electricity", async () => {
    const r = await room();
    const v = await vessel(r);
    const e = await lamp(r, { whole_room: false, serves: [{ type: "vessel", id: v.id }], watts: 100 });
    await lux("vessel", v.id, 1000, 2);
    await lux("vessel", v.id, 3000, 1);
    const page = await ok("GET", `/api/equipment/${e.id}`);
    expect(page.readings.map((x: { value: number }) => x.value)).toEqual([3000]);
    expect(page).toHaveProperty("month_kwh");
    const h = await ok("POST", "/api/equipment", { location_id: r, kind: "heater", name: "Mat", setpoint_c: 27 }, 201);
    for (const value of [24, 25])
      await ok(
        "POST",
        "/api/env-readings",
        { target_type: "equipment", target_id: h.id, metric: "probe_c", value },
        201,
      );
    const hp = await ok("GET", `/api/equipment/${h.id}`);
    expect(hp.readings).toHaveLength(2);
    expect((await api("GET", `/api/equipment/${crypto.randomUUID()}`)).statusCode).toBe(404);
  });
});
