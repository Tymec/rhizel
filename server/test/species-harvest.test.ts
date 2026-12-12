import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { species } from "../src/db/schema.js";
import { syncBuiltinSpecies } from "../src/species/sync.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, SPECIES_DATA_DIR, type TestApp } from "./helpers.js";
import { makeKey, mcpClient } from "./mcpClient.js";

let t: TestApp;
let c: Awaited<ReturnType<typeof mcpClient>>;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  c = await mcpClient(t, (await makeKey(t, "Claude Code")).token);
});
afterAll(async () => {
  await c?.close();
  await t?.close();
});

const { api } = careApi(() => t);
const body = async (id: string) => {
  const { source: _s, edited: _e, ...rest } = (await api("GET", `/api/species/${id}`)).json();
  return rest as Record<string, unknown>;
};
const stored = async (id: string) =>
  ((await t.db.select().from(species).where(eq(species.id, id)))[0]!.data as Record<string, unknown>).harvest;
const tool = async (name: string, args: Record<string, unknown>) => {
  const res = await c.callTool({ name, arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  if (res.isError) throw new Error(`${name}: ${text}`);
  return JSON.parse(text);
};

describe("species grown for harvest", () => {
  it("is off in the built-in files for plants that aren't food, and absent for the rest", async () => {
    for (const id of ["ficus-microcarpa", "monstera-deliciosa", "mixed-planting"])
      expect((await body(id)).harvest).toBe(false);
    expect("harvest" in (await body("solanum-lycopersicum"))).toBe(false);
  });

  it("is filled in on an edited built-in that never had it", async () => {
    const { harvest: _drop, ...rest } = await body("ficus-microcarpa");
    await t.db
      .update(species)
      .set({ data: { ...rest, names: { common: "My ficus" } }, editedAt: new Date() })
      .where(eq(species.id, "ficus-microcarpa"));
    expect(await stored("ficus-microcarpa")).toBeUndefined();
    await syncBuiltinSpecies(t.db, SPECIES_DATA_DIR);
    expect(await stored("ficus-microcarpa")).toBe(false);
    expect((await body("ficus-microcarpa")).names).toEqual({ common: "My ficus" });
  });

  it("stays true on a built-in stored with true after a sync", async () => {
    const data = await body("ficus-microcarpa");
    await t.db
      .update(species)
      .set({ data: { ...data, harvest: true }, editedAt: new Date() })
      .where(eq(species.id, "ficus-microcarpa"));
    await syncBuiltinSpecies(t.db, SPECIES_DATA_DIR);
    expect(await stored("ficus-microcarpa")).toBe(true);
  });

  it("is kept when an update leaves it out, and changed when sent", async () => {
    const { harvest: _drop, ...rest } = await body("monstera-deliciosa");
    const kept = await api("PUT", "/api/species/monstera-deliciosa", rest);
    expect(kept.json().harvest).toBe(false);
    const back = await api("PUT", "/api/species/monstera-deliciosa", { ...rest, harvest: true });
    expect(back.json().harvest).toBe(true);
  });

  it("assistants can create and update it", async () => {
    const made = await tool("create_species", {
      id: "howea-forsteriana",
      names: { common: "Kentia palm", latin: "Howea forsteriana" },
      kind: "soil",
      stages: ["growing"],
      harvest: false,
    });
    expect(made.harvest).toBe(false);
    const { source: _s, edited: _e, ...doc } = made;
    const updated = await tool("update_species", { ...doc, harvest: true });
    expect(updated.harvest).toBe(true);
    expect((await tool("get_species", { id: "howea-forsteriana" })).harvest).toBe(true);
  });
});
