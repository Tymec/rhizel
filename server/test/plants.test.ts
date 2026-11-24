import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { journalEntry, plant } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let room: string;
let room2: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  room = (await api("POST", "/api/locations", { name: "Grow room" })).json().id;
  room2 = (await api("POST", "/api/locations", { name: "Living room" })).json().id;
});
afterAll(async () => {
  await t?.close();
});

function api(method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: unknown) {
  return t.app.inject({
    method,
    url,
    headers: { cookie: t.cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

const grid = (rows: number, cols: number) => ({ type: "grid", rows, cols, pitch_mm: 125, pot_mm: 50, margin_mm: 20 });
type Sys = { id: string; sites: { id: string; site_key: string }[] };
async function eurobox(location_id = room): Promise<Sys> {
  const res = await api("POST", "/api/systems", {
    location_id,
    type: "dwc",
    name: "Eurobox",
    container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 14 },
    layout: grid(2, 3),
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}
async function soilPot(location_id = room): Promise<Sys> {
  const res = await api("POST", "/api/systems", {
    location_id,
    type: "soil_pot",
    name: "Monstera pot",
    container: { shape: "round", dims_mm: { top_d: 200, h: 200 }, volume_l: 5 },
    layout: { type: "single" },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}
async function vessel(name = "Cube tray", location_id = room): Promise<{ id: string; name: string }> {
  const res = await api("POST", "/api/vessels", { location_id, name, kind: "cube_tray", medium: "rockwool" });
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}
const site = (s: Sys, key: string) => ({ type: "site", id: s.sites.find((x) => x.site_key === key)!.id });

async function createPlant(body: object) {
  const res = await api("POST", "/api/plants", body);
  expect(res.statusCode, res.body).toBe(201);
  return res.json();
}
const pepper = (extra: object = {}) => ({ name: "Pepper", species_id: "capsicum-annuum", origin: "seed", ...extra });

describe("creating plants", () => {
  it("creates a seedling in a cube tray at germinating", async () => {
    const v = await vessel();
    const p = await createPlant(pepper({ target: { type: "vessel", id: v.id }, acquired_at: "2026-04-01" }));
    expect(p).toMatchObject({
      name: "Pepper",
      species: { id: "capsicum-annuum", common: "Pepper", latin: "Capsicum annuum" },
      origin: "seed",
      status: "alive",
      acquired_at: "2026-04-01",
      stage: { stage: "germinating", since: "2026-04-01T00:00:00.000Z" },
      placement: {
        type: "vessel",
        vessel_id: v.id,
        vessel_name: "Cube tray",
        location_id: room,
        since: "2026-04-01T00:00:00.000Z",
      },
      photo_thumb: null,
    });
    expect((await api("GET", `/api/plants/${p.id}`)).json()).toEqual(p);
  });

  it("a cutting of Monstera starts at rooting", async () => {
    const p = await createPlant({ name: "Monstera cutting", species_id: "monstera-deliciosa", origin: "cutting" });
    expect(p.stage.stage).toBe("rooting");
  });

  it("a bought pepper takes the chosen stage", async () => {
    const p = await createPlant(pepper({ origin: "bought", stage: "fruiting" }));
    expect(p.stage.stage).toBe("fruiting");
  });

  it("defaults acquired_at to today", async () => {
    const p = await createPlant(pepper());
    expect(p.acquired_at).toBe(new Date().toISOString().slice(0, 10));
  });

  it("notes become the first journal entry", async () => {
    const p = await createPlant(pepper({ notes: "From the market" }));
    const rows = await t.db.select().from(journalEntry).where(eq(journalEntry.plantId, p.id));
    expect(rows.map((r) => r.text)).toEqual(["From the market"]);
  });

  it("rejects an unknown species, parent or batch", async () => {
    const before = (await t.db.select().from(plant)).length;
    for (const body of [
      pepper({ species_id: "nope" }),
      pepper({ parent_plant_id: crypto.randomUUID() }),
      pepper({ origin_batch_id: crypto.randomUUID() }),
    ]) {
      expect((await api("POST", "/api/plants", body)).statusCode).toBe(400);
    }
    expect((await t.db.select().from(plant)).length).toBe(before);
  });

  it("links a cutting to its mother plant", async () => {
    const mother = await createPlant({ name: "Mother", species_id: "monstera-deliciosa", origin: "bought" });
    const p = await createPlant({
      name: "Child",
      species_id: "monstera-deliciosa",
      origin: "cutting",
      parent_plant_id: mother.id,
    });
    expect(p.parent_plant_id).toBe(mother.id);
  });

  it("unplaced plants are allowed", async () => {
    expect((await createPlant(pepper({ target: null }))).placement).toBeNull();
    expect((await createPlant(pepper())).placement).toBeNull();
  });
});

describe("placing", () => {
  it("rejects dead targets", async () => {
    const box = await eurobox();
    const removed = site(box, "R1C3");
    expect((await api("PUT", `/api/systems/${box.id}/layout`, { layout: grid(2, 2) })).statusCode).toBe(200);
    const pot = await soilPot();
    expect((await api("POST", `/api/systems/${pot.id}/retire`)).statusCode).toBe(200);
    const old = await vessel("Old jar");
    expect((await api("PATCH", `/api/vessels/${old.id}`, { status: "archived" })).statusCode).toBe(200);

    const before = (await t.db.select().from(plant)).length;
    const dead = [removed, site(pot, "S1"), { type: "vessel", id: old.id }];
    for (const target of dead) {
      const res = await api("POST", "/api/plants", pepper({ target }));
      expect(res.statusCode, res.body).toBe(400);
    }
    expect((await t.db.select().from(plant)).length).toBe(before);

    const p = await createPlant(pepper());
    for (const target of dead) {
      expect((await api("POST", `/api/plants/${p.id}/move`, { target })).statusCode).toBe(400);
    }
    expect((await api("GET", `/api/plants/${p.id}`)).json().placement).toBeNull();
  });

  it("404s a target that doesn't exist", async () => {
    expect(
      (await api("POST", "/api/plants", pepper({ target: { type: "site", id: crypto.randomUUID() } }))).statusCode,
    ).toBe(404);
  });

  it("moving to a site closes the vessel placement and reports the empty vessel", async () => {
    const v = await vessel("Lonely tray");
    const box = await eurobox();
    const p = await createPlant(pepper({ target: { type: "vessel", id: v.id } }));
    const res = await api("POST", `/api/plants/${p.id}/move`, { target: site(box, "R1C2") });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(body.emptied_vessel).toEqual({ id: v.id, name: "Lonely tray" });
    expect(body.plant.placement).toMatchObject({
      type: "site",
      site_key: "R1C2",
      system_id: box.id,
      system_name: "Eurobox",
      location_id: room,
    });
    expect((await api("GET", `/api/vessels/${v.id}`)).json().plant_count).toBe(0);
  });

  it("doesn't report a vessel that still has plants", async () => {
    const v = await vessel("Shared tray");
    const a = await createPlant(pepper({ target: { type: "vessel", id: v.id } }));
    await createPlant(pepper({ target: { type: "vessel", id: v.id } }));
    const res = await api("POST", `/api/plants/${a.id}/move`, { target: null });
    expect(res.json()).toMatchObject({ emptied_vessel: null, plant: { placement: null } });
  });

  it("refuses a move dated before the current placement", async () => {
    const v = await vessel();
    const p = await createPlant(pepper({ target: { type: "vessel", id: v.id }, acquired_at: "2026-04-01" }));
    expect(
      (await api("POST", `/api/plants/${p.id}/move`, { target: null, at: "2026-03-01T00:00:00Z" })).statusCode,
    ).toBe(400);
  });

  it("a grid spot holds one plant", async () => {
    const box = await eurobox();
    await createPlant(pepper({ target: site(box, "R1C1") }));
    expect((await api("POST", "/api/plants", pepper({ target: site(box, "R1C1") }))).statusCode).toBe(409);
    expect((await api("GET", `/api/plants?system_id=${box.id}`)).json()).toHaveLength(1);
  });
});

describe("listing", () => {
  it("filters by room, system, species and status", async () => {
    const box = await eurobox(room2);
    const v = await vessel("Living tray", room2);
    const a = await createPlant(pepper({ name: "A pepper", target: site(box, "R1C1") }));
    const b = await createPlant({
      name: "B monstera",
      species_id: "monstera-deliciosa",
      origin: "cutting",
      target: { type: "vessel", id: v.id },
    });
    const c = await createPlant(pepper({ name: "C dead", target: site(box, "R1C2") }));
    expect((await api("POST", `/api/plants/${c.id}/end`, { status: "dead" })).statusCode).toBe(200);

    const ids = async (q: string) => (await api("GET", `/api/plants?${q}`)).json().map((p: { id: string }) => p.id);
    expect(await ids(`location_id=${room2}`)).toEqual([a.id, b.id]);
    expect(await ids(`system_id=${box.id}`)).toEqual([a.id]);
    expect(await ids(`vessel_id=${v.id}`)).toEqual([b.id]);
    expect(await ids(`location_id=${room2}&species_id=monstera-deliciosa`)).toEqual([b.id]);
    expect(await ids(`system_id=${box.id}&status=dead`)).toEqual([]); // ended plants have no open placement
    expect(await ids("status=dead")).toContain(c.id);
    expect(await ids("status=all")).toEqual(expect.arrayContaining([a.id, b.id, c.id]));
    expect(await ids("")).not.toContain(c.id);
  });
});

describe("stages", () => {
  it("stage must belong to the species", async () => {
    const m = await createPlant({
      name: "Monstera",
      species_id: "monstera-deliciosa",
      origin: "bought",
      acquired_at: "2026-04-01",
    });
    const res = await api("POST", `/api/plants/${m.id}/stage`, { stage: "fruiting" });
    expect(res.statusCode).toBe(400);
    const early = await api("POST", `/api/plants/${m.id}/stage`, { stage: "dormant", at: "2026-03-01T12:00:00Z" });
    expect(early.statusCode).toBe(400);
    const ok = await api("POST", `/api/plants/${m.id}/stage`, { stage: "dormant", at: "2026-06-01T12:00:00Z" });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().stage).toEqual({ stage: "dormant", since: "2026-06-01T12:00:00.000Z" });
  });

  it("species change keeps a valid stage", async () => {
    const p = await createPlant(pepper({ origin: "bought", stage: "fruiting" }));
    const res = await api("PATCH", `/api/plants/${p.id}`, { species_id: "monstera-deliciosa" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toBe("fruiting isn't a stage of Monstera");
    const ok = await api("PATCH", `/api/plants/${p.id}`, {
      species_id: "capsicum-chinense",
      cultivar: "Habanero",
      name: "Hot one",
    });
    expect(ok.json()).toMatchObject({ species: { id: "capsicum-chinense" }, cultivar: "Habanero", name: "Hot one" });
  });

  it("care overrides only take the species' stages", async () => {
    const p = await createPlant(pepper());
    expect(
      (await api("PATCH", `/api/plants/${p.id}`, { care_overrides: { dormant: { ec: [1, 2] } } })).statusCode,
    ).toBe(400);
    const ok = await api("PATCH", `/api/plants/${p.id}`, {
      care_overrides: { fruiting: { ec: [2, 2.2] }, default: { ph: [6, 6.2] } },
    });
    expect(ok.json().care_overrides).toEqual({ fruiting: { ec: [2, 2.2] }, default: { ph: [6, 6.2] } });
  });
});

describe("ending", () => {
  it("ending closes the placement and freezes the plant", async () => {
    const v = await vessel("End tray");
    const p = await createPlant(pepper({ target: { type: "vessel", id: v.id } }));
    const res = await api("POST", `/api/plants/${p.id}/end`, { status: "dead", reason: "Damping off" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().emptied_vessel).toEqual({ id: v.id, name: "End tray" });
    expect(res.json().plant).toMatchObject({ status: "dead", end_reason: "Damping off", placement: null });
    expect(res.json().plant.ended_at).toBeTruthy();

    for (const [path, body] of [
      ["move", { target: null }],
      ["stage", { stage: "seedling" }],
      ["end", { status: "lost" }],
    ] as const) {
      const r = await api("POST", `/api/plants/${p.id}/${path}`, body);
      expect(r.statusCode).toBe(409);
      expect(r.json().error.message).toBe("This plant has ended");
    }
  });

  it("an ended plant frees its site for a layout change", async () => {
    const box = await eurobox();
    const p = await createPlant(pepper({ target: site(box, "R2C3") }));
    expect((await api("PUT", `/api/systems/${box.id}/layout`, { layout: grid(2, 2) })).statusCode).toBe(409);
    await api("POST", `/api/plants/${p.id}/end`, { status: "composted" });
    expect((await api("PUT", `/api/systems/${box.id}/layout`, { layout: grid(2, 2) })).statusCode).toBe(200);
  });
});

describe("divisions and lineage", () => {
  const monstera = (extra: object = {}) => ({
    name: "Monstera",
    species_id: "monstera-deliciosa",
    origin: "bought",
    acquired_at: "2026-11-17",
    ...extra,
  });

  it("a parent can end as divided and its children show where they came from", async () => {
    const parent = await createPlant(monstera({ name: "Parent A" }));
    const ended = await api("POST", `/api/plants/${parent.id}/end`, {
      status: "divided",
      at: "2026-11-18T10:00:00Z",
    });
    expect(ended.statusCode, ended.body).toBe(200);
    expect(ended.json().plant).toMatchObject({ status: "divided", ended_at: "2026-11-18T10:00:00.000Z" });

    const child = await createPlant(
      monstera({ name: "Division 1", origin: "division", acquired_at: "2026-11-18", parent_plant_id: parent.id }),
    );
    expect(child.parent).toEqual({
      id: parent.id,
      name: "Parent A",
      status: "divided",
      acquired_at: "2026-11-17",
      ended_at: "2026-11-18T10:00:00.000Z",
    });
    await createPlant(monstera({ name: "Division 2", origin: "division", parent_plant_id: parent.id }));
    const p = (await api("GET", `/api/plants/${parent.id}`)).json();
    expect(p.parent).toBeNull();
    expect(p.children).toBe(2);
    const listed = (await api("GET", "/api/plants?status=divided")).json();
    expect(listed.map((x: { id: string }) => x.id)).toContain(parent.id);
  });

  it("a plant's parent and acquired date can be set later", async () => {
    const parent = await createPlant(monstera({ name: "Parent B" }));
    const pot = await soilPot();
    const child = await createPlant(
      monstera({ name: "Late child", origin: "division", acquired_at: "2026-11-24", target: site(pot, "S1") }),
    );
    const res = await api("PATCH", `/api/plants/${child.id}`, {
      parent_plant_id: parent.id,
      acquired_at: "2026-11-18",
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({
      acquired_at: "2026-11-18",
      parent: { id: parent.id, name: "Parent B" },
      // The first stage and placement started at acquisition, so they move with it.
      stage: { since: "2026-11-18T00:00:00.000Z" },
      placement: { since: "2026-11-18T00:00:00.000Z" },
    });
    // Clearing the parent.
    expect((await api("PATCH", `/api/plants/${child.id}`, { parent_plant_id: null })).json().parent).toBeNull();
  });

  it("refuses a parent that is the plant itself or one of its descendants", async () => {
    const a = await createPlant(monstera({ name: "Gen 1" }));
    const b = await createPlant(monstera({ name: "Gen 2", origin: "division", parent_plant_id: a.id }));
    const self = await api("PATCH", `/api/plants/${a.id}`, { parent_plant_id: a.id });
    expect(self.statusCode).toBe(400);
    const loop = await api("PATCH", `/api/plants/${a.id}`, { parent_plant_id: b.id });
    expect(loop.statusCode).toBe(400);
    expect(loop.json().error.message).toBe("A plant can't descend from itself");
  });

  it("refuses an acquired date after the plant's history starts", async () => {
    const p = await createPlant(monstera({ name: "Dated", acquired_at: "2026-11-10" }));
    await api("POST", `/api/plants/${p.id}/stage`, { stage: "growing", at: "2026-11-12T09:00:00Z" });
    const res = await api("PATCH", `/api/plants/${p.id}`, { acquired_at: "2026-11-20" });
    expect(res.statusCode).toBe(400);
  });
});

describe("just after local midnight", () => {
  // East of UTC the local date is a day ahead for an hour or two, so a plant added then starts at a midnight UTC
  // that hasn't happened yet. Moving it to its next stage straight away must still work.
  it("a new plant can change stage at once", async () => {
    const { createPlantView, setStage } = await import("../src/plants/service.js");
    const { withActor } = await import("../src/activity/context.js");
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const view = await withActor({ type: "user", id: null, label: "You" }, async () => {
      const p = await createPlantView(
        t.db,
        { name: "Midnight pepper", species_id: "capsicum-annuum", origin: "seed" } as never,
        { today: tomorrow },
      );
      return setStage(t.db, p.id, "flowering");
    });
    expect(view.stage.stage).toBe("flowering");
  });
});
