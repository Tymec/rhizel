import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { species } from "../src/db/schema.js";
import { fillMissingKeys, syncBuiltinSpecies } from "../src/species/sync.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, SPECIES_DATA_DIR, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(async () => {
  await t?.close();
});

const { api } = careApi(() => t);
const body = async (id: string) => {
  const { source: _s, edited: _e, ...rest } = (await api("GET", `/api/species/${id}`)).json();
  return rest as Record<string, unknown>;
};
const stored = async (id: string) =>
  ((await t.db.select().from(species).where(eq(species.id, id)))[0]!.data as Record<string, unknown>).seed_life_years;

describe("species seed life", () => {
  it("comes from the built-in files", async () => {
    expect((await body("capsicum-chinense")).seed_life_years).toBe(3);
    expect((await body("solanum-lycopersicum")).seed_life_years).toBe(5);
    expect("seed_life_years" in (await body("persea-americana"))).toBe(false);
  });

  it("is filled in on an edited built-in that never had it", async () => {
    const { seed_life_years: _drop, ...rest } = await body("capsicum-annuum");
    // An edit from before seed life existed: the stored document has no such key.
    await t.db
      .update(species)
      .set({ data: { ...rest, names: { common: "My pepper" } }, editedAt: new Date() })
      .where(eq(species.id, "capsicum-annuum"));
    expect(await stored("capsicum-annuum")).toBeUndefined();
    await syncBuiltinSpecies(t.db, SPECIES_DATA_DIR);
    expect(await stored("capsicum-annuum")).toBe(3);
    expect((await body("capsicum-annuum")).names).toEqual({ common: "My pepper" });
  });

  it("stays cleared when the grower cleared it", async () => {
    const b = await body("capsicum-baccatum");
    expect((await api("PUT", "/api/species/capsicum-baccatum", { ...b, seed_life_years: null })).statusCode).toBe(200);
    expect(await fillMissingKeys(t.db, SPECIES_DATA_DIR)).toBe(0);
    expect(await stored("capsicum-baccatum")).toBeNull();
  });

  it("is kept when an update leaves it out", async () => {
    const { seed_life_years: _drop, ...rest } = await body("solanum-lycopersicum");
    const res = await api("PUT", "/api/species/solanum-lycopersicum", { ...rest, names: { common: "Tomato!" } });
    expect(res.statusCode).toBe(200);
    expect(res.json().seed_life_years).toBe(5);
    expect(await stored("solanum-lycopersicum")).toBe(5);
  });

  it("is the grower's own on a user species", async () => {
    const res = await api("POST", "/api/species", {
      id: "alcea-rosea",
      names: { common: "Hollyhock", latin: "Alcea rosea" },
      kind: "soil",
      stages: ["seedling", "vegetative", "flowering"],
      profiles: {},
      seed_life_years: 4,
    });
    expect(res.statusCode).toBe(201);
    await fillMissingKeys(t.db, SPECIES_DATA_DIR);
    expect(await stored("alcea-rosea")).toBe(4);
  });
});
