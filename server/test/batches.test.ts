import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { plant } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";
import { packetFor } from "./packetHelpers.js";

let t: TestApp;
let room: string;
let tray: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  room = (await api("POST", "/api/locations", { name: "Shelf" })).json().id;
  tray = (
    await api("POST", "/api/vessels", { location_id: room, name: "Cube tray", kind: "cube_tray", medium: "rockwool" })
  ).json().id;
});
afterAll(async () => {
  await t?.close();
});

function api(method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) {
  return t.app.inject({
    method,
    url,
    headers: { cookie: t.cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}
async function ok(method: "GET" | "POST" | "PATCH", url: string, payload?: unknown, status = 200) {
  const res = await api(method, url, payload);
  expect(res.statusCode, res.body).toBe(status);
  return res.json();
}
const sow = async (extra: object = {}) =>
  ok(
    "POST",
    "/api/seed-batches",
    {
      vessel_id: tray,
      packet_id: await packetFor(t, "capsicum-annuum", { cultivar: "Kalocsai" }),
      sown_at: "2026-03-01",
      sown_count: 10,
      ...extra,
    },
    201,
  );
const count = (id: string, at: string, sprouted: number, alive = sprouted) =>
  ok("POST", `/api/seed-batches/${id}/counts`, { at, sprouted, alive });
const plantsOf = (batchId: string) => t.db.select().from(plant).where(eq(plant.originBatchId, batchId));

describe("seed batches", () => {
  it("creates a batch", async () => {
    const b = await sow({ pretreatment: { soaked_h: 10 } });
    expect(b).toMatchObject({
      vessel_id: tray,
      species_id: "capsicum-annuum",
      cultivar: "Kalocsai",
      sown_at: "2026-03-01",
      sown_count: 10,
      pretreatment: { soaked_h: 10 },
      status: "active",
      counts: [],
      graduated: 0,
      remaining: 10,
      germination_rate: null,
      days_to_first_sprout: null,
    });
    expect((await ok("GET", `/api/vessels/${tray}`)).active_batches).toBeGreaterThan(0);
    expect((await ok("GET", `/api/seed-batches?vessel_id=${tray}`)).map((x: { id: string }) => x.id)).toContain(b.id);
  });

  it("rejects an archived vessel or a missing packet", async () => {
    const old = await ok("POST", "/api/vessels", { location_id: room, name: "Old", kind: "jar", medium: "water" }, 201);
    await ok("PATCH", `/api/vessels/${old.id}`, { status: "archived" });
    const packet_id = await packetFor(t, "capsicum-annuum");
    expect((await api("POST", "/api/seed-batches", { vessel_id: old.id, packet_id, sown_count: 5 })).statusCode).toBe(
      400,
    );
    expect(
      (
        await api("POST", "/api/seed-batches", {
          vessel_id: tray,
          packet_id: "00000000-0000-4000-8000-000000000000",
          sown_count: 5,
        })
      ).statusCode,
    ).toBe(404);
  });

  it("tracks counts and germination", async () => {
    const b = await sow();
    await count(b.id, "2026-03-05T12:00:00Z", 0);
    const after = await count(b.id, "2026-03-07T12:00:00Z", 7);
    expect(after).toMatchObject({ germination_rate: 0.7, days_to_first_sprout: 6, remaining: 7 });
    expect(after.counts).toEqual([
      { time: "2026-03-05T12:00:00.000Z", sprouted: 0, alive: 0 },
      { time: "2026-03-07T12:00:00.000Z", sprouted: 7, alive: 7 },
    ]);
  });

  it("counts days to first sprout in the Settings timezone and never goes negative", async () => {
    await ok("PATCH", "/api/settings", { timezone: "Europe/Warsaw" });
    try {
      const b = await sow({ sown_at: "2026-03-01" });
      // 23:30 UTC on Feb 28 is 00:30 local on Mar 1 in Europe/Warsaw (UTC+1).
      const after = await count(b.id, "2026-02-28T23:30:00Z", 1);
      expect(after.days_to_first_sprout).toBe(0);
      expect((await ok("GET", `/api/seed-batches/${b.id}`)).days_to_first_sprout).toBe(0);

      // Even a back-dated count before sown_at clamps at 0.
      const earlier = await sow({ sown_at: "2026-03-05" });
      expect((await count(earlier.id, "2026-03-04T10:00:00Z", 1)).days_to_first_sprout).toBe(0);
    } finally {
      await ok("PATCH", "/api/settings", { timezone: "UTC" });
    }
  });

  it("rejects sprouted above sown", async () => {
    const b = await sow();
    expect((await api("POST", `/api/seed-batches/${b.id}/counts`, { sprouted: 11, alive: 3 })).statusCode).toBe(400);
    expect((await api("POST", `/api/seed-batches/${b.id}/counts`, { sprouted: 3, alive: 4 })).statusCode).toBe(400);
  });

  it("graduates seedlings into plants", async () => {
    const b = await sow();
    await count(b.id, "2026-03-07T12:00:00Z", 7);
    const res = await ok("POST", `/api/seed-batches/${b.id}/graduate`, {
      plants: [{ name: "Pepper 1" }, { name: "Pepper 2" }, { name: "Pepper 3", target: null }],
    });
    expect(res.batch).toMatchObject({ graduated: 3, remaining: 4 });
    expect(res.plants).toHaveLength(3);
    expect(res.plants[0]).toMatchObject({
      name: "Pepper 1",
      origin: "seed",
      origin_batch_id: b.id,
      species: { id: "capsicum-annuum" },
      cultivar: "Kalocsai",
      stage: { stage: "seedling" },
      placement: { type: "vessel", vessel_id: tray },
    });
    expect(res.plants[2].placement).toBeNull();
  });

  it("places graduates where asked", async () => {
    const box = await ok(
      "POST",
      "/api/systems",
      {
        location_id: room,
        type: "soil_pot",
        name: "Pot",
        container: { shape: "round", dims_mm: { top_d: 200, h: 200 }, volume_l: 5 },
        layout: { type: "single" },
      },
      201,
    );
    const b = await sow();
    const res = await ok("POST", `/api/seed-batches/${b.id}/graduate`, {
      plants: [{ name: "Potted", target: { type: "site", id: box.sites[0].id } }],
    });
    expect(res.plants[0].placement).toMatchObject({ type: "site", system_id: box.id });
  });

  it("refuses to graduate more than remain", async () => {
    const b = await sow();
    await count(b.id, "2026-03-07T12:00:00Z", 7);
    await ok("POST", `/api/seed-batches/${b.id}/graduate`, { plants: [{ name: "A" }, { name: "B" }, { name: "C" }] });
    const res = await api("POST", `/api/seed-batches/${b.id}/graduate`, {
      plants: [{ name: "D" }, { name: "E" }, { name: "F" }],
      given_away: 2,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("Only 4 seedlings are left in this batch");
    expect(await plantsOf(b.id)).toHaveLength(3);
    expect((await ok("GET", `/api/seed-batches/${b.id}`)).given_away).toBe(0);
  });

  it("a second graduate counts the first", async () => {
    const b = await sow();
    await count(b.id, "2026-03-07T12:00:00Z", 7);
    await ok("POST", `/api/seed-batches/${b.id}/graduate`, { plants: [{ name: "A" }, { name: "B" }, { name: "C" }] });
    await ok("POST", `/api/seed-batches/${b.id}/graduate`, { plants: [{ name: "D" }], given_away: 1, composted: 1 });
    const res = await api("POST", `/api/seed-batches/${b.id}/graduate`, { plants: [{ name: "E" }, { name: "F" }] });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("Only 1 seedling is left in this batch");
    expect(await ok("GET", `/api/seed-batches/${b.id}`)).toMatchObject({
      graduated: 4,
      given_away: 1,
      composted: 1,
      remaining: 1,
    });
  });

  it("done closes the batch", async () => {
    const b = await sow();
    const res = await ok("POST", `/api/seed-batches/${b.id}/graduate`, { plants: [], composted: 10, done: true });
    expect(res.batch).toMatchObject({ status: "done", remaining: 0, composted: 10 });
    expect((await api("POST", `/api/seed-batches/${b.id}/graduate`, { plants: [{ name: "Late" }] })).statusCode).toBe(
      409,
    );
    expect(
      (await ok("GET", `/api/seed-batches?vessel_id=${tray}&status=done`)).map((x: { id: string }) => x.id),
    ).toContain(b.id);
    expect((await ok("PATCH", `/api/seed-batches/${b.id}`, { status: "active" })).status).toBe("active");
  });
});
