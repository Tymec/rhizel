import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { placement, plant, site, vessel } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let room: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  room = (await api("POST", "/api/locations", { name: "Room" })).json().id;
});
afterAll(async () => {
  await t?.close();
});

function api(method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) {
  return t.app.inject({
    method,
    url,
    headers: { cookie: t.cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

const grid = (rows: number, cols: number) => ({ type: "grid", rows, cols, pitch_mm: 125, pot_mm: 50, margin_mm: 20 });
const eurobox = () => ({
  location_id: room,
  type: "dwc",
  name: "Eurobox",
  container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 14 },
  layout: grid(2, 3),
});

async function newSystem() {
  const res = await api("POST", "/api/systems", eurobox());
  expect(res.statusCode, res.body).toBe(201);
  return res.json() as { id: string; sites: { id: string; site_key: string; status: string }[] };
}

async function newPlant(name = "Pepper") {
  const [p] = await t.db
    .insert(plant)
    .values({ name, speciesId: "capsicum-annuum", origin: "seed", acquiredAt: "2026-05-01" })
    .returning();
  return p!.id;
}

async function placeOn(plantId: string, siteId: string) {
  await t.db.insert(placement).values({ plantId, siteId, validFrom: new Date() });
}

const siteId = (s: { sites: { id: string; site_key: string }[] }, key: string) =>
  s.sites.find((x) => x.site_key === key)!.id;

describe("occupied sites", () => {
  it("layout change refuses occupied sites", async () => {
    const s = await newSystem();
    await placeOn(await newPlant(), siteId(s, "R1C3"));
    const res = await api("PUT", `/api/systems/${s.id}/layout`, { layout: grid(2, 2) });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("Move the plants off Row 1 · spot 3 first");
    const active = await t.db
      .select()
      .from(site)
      .where(and(eq(site.systemId, s.id), eq(site.status, "active")));
    expect(active).toHaveLength(6);
  });

  it("names every occupied site", async () => {
    const s = await newSystem();
    await placeOn(await newPlant(), siteId(s, "R1C3"));
    await placeOn(await newPlant(), siteId(s, "R2C3"));
    const res = await api("PUT", `/api/systems/${s.id}/layout`, { layout: grid(2, 2) });
    expect(res.json().error.message).toBe("Move the plants off Row 1 · spot 3 and Row 2 · spot 3 first");
  });

  it("layout change ignores empty removed sites", async () => {
    const s = await newSystem();
    await placeOn(await newPlant(), siteId(s, "R1C1"));
    const res = await api("PUT", `/api/systems/${s.id}/layout`, { layout: grid(2, 2) });
    expect(res.statusCode, res.body).toBe(200);
  });

  it("a closed placement doesn't count", async () => {
    const s = await newSystem();
    const p = await newPlant();
    await t.db
      .insert(placement)
      .values({ plantId: p, siteId: siteId(s, "R1C3"), validFrom: new Date(Date.now() - 60_000), validTo: new Date() });
    expect((await api("PUT", `/api/systems/${s.id}/layout`, { layout: grid(2, 2) })).statusCode).toBe(200);
  });

  it("retire refuses a system with plants", async () => {
    const s = await newSystem();
    await placeOn(await newPlant(), siteId(s, "R1C1"));
    const res = await api("POST", `/api/systems/${s.id}/retire`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("Move or end the plants in this system first");
    expect((await api("GET", `/api/systems/${s.id}`)).json().status).toBe("commissioning");
  });

  it("won't delete a room that has vessels", async () => {
    const r = (await api("POST", "/api/locations", { name: "Propagation shelf" })).json().id;
    await t.db.insert(vessel).values({ locationId: r, name: "Cube tray", kind: "cube_tray", medium: "rockwool" });
    expect((await api("DELETE", `/api/locations/${r}`)).statusCode).toBe(409);
  });

  it("one open placement per plant", async () => {
    const s = await newSystem();
    const p = await newPlant();
    await placeOn(p, siteId(s, "R1C1"));
    await expect(placeOn(p, siteId(s, "R1C2"))).rejects.toThrow();
  });

  it("a placement targets exactly one of site or vessel", async () => {
    const p = await newPlant();
    await expect(t.db.insert(placement).values({ plantId: p, validFrom: new Date() })).rejects.toThrow();
  });
});

describe("one plant per grid spot", () => {
  const post = (url: string, payload: unknown) =>
    t.app.inject({ method: "POST", url, headers: { cookie: t.cookie }, payload: payload as object });
  const create = (name: string, target: unknown) =>
    post("/api/plants", { name, species_id: "capsicum-annuum", origin: "bought", acquired_at: "2026-05-01", target });

  it("a taken spot in a grid refuses a new plant and a moved one", async () => {
    const s = await newSystem();
    const spot = { type: "site", id: siteId(s, "R1C3") };
    expect((await create("Pepper A", spot)).statusCode).toBe(201);
    const second = await create("Pepper B", spot);
    expect(second.statusCode).toBe(409);
    expect(second.json().error.message).toBe("Row 1 · spot 3 already has Pepper A");
    const loose = (await create("Pepper C", null)).json().id;
    expect((await post(`/api/plants/${loose}/move`, { target: spot })).statusCode).toBe(409);
    expect(
      (await post(`/api/plants/${loose}/move`, { target: { type: "site", id: siteId(s, "R1C2") } })).statusCode,
    ).toBe(200);
  });

  it("a single container can hold several plants", async () => {
    const res = await api("POST", "/api/systems", {
      location_id: room,
      type: "hydroculture",
      name: "Pot",
      container: { shape: "round", dims_mm: { top_d: 200, h: 200 }, volume_l: 5 },
      layout: { type: "single" },
    });
    expect(res.statusCode, res.body).toBe(201);
    const spot = { type: "site", id: res.json().sites[0].id };
    expect((await create("Pothos A", spot)).statusCode).toBe(201);
    expect((await create("Pothos B", spot)).statusCode).toBe(201);
  });
});
