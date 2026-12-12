import { appendFileSync, cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLANT_ICONS } from "@rhizel/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { syncBuiltinSpecies } from "../src/species/sync.js";
import { makeTestApp, type TestApp } from "./helpers.js";

const DATA_DIR = fileURLToPath(new URL("../../data/species", import.meta.url));
const FILES = readdirSync(DATA_DIR).filter((f) => f.endsWith(".yaml")).length;

let t: TestApp;
let tmpDir: string;
beforeAll(async () => {
  t = await makeTestApp();
  tmpDir = mkdtempSync(join(tmpdir(), "species-"));
  cpSync(DATA_DIR, tmpDir, { recursive: true });
});
afterAll(async () => {
  await t?.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

const get = async (id: string) => {
  const res = await t.app.inject({ method: "GET", url: `/api/species/${id}`, headers: { cookie: t.cookie } });
  expect(res.statusCode).toBe(200);
  return res.json();
};

// The tests build on each other: insert → idempotent → edit + re-sync → API.
describe("species", () => {
  it("sync inserts builtin files", async () => {
    expect(await syncBuiltinSpecies(t.db, tmpDir)).toEqual({ inserted: FILES, updated: 0, skipped: 0 });
  });

  it("sync is idempotent", async () => {
    expect(await syncBuiltinSpecies(t.db, tmpDir)).toEqual({ inserted: 0, updated: 0, skipped: FILES });
  });

  it("sync skips edited species", async () => {
    const m = await get("monstera-deliciosa");
    const { source: _s, edited: _e, ...body } = m;
    const put = await t.app.inject({
      method: "PUT",
      url: "/api/species/monstera-deliciosa",
      headers: { cookie: t.cookie },
      payload: { ...body, names: { ...body.names, common: "My Monstera" } },
    });
    expect(put.statusCode).toBe(200);

    appendFileSync(join(tmpDir, "monstera-deliciosa.yaml"), "# changed upstream\n");
    appendFileSync(join(tmpDir, "capsicum-annuum.yaml"), "# changed upstream\n");
    expect(await syncBuiltinSpecies(t.db, tmpDir)).toEqual({ inserted: 0, updated: 1, skipped: FILES - 1 });

    const after = await get("monstera-deliciosa");
    expect(after.names.common).toBe("My Monstera");
    expect(after.source).toBe("builtin");
    expect(after.edited).toBe(true);
  });

  it("an invalid file throws naming the file", async () => {
    const bad = mkdtempSync(join(tmpdir(), "species-bad-"));
    appendFileSync(join(bad, "broken.yaml"), "id: broken\nnames: {}\n");
    await expect(syncBuiltinSpecies(t.db, bad)).rejects.toThrow(/broken\.yaml/);
    rmSync(bad, { recursive: true, force: true });
  });

  it("lists species sorted by common name", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/species", headers: { cookie: t.cookie } });
    expect(res.statusCode).toBe(200);
    const names = res.json().map((s: { names: { common: string } }) => s.names.common);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(names).toHaveLength(FILES);
    // Two built-ins with one common name would be one choice twice in the Add plant search.
    expect(new Set(names.map((n: string) => n.toLowerCase())).size).toBe(names.length);
  });

  it("built-in species all name a known icon", async () => {
    const list = (await t.app.inject({ method: "GET", url: "/api/species", headers: { cookie: t.cookie } })).json();
    for (const sp of list) expect(PLANT_ICONS).toContain(sp.icon);
    expect(list.find((sp: { id: string }) => sp.id === "capsicum-annuum").icon).toBe("pepper");
  });

  it("creates a user species", async () => {
    const payload = {
      id: "basil",
      names: { common: "Basil", latin: "Ocimum basilicum" },
      kind: "both",
      stages: ["seedling", "growing"],
      profiles: {},
    };
    const res = await t.app.inject({ method: "POST", url: "/api/species", headers: { cookie: t.cookie }, payload });
    expect(res.statusCode).toBe(201);
    expect((await get("basil")).source).toBe("user");
  });

  it("user species conflict", async () => {
    const payload = {
      id: "capsicum-annuum",
      names: { common: "Mine" },
      kind: "hydro",
      stages: ["seedling"],
      profiles: {},
    };
    const res = await t.app.inject({ method: "POST", url: "/api/species", headers: { cookie: t.cookie }, payload });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("conflict");
  });

  it("rejects an invalid species as invalid input", async () => {
    const payload = { id: "bad", names: { common: "Bad" }, kind: "hydro", stages: ["sprouting"], profiles: {} };
    const res = await t.app.inject({ method: "POST", url: "/api/species", headers: { cookie: t.cookie }, payload });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("invalid_input");
  });

  it("PUT with a mismatched id is invalid input", async () => {
    const payload = { id: "other", names: { common: "X" }, kind: "hydro", stages: ["seedling"], profiles: {} };
    const res = await t.app.inject({
      method: "PUT",
      url: "/api/species/basil",
      headers: { cookie: t.cookie },
      payload,
    });
    expect(res.statusCode).toBe(400);
  });

  it("keeps lux and dli in a profile, and refuses min above max", async () => {
    const sp = await get("capsicum-annuum");
    const { source: _s, edited: _e, ...body } = sp;
    const put = (lux: [number, number]) =>
      t.app.inject({
        method: "PUT",
        url: "/api/species/capsicum-annuum",
        headers: { cookie: t.cookie },
        payload: { ...body, profiles: { ...body.profiles, default: { ...body.profiles.default, lux, dli: [20, 30] } } },
      });
    expect((await put([5, 1])).statusCode).toBe(400);
    expect((await put([20000, 35000])).statusCode).toBe(200);
    expect((await get("capsicum-annuum")).profiles.default).toMatchObject({ lux: [20000, 35000], dli: [20, 30] });
  });

  it("unknown species is 404", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/species/nope", headers: { cookie: t.cookie } });
    expect(res.statusCode).toBe(404);
  });

  it("needs a session", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/species" });
    expect(res.statusCode).toBe(401);
  });
});
