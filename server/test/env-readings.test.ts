import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { envReading } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tote, plant, vessel, pot } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const post = (body: object) => api("POST", "/api/env-readings", body);
const lamp = async (r: string, extra: object = {}) =>
  ok("POST", "/api/equipment", { location_id: r, kind: "light", name: "Lamp", whole_room: true, ...extra }, 201);
const count = async (type: string, id: string) =>
  (await t.db.select().from(envReading).where(eq(envReading.targetId, id))).filter((r) => r.targetType === type).length;

describe("env readings", () => {
  it("pairing: lux on things, probe on equipment only", async () => {
    const r = await room();
    const v = await vessel(r);
    const p = await plant({ type: "vessel", id: v.id });
    const e = await lamp(r);
    expect((await post({ target_type: "equipment", target_id: e.id, metric: "lux", value: 5 })).statusCode).toBe(400);
    expect((await post({ target_type: "plant", target_id: p.id, metric: "probe_c", value: 25 })).statusCode).toBe(400);
    expect((await post({ target_type: "vessel", target_id: v.id, metric: "probe_c", value: 25 })).statusCode).toBe(400);
    expect((await post({ target_type: "batch", target_id: v.id, metric: "probe_c", value: 25 })).statusCode).toBe(400);
    await ok(
      "POST",
      "/api/env-readings",
      { target_type: "equipment", target_id: e.id, metric: "probe_c", value: 25 },
      201,
    );
    await ok("POST", "/api/env-readings", { target_type: "plant", target_id: p.id, metric: "lux", value: 5 }, 201);
  });

  it("range edges, back-dating yes, future no", async () => {
    const r = await room();
    const v = await vessel(r);
    const lux = (value: number, time?: string) =>
      post({ target_type: "vessel", target_id: v.id, metric: "lux", value, time });
    expect((await lux(200000)).statusCode).toBe(201);
    expect((await lux(0)).statusCode).toBe(201);
    expect((await lux(200001)).statusCode).toBe(400);
    expect((await lux(-1)).statusCode).toBe(400);
    expect((await lux(5, "2026-01-01T10:00:00Z")).statusCode).toBe(201);
    expect((await lux(5, new Date(Date.now() + 2 * 60_000).toISOString())).statusCode).toBe(201);
    expect((await lux(5, new Date(Date.now() + 10 * 60_000).toISOString())).statusCode).toBe(400);
    const e = await lamp(r);
    expect((await post({ target_type: "equipment", target_id: e.id, metric: "probe_c", value: 61 })).statusCode).toBe(
      400,
    );
    expect((await post({ target_type: "equipment", target_id: e.id, metric: "probe_c", value: -10 })).statusCode).toBe(
      201,
    );
  });

  it("a tray's batch reads as its vessel, with the lamps' state at the time", async () => {
    const r = await room();
    const v = await vessel(r);
    const e = await lamp(r, { level: 20, on_at: "06:00", off_at: "22:00" });
    const packet = await ok(
      "POST",
      "/api/packets",
      { species_id: "capsicum-annuum", count_kind: "exact", count: 20 },
      201,
    );
    const batch = await ok("POST", "/api/seed-batches", { vessel_id: v.id, packet_id: packet.id, sown_count: 4 }, 201);
    const rd = await ok(
      "POST",
      "/api/env-readings",
      { target_type: "batch", target_id: batch.id, metric: "lux", value: 23000 },
      201,
    );
    expect(rd).toMatchObject({ target_type: "vessel", target_id: v.id, value: 23000 });
    expect(rd.lights).toEqual([
      { equipment_id: e.id, name: "Lamp", level: 20, level_max: 100, on_at: "06:00", off_at: "22:00" },
    ]);
    const other = await vessel(await room());
    const none = await ok(
      "POST",
      "/api/env-readings",
      { target_type: "vessel", target_id: other.id, metric: "lux", value: 1 },
      201,
    );
    expect(none.lights).toEqual([]);
  });

  it("lists newest first with paging, and deletes", async () => {
    const r = await room();
    const v = await vessel(r);
    for (const d of ["2026-03-01", "2026-03-02", "2026-03-03"]) {
      await ok(
        "POST",
        "/api/env-readings",
        { target_type: "vessel", target_id: v.id, metric: "lux", value: 1, time: `${d}T10:00:00Z` },
        201,
      );
    }
    const q = `target_type=vessel&target_id=${v.id}&metric=lux`;
    const all = await ok("GET", `/api/env-readings?${q}`);
    expect(all.map((x: { time: string }) => x.time.slice(0, 10))).toEqual(["2026-03-03", "2026-03-02", "2026-03-01"]);
    const page = await ok("GET", `/api/env-readings?${q}&limit=1&before=${all[0].time}`);
    expect(page).toHaveLength(1);
    expect(page[0].time.slice(0, 10)).toBe("2026-03-02");
    await ok("DELETE", `/api/env-readings/${all[0].id}`, undefined, 204);
    expect((await api("DELETE", `/api/env-readings/${all[0].id}`)).statusCode).toBe(404);
    expect(await ok("GET", `/api/env-readings?${q}`)).toHaveLength(2);
  });

  it("unknown target is refused", async () => {
    expect(
      (await post({ target_type: "plant", target_id: crypto.randomUUID(), metric: "lux", value: 1 })).statusCode,
    ).toBe(404);
  });

  it("deleting an area or equipment removes its readings; retiring a system and ending a plant keep them", async () => {
    const r = await room();
    const a = await ok("POST", "/api/areas", { location_id: r, name: "Shelf" }, 201);
    const e = await lamp(r);
    const s = await tote(r);
    const p = await plant({ type: "site", id: s.sites.at(-1)!.id });
    const reading = (target_type: string, target_id: string, metric = "lux") =>
      ok("POST", "/api/env-readings", { target_type, target_id, metric, value: 5 }, 201);
    await reading("area", a.id);
    await reading("equipment", e.id, "probe_c");
    await reading("system", s.id);
    await reading("plant", p.id);
    await ok("DELETE", `/api/areas/${a.id}`, undefined, 204);
    await ok("DELETE", `/api/equipment/${e.id}`);
    expect([await count("area", a.id), await count("equipment", e.id)]).toEqual([0, 0]);
    await ok("POST", `/api/plants/${p.id}/end`, { status: "dead" });
    expect(await count("plant", p.id)).toBe(1);
    await ok("POST", `/api/systems/${s.id}/retire`, {});
    expect(await count("system", s.id)).toBe(1);
  });

  it("area and equipment views carry their reading count", async () => {
    const r = await room();
    const a = await ok("POST", "/api/areas", { location_id: r, name: "Shelf" }, 201);
    const e = await lamp(r);
    expect([a.reading_count, e.reading_count]).toEqual([0, 0]);
    for (const [target_type, target_id, metric] of [
      ["area", a.id, "lux"],
      ["area", a.id, "lux"],
      ["equipment", e.id, "probe_c"],
    ] as const)
      await ok("POST", "/api/env-readings", { target_type, target_id, metric, value: 5 }, 201);
    const areas = await ok("GET", `/api/areas?location_id=${r}`);
    expect(areas.find((x: { id: string }) => x.id === a.id).reading_count).toBe(2);
    expect((await ok("GET", `/api/equipment/${e.id}`)).reading_count).toBe(1);
  });

  it("a pot's lamp is listed for a plant in it", async () => {
    const r = await room();
    const s = await pot(r);
    const e = await lamp(r, { whole_room: false, serves: [{ type: "system", id: s.id }], level: 50 });
    const p = await plant({ type: "site", id: s.sites[0]!.id });
    const rd = await ok(
      "POST",
      "/api/env-readings",
      { target_type: "plant", target_id: p.id, metric: "lux", value: 9000 },
      201,
    );
    expect(rd.lights.map((l: { equipment_id: string }) => l.equipment_id)).toEqual([e.id]);
  });
});
