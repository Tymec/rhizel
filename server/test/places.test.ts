import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { commissioning, systemLog } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let roomA: string;
let roomB: string;
beforeAll(async () => {
  t = await makeTestApp();
  roomA = (await api("POST", "/api/locations", { name: "Room A" })).json().id;
  roomB = (await api("POST", "/api/locations", { name: "Room B" })).json().id;
});
afterAll(async () => {
  await t?.close();
});

function api(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: unknown) {
  return t.app.inject({
    method,
    url,
    headers: { cookie: t.cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

const round = (volume_l?: number) => ({
  shape: "round",
  dims_mm: { top_d: 200, bottom_d: 180, h: 200 },
  ...(volume_l ? { volume_l } : {}),
});
const bucketContainer = (volume_l = 20) => ({
  shape: "round_tapered",
  dims_mm: { top_d: 300, bottom_d: 260, h: 360 },
  volume_l,
});
const euroboxContainer = (volume_l = 14) => ({ shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l });
const grid = (rows: number, cols: number) => ({ type: "grid", rows, cols, pitch_mm: 125, pot_mm: 50, margin_mm: 20 });

const bucket = (extra: object = {}) => ({
  location_id: roomA,
  type: "dwc",
  name: "Bucket",
  container: bucketContainer(),
  layout: { type: "single" },
  ...extra,
});
const eurobox = (extra: object = {}) => ({
  location_id: roomA,
  type: "dwc",
  name: "Eurobox",
  container: euroboxContainer(),
  layout: grid(2, 3),
  ...extra,
});
const soilPot = (extra: object = {}) => ({
  location_id: roomA,
  type: "soil_pot",
  name: "Monstera pot",
  container: round(10),
  layout: { type: "single" },
  ...extra,
});
const waterCulture = (volume_l: number, extra: object = {}) => ({
  location_id: roomA,
  type: "water_culture",
  name: "Vase",
  container: round(volume_l),
  layout: { type: "single" },
  ...extra,
});

async function create(body: object) {
  const res = await api("POST", "/api/systems", body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}
async function rack(location_id: string) {
  const res = await api("POST", "/api/racks", { location_id, name: "Rack" });
  expect(res.statusCode, res.body).toBe(201);
  return res.json().id as string;
}
async function patch(id: string, body: object) {
  return api("PATCH", `/api/systems/${id}`, body);
}
async function patchOk(id: string, body: object) {
  const res = await patch(id, body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}
async function leakTest(id: string, body: object = { own_alarm: true }) {
  return api("POST", `/api/systems/${id}/leak-test`, body);
}
async function get(id: string) {
  return (await api("GET", `/api/systems/${id}`)).json();
}
async function logs(systemId: string, kind?: string) {
  const rows = await t.db.select().from(systemLog).where(eq(systemLog.systemId, systemId)).orderBy(asc(systemLog.time));
  return kind ? rows.filter((r) => r.kind === kind) : rows;
}
const activeKeys = (s: { sites: { site_key: string; status: string }[] }) =>
  s.sites
    .filter((x) => x.status === "active")
    .map((x) => x.site_key)
    .sort();

describe("auth", () => {
  it("needs a session", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/locations" });
    expect(res.statusCode).toBe(401);
  });
});

describe("creating systems", () => {
  it("creates a bucket in commissioning with one site", async () => {
    const s = await create(bucket());
    expect(s.status).toBe("commissioning");
    expect(s.water_risk).toBe("static");
    expect(s.sites.map((x: { site_key: string }) => x.site_key)).toEqual(["S1"]);
    expect(s.reservoir).toMatchObject({ volume_l: 20 });
    expect(s.leak_test).toBeNull();
  });

  it("creates a soil pot active without a reservoir", async () => {
    const s = await create(soilPot({ container: round() }));
    expect(s.status).toBe("active");
    expect(s.reservoir).toBeNull();
    expect(s.sites.map((x: { site_key: string }) => x.site_key)).toEqual(["S1"]);
  });

  it("a 10 L soil pot is still water-risk none", async () => {
    const s = await create(soilPot());
    expect(s.water_risk).toBe("none");
    expect(s.status).toBe("active");
    expect(s.reservoir).toBeNull();
  });

  it("creates a Eurobox grid", async () => {
    const s = await create(eurobox());
    expect(activeKeys(s)).toEqual(["R1C1", "R1C2", "R1C3", "R2C1", "R2C2", "R2C3"]);
  });

  it("rejects layout that doesn't fit", async () => {
    const res = await api("POST", "/api/systems", eurobox({ layout: grid(3, 4) }));
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatchObject({
      code: "invalid_input",
      message: "Grid is 465 × 340 mm but the container is 400 × 300 mm",
    });
    expect(res.json().error.issues).toEqual(["Grid is 465 × 340 mm but the container is 400 × 300 mm"]);
  });

  it("rejects a grid without a rectangular container", async () => {
    const res = await api("POST", "/api/systems", bucket({ layout: grid(1, 1) }));
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("Grid layouts need a rectangular container");
  });

  it("rejects a rack from another room", async () => {
    const res = await api("POST", "/api/systems", bucket({ rack_id: await rack(roomB) }));
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
  });

  it("rejects a tower in v1", async () => {
    const res = await api("POST", "/api/systems", {
      location_id: roomA,
      type: "tower",
      name: "Tower",
      layout: { type: "single" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("This system type becomes available with circulating systems (M7)");
  });
});

describe("rooms and racks", () => {
  it("moving a rack moves its systems", async () => {
    const r = await rack(roomA);
    const s = await create(bucket({ rack_id: r }));
    const res = await api("PATCH", `/api/racks/${r}`, { location_id: roomB });
    expect(res.statusCode, res.body).toBe(200);
    expect((await get(s.id)).location_id).toBe(roomB);
  });

  it("won't delete a room that has systems", async () => {
    const room = (await api("POST", "/api/locations", { name: "Busy" })).json().id;
    await create(soilPot({ location_id: room }));
    const res = await api("DELETE", `/api/locations/${room}`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("conflict");
  });

  it("deletes an empty room", async () => {
    const room = (await api("POST", "/api/locations", { name: "Empty" })).json().id;
    expect((await api("DELETE", `/api/locations/${room}`)).statusCode).toBe(204);
    expect((await api("GET", `/api/locations/${room}`)).statusCode).toBe(404);
  });

  it("room names are unique, ignoring case and spaces around them", async () => {
    const first = (await api("POST", "/api/locations", { name: "Balcony" })).json().id;
    const dup = await api("POST", "/api/locations", { name: "  balcony " });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.message).toBe("There's already a room called “balcony”");
    const other = (await api("POST", "/api/locations", { name: "Attic" })).json().id;
    expect((await api("PATCH", `/api/locations/${other}`, { name: "BALCONY" })).statusCode).toBe(409);
    // Keeping its own name (or changing its case) is fine.
    expect((await api("PATCH", `/api/locations/${first}`, { name: "Balcony" })).statusCode).toBe(200);
    expect((await api("PATCH", `/api/locations/${first}`, { name: "BALCONY" })).statusCode).toBe(200);
  });

  it("won't delete a rack that has any systems", async () => {
    const r = await rack(roomA);
    const s = await create(soilPot({ rack_id: r }));
    expect((await api("POST", `/api/systems/${s.id}/retire`)).statusCode).toBe(200);
    const res = await api("DELETE", `/api/racks/${r}`);
    expect(res.statusCode).toBe(409);
  });
});

describe("editing systems", () => {
  it("rejects a system/rack room mismatch on PATCH", async () => {
    const loose = await create(soilPot());
    expect((await patch(loose.id, { rack_id: await rack(roomB) })).statusCode).toBe(400);
    const racked = await create(soilPot({ rack_id: await rack(roomA) }));
    expect((await patch(racked.id, { location_id: roomB })).statusCode).toBe(400);
  });

  it("shrinking the container below the grid is rejected", async () => {
    const s = await create(eurobox());
    const res = await patch(s.id, { container: { shape: "rect", dims_mm: { l: 300, w: 200, h: 220 }, volume_l: 14 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("Grid is 340 × 215 mm but the container is 300 × 200 mm");
    expect((await get(s.id)).container.dims_mm).toEqual({ l: 400, w: 300, h: 220 });
  });

  it("container volume change updates the reservoir", async () => {
    const s = await create(eurobox());
    const after = await patchOk(s.id, { container: euroboxContainer(12) });
    expect(after.reservoir.volume_l).toBe(12);
  });

  it("logs container and layout changes", async () => {
    const r = await rack(roomA);
    const s = await create(eurobox({ rack_id: r }));
    await patchOk(s.id, { container: euroboxContainer(12) });
    expect((await api("PUT", `/api/systems/${s.id}/layout`, { layout: grid(2, 2) })).statusCode).toBe(200);
    expect((await leakTest(s.id, {})).statusCode).toBe(200);
    const containerRows = await logs(s.id, "container_changed");
    expect(containerRows).toHaveLength(1);
    expect(containerRows[0]!.data).toMatchObject({ from: { volume_l: 14 }, to: { volume_l: 12 } });
    const layoutRows = await logs(s.id, "layout_changed");
    expect(layoutRows).toHaveLength(1);
    expect(layoutRows[0]!.data).toEqual({ removed: ["R1C3", "R2C3"], added: [] });
    expect(await logs(s.id, "leak_test")).toHaveLength(1);
  });

  it("layout change keeps history", async () => {
    const s = await create(eurobox());
    const before = new Map(s.sites.map((x: { site_key: string; id: string }) => [x.site_key, x.id]));
    const shrunk = (await api("PUT", `/api/systems/${s.id}/layout`, { layout: grid(2, 2) })).json();
    expect(activeKeys(shrunk)).toEqual(["R1C1", "R1C2", "R2C1", "R2C2"]);
    for (const site of shrunk.sites.filter((x: { status: string }) => x.status === "active")) {
      expect(site.id).toBe(before.get(site.site_key));
    }
    expect(
      shrunk.sites
        .filter((x: { status: string }) => x.status === "removed")
        .map((x: { site_key: string }) => x.site_key)
        .sort(),
    ).toEqual(["R1C3", "R2C3"]);

    const regrown = (await api("PUT", `/api/systems/${s.id}/layout`, { layout: grid(2, 3) })).json();
    expect(regrown.sites).toHaveLength(8);
    expect(activeKeys(regrown)).toEqual(["R1C1", "R1C2", "R1C3", "R2C1", "R2C2", "R2C3"]);
    const newR1C3 = regrown.sites.find(
      (x: { site_key: string; status: string }) => x.site_key === "R1C3" && x.status === "active",
    );
    expect(newR1C3.id).not.toBe(before.get("R1C3"));
  });

  it("rejects a layout change that doesn't fit", async () => {
    const s = await create(eurobox());
    const res = await api("PUT", `/api/systems/${s.id}/layout`, { layout: grid(3, 4) });
    expect(res.statusCode).toBe(400);
    expect(activeKeys(await get(s.id))).toHaveLength(6);
  });
});

describe("leak tests", () => {
  it("leak test activates a bucket", async () => {
    const s = await create(bucket());
    const res = await leakTest(s.id);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().status).toBe("active");
    expect(res.json().leak_test.passed_at).toBeTruthy();
    expect(res.json().leak_test.stale).toBe(false);
  });

  it("rejects a leak test on a soil pot", async () => {
    const s = await create(soilPot());
    const res = await leakTest(s.id);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("This system has no leak test");
  });

  it("off-rack static leak test needs the battery alarm", async () => {
    const s = await create(bucket());
    for (const body of [{}, { own_alarm: false }]) {
      const res = await leakTest(s.id, body);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toBe("Confirm the battery water alarm is in place");
    }
    const ok = await leakTest(s.id, { own_alarm: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().status).toBe("active");
    const [row] = await t.db.select().from(commissioning).where(eq(commissioning.systemId, s.id));
    expect(row!.data).toEqual({ own_alarm: true });

    const racked = await create(bucket({ rack_id: await rack(roomA) }));
    expect((await leakTest(racked.id, {})).statusCode).toBe(200);
  });

  it("a container change marks the leak test stale", async () => {
    const s = await create(bucket({ rack_id: await rack(roomA) }));
    expect((await leakTest(s.id, {})).statusCode).toBe(200);
    const after = await patchOk(s.id, { container: bucketContainer(18) });
    expect(after.status).toBe("active");
    expect(after.leak_test.stale).toBe(true);
    const retested = (await leakTest(s.id, {})).json();
    expect(retested.leak_test.stale).toBe(false);
  });

  it("re-entering static needs a new leak test", async () => {
    const s = await create(waterCulture(5));
    expect((await leakTest(s.id)).json().status).toBe("active");
    const small = await patchOk(s.id, { container: round(2) });
    expect(small).toMatchObject({ water_risk: "none", status: "active" });
    expect(small.leak_test.stale).toBe(true);
    const big = await patchOk(s.id, { container: round(5) });
    expect(big).toMatchObject({ water_risk: "static", status: "commissioning" });
    expect(big.leak_test.stale).toBe(true);
    const retested = (await leakTest(s.id)).json();
    expect(retested.status).toBe("active");
    expect(retested.leak_test.stale).toBe(false);
  });
});

describe("water risk and status", () => {
  it("shrinking a water culture makes it water-risk none", async () => {
    const s = await create(waterCulture(5));
    expect(s).toMatchObject({ water_risk: "static", status: "commissioning" });
    const after = await patchOk(s.id, { container: round(2) });
    expect(after).toMatchObject({ water_risk: "none", status: "active" });
    expect(after.reservoir.volume_l).toBe(2);
    expect((await leakTest(s.id)).statusCode).toBe(400);
  });

  it("growing a water culture sets it back to commissioning", async () => {
    const s = await create(waterCulture(2));
    expect(s.status).toBe("active");
    const after = await patchOk(s.id, { container: round(5) });
    expect(after).toMatchObject({ water_risk: "static", status: "commissioning" });
  });

  it("raising the override sets an active pot back to commissioning", async () => {
    const s = await create(soilPot());
    const after = await patchOk(s.id, { water_risk_override: "static" });
    expect(after).toMatchObject({ water_risk: "static", status: "commissioning", water_risk_override: "static" });
  });

  it("rejects lowering the water-risk override", async () => {
    const s = await create(bucket());
    const res = await patch(s.id, { water_risk_override: "none" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("The water-risk level can only be raised");

    const set = await patchOk(s.id, { water_risk_override: "static" });
    expect(set.water_risk_override).toBe("static");
    const cleared = await patchOk(s.id, { water_risk_override: null });
    expect(cleared.water_risk_override).toBeNull();
    expect(cleared.water_risk).toBe("static");
  });

  it("rejects an active override in v1", async () => {
    for (const body of [soilPot(), bucket()]) {
      const s = await create(body);
      const res = await patch(s.id, { water_risk_override: "active" });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toBe(
        "Systems with pumps or automatic filling come with circulating systems (M7)",
      );
      const after = await get(s.id);
      expect(after.water_risk_override).toBeNull();
      expect(after.status).toBe(s.status);
    }
  });

  it("logs override changes", async () => {
    const s = await create(soilPot());
    await patchOk(s.id, { water_risk_override: "static" });
    await patchOk(s.id, { water_risk_override: null });
    expect((await logs(s.id, "override_changed")).map((r) => r.data)).toEqual([
      { from: null, to: "static" },
      { from: "static", to: null },
    ]);
    expect((await logs(s.id, "status_changed")).map((r) => r.data)).toEqual([
      { from: "active", to: "commissioning" },
      { from: "commissioning", to: "active" },
    ]);
  });

  it("clearing the override can lower the level", async () => {
    const s = await create(soilPot());
    expect((await patchOk(s.id, { water_risk_override: "static" })).status).toBe("commissioning");
    const after = await patchOk(s.id, { water_risk_override: null });
    expect(after).toMatchObject({ water_risk: "none", status: "active" });
  });

  it("a retired system keeps its status when the level changes", async () => {
    const s = await create(waterCulture(2));
    expect((await api("POST", `/api/systems/${s.id}/retire`)).statusCode).toBe(200);
    const after = await patchOk(s.id, { container: round(5) });
    expect(after).toMatchObject({ water_risk: "static", status: "retired" });
  });
});

describe("retiring", () => {
  it("retire keeps sites", async () => {
    const room = (await api("POST", "/api/locations", { name: "Retire room" })).json().id;
    const s = await create(eurobox({ location_id: room }));
    const res = await api("POST", `/api/systems/${s.id}/retire`);
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe("retired");
    expect(res.json().retired_at).toBeTruthy();
    expect(activeKeys(res.json())).toHaveLength(6);

    expect((await api("GET", `/api/systems?location_id=${room}`)).json()).toEqual([]);
    expect((await api("GET", `/api/systems?location_id=${room}&include_retired=true`)).json()).toHaveLength(1);
    expect((await logs(s.id, "status_changed")).map((r) => r.data)).toEqual([{ from: "commissioning", to: "retired" }]);
  });

  it("rejects a leak test on a retired system", async () => {
    const s = await create(bucket());
    expect((await api("POST", `/api/systems/${s.id}/retire`)).statusCode).toBe(200);
    const res = await leakTest(s.id);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("Retired systems have no leak test");
  });
});
