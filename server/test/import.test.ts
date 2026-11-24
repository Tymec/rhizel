import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { journalEntry, plant } from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let box: { id: string; sites: { id: string; site_key: string }[] };
let pot: { id: string; sites: { id: string }[] };
let tray: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  const room = (await api("POST", "/api/locations", { name: "Room" })).json().id;
  box = (
    await api("POST", "/api/systems", {
      location_id: room,
      type: "dwc",
      name: "Eurobox",
      container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 14 },
      layout: { type: "grid", rows: 2, cols: 3, pitch_mm: 125, pot_mm: 50, margin_mm: 20 },
    })
  ).json();
  pot = (
    await api("POST", "/api/systems", {
      location_id: room,
      type: "soil_pot",
      name: "Window pot",
      container: { shape: "round", dims_mm: { top_d: 200, h: 200 }, volume_l: 5 },
      layout: { type: "single" },
    })
  ).json();
  tray = (
    await api("POST", "/api/vessels", { location_id: room, name: "Cube tray", kind: "cube_tray", medium: "rockwool" })
  ).json().id;
  // Two places called "Twin": a vessel and a single-site system.
  await api("POST", "/api/vessels", { location_id: room, name: "Twin", kind: "jar", medium: "water" });
  await api("POST", "/api/systems", {
    location_id: room,
    type: "soil_pot",
    name: "twin",
    container: { shape: "round", dims_mm: { top_d: 200, h: 200 }, volume_l: 5 },
    layout: { type: "single" },
  });
});
afterAll(async () => {
  await t?.close();
});

function api(method: "GET" | "POST", url: string, payload?: unknown) {
  return t.app.inject({
    method,
    url,
    headers: { cookie: t.cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}
async function preview(text: string) {
  const res = await api("POST", "/api/plants/import/preview", { text });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as {
    format: string;
    errors: { line: number; message: string }[];
    rows: { line: number; plant: Record<string, unknown> | null; errors: string[]; warnings: string[] }[];
  };
}
const plantCount = async () => (await t.db.select().from(plant)).length;

describe("bulk add", () => {
  it("resolves species by latin or common name", async () => {
    const res = await preview("name,species\nA,Capsicum annuum\nB,pepper\nC,MONSTERA-DELICIOSA\nD,Dragon fruit\n");
    expect(res.rows.map((r) => r.plant?.species_id ?? null)).toEqual([
      "capsicum-annuum",
      "capsicum-annuum",
      "monstera-deliciosa",
      null,
    ]);
    expect(res.rows[3]!.errors).toEqual(['Unknown species "Dragon fruit"']);
  });

  it("resolves where to a vessel, a single-site system, or 'System R1C2'", async () => {
    const res = await preview(
      "name,species,where\nA,pepper,cube tray\nB,pepper,Window pot\nC,pepper,eurobox r1c2\nD,pepper,\nE,pepper,Eurobox\nF,pepper,Nowhere\n",
    );
    const targets = res.rows.map((r) => (r.plant ? r.plant.target : "error"));
    expect(targets).toEqual([
      { type: "vessel", id: tray },
      { type: "site", id: pot.sites[0]!.id },
      { type: "site", id: box.sites.find((s) => s.site_key === "R1C2")!.id },
      null,
      "error",
      "error",
    ]);
    expect(res.rows[4]!.errors[0]).toBe('"Eurobox" has 6 sites: add one, e.g. "Eurobox R1C1"');
    expect(res.rows[5]!.errors[0]).toBe('No place called "Nowhere"');
  });

  it("ambiguous place is an error", async () => {
    const res = await preview("name,species,where\nA,pepper,twin\n");
    expect(res.rows[0]!.errors).toEqual(["2 places are called twin"]);
  });

  it("checks stage, origin and date", async () => {
    const res = await preview(
      "name,species,stage,origin,since\nA,monstera,fruiting,,\nB,pepper,,stolen,\nC,pepper,,,2026-02-30\nD,monstera,,cutting,2026-02-01\n",
    );
    expect(res.rows[0]!.errors).toEqual(["fruiting isn't a stage of Monstera"]);
    expect(res.rows[1]!.errors).toEqual(["Origin must be one of seed, cutting, division, bought"]);
    expect(res.rows[2]!.errors).toEqual(["Since must be a date like 2026-05-01"]);
    expect(res.rows[3]).toMatchObject({ errors: [], plant: { origin: "cutting", acquired_at: "2026-02-01" } });
    expect(res.rows[0]!.plant).toBeNull();
  });

  it("warns about names already in use", async () => {
    await api("POST", "/api/plants", { name: "Old timer", species_id: "capsicum-annuum", origin: "bought" });
    const res = await preview("name,species\nOld timer,pepper\nNew,pepper\nNew,pepper\n");
    expect(res.rows.map((r) => r.warnings)).toEqual([
      ['A plant called "Old timer" already exists'],
      [],
      ['"New" appears more than once in this list'],
    ]);
    expect(res.rows.every((r) => r.errors.length === 0)).toBe(true);
  });

  it("import is all or nothing", async () => {
    const before = await plantCount();
    const res = await api("POST", "/api/plants/import", { text: "name,species\nA,pepper\nB,nonsense\nC,pepper\n" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
    expect(res.json().error.issues.rows[1].errors).toEqual(['Unknown species "nonsense"']);
    expect(await plantCount()).toBe(before);
  });

  it("refuses an empty list", async () => {
    expect((await api("POST", "/api/plants/import", { text: "name,species\n" })).statusCode).toBe(400);
  });

  it("imports the rows and their notes", async () => {
    const before = await plantCount();
    const text = [
      "| Name | Species | Cultivar | Origin | Where | Stage | Since | Notes |",
      "|---|---|---|---|---|---|---|---|",
      "| *e.g. Tomato 1* | *Solanum lycopersicum* | | | | | | |",
      "| Imp 1 | Capsicum annuum | Kalocsai | seed | Eurobox R2C1 | vegetative | 2026-03-01 | From seed |",
      "| Imp 2 | Monstera | | cutting | Cube tray | | | |",
      "| Imp 3 | tomato | | bought | | fruiting | 2026-06-01 | |",
    ].join("\n");
    const res = await api("POST", "/api/plants/import", { text });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toEqual({ created: 3 });
    expect(await plantCount()).toBe(before + 3);

    const list = (await api("GET", "/api/plants")).json() as {
      name: string;
      id: string;
      stage: { stage: string };
      placement: unknown;
      cultivar: string | null;
    }[];
    const imp1 = list.find((p) => p.name === "Imp 1")!;
    expect(imp1).toMatchObject({
      cultivar: "Kalocsai",
      stage: { stage: "vegetative" },
      placement: { type: "site", site_key: "R2C1" },
    });
    expect(list.find((p) => p.name === "Imp 2")).toMatchObject({
      stage: { stage: "rooting" },
      placement: { type: "vessel", vessel_id: tray },
    });
    const notes = await t.db.select().from(journalEntry).where(eq(journalEntry.plantId, imp1.id));
    expect(notes.map((n) => n.text)).toEqual(["From seed"]);
  });
});
