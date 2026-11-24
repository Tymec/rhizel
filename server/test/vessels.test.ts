import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { placement, plant } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let room: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  room = (await api("POST", "/api/locations", { name: "Shelf" })).json().id;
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

async function newVessel(name = "Cube tray", location_id = room) {
  const res = await api("POST", "/api/vessels", { location_id, name, kind: "cube_tray", medium: "rockwool" });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}

describe("vessels", () => {
  it("creates and lists vessels with counts", async () => {
    const v = await newVessel();
    expect(v).toMatchObject({
      location_id: room,
      name: "Cube tray",
      kind: "cube_tray",
      medium: "rockwool",
      status: "active",
      plant_count: 0,
      active_batches: 0,
    });
    const list = (await api("GET", `/api/vessels?location_id=${room}`)).json();
    expect(list.map((x: { id: string }) => x.id)).toContain(v.id);
    expect((await api("GET", `/api/vessels/${v.id}`)).json()).toEqual(v);
  });

  it("hides archived vessels by default", async () => {
    const r = (await api("POST", "/api/locations", { name: "Archive room" })).json().id;
    const v = await newVessel("Old jar", r);
    const res = await api("PATCH", `/api/vessels/${v.id}`, { status: "archived" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().status).toBe("archived");
    expect((await api("GET", `/api/vessels?location_id=${r}`)).json()).toEqual([]);
    expect((await api("GET", `/api/vessels?location_id=${r}&include_archived=true`)).json()).toHaveLength(1);
  });

  it("won't archive a vessel with plants", async () => {
    const v = await newVessel("Busy tray");
    const [p] = await t.db
      .insert(plant)
      .values({ name: "Pepper", speciesId: "capsicum-annuum", origin: "seed", acquiredAt: "2026-05-01" })
      .returning();
    await t.db.insert(placement).values({ plantId: p!.id, vesselId: v.id, validFrom: new Date() });
    expect((await api("GET", `/api/vessels/${v.id}`)).json().plant_count).toBe(1);
    const res = await api("PATCH", `/api/vessels/${v.id}`, { status: "archived" });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.message).toBe("Move the plants out first");
  });

  it("renames and moves a vessel", async () => {
    const v = await newVessel("Jar");
    const r = (await api("POST", "/api/locations", { name: "Kitchen" })).json().id;
    const res = await api("PATCH", `/api/vessels/${v.id}`, { name: "Big jar", location_id: r });
    expect(res.json()).toMatchObject({ name: "Big jar", location_id: r });
  });

  it("rejects an unknown room", async () => {
    const res = await api("POST", "/api/vessels", {
      location_id: crypto.randomUUID(),
      name: "X",
      kind: "jar",
      medium: "water",
    });
    expect(res.statusCode).toBe(400);
    expect(
      (await api("PATCH", `/api/vessels/${(await newVessel("Y")).id}`, { location_id: crypto.randomUUID() }))
        .statusCode,
    ).toBe(400);
  });

  it("404s an unknown vessel", async () => {
    expect((await api("GET", `/api/vessels/${crypto.randomUUID()}`)).statusCode).toBe(404);
  });
});
