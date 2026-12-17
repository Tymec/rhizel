import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { species } from "../src/db/schema.js";
import { syncBuiltinSpecies } from "../src/species/sync.js";
import { makeTestApp, type TestApp } from "./helpers.js";

const DATA_DIR = fileURLToPath(new URL("../../data/species", import.meta.url));

let t: TestApp;
let tmpDir: string;
beforeAll(async () => {
  t = await makeTestApp();
  tmpDir = mkdtempSync(join(tmpdir(), "species-aliases-"));
  cpSync(DATA_DIR, tmpDir, { recursive: true });
  await syncBuiltinSpecies(t.db, tmpDir);
});
afterAll(async () => {
  await t?.close();
  rmSync(tmpDir, { recursive: true, force: true });
});

const call = (method: "GET" | "PUT" | "POST", url: string, payload?: unknown) =>
  t.app.inject({ method, url, headers: { cookie: t.cookie }, ...(payload ? { payload: payload as object } : {}) });

describe("species aliases", () => {
  it("a built-in species lists with no aliases", async () => {
    const res = await call("GET", "/api/species/capsicum-annuum");
    expect(res.statusCode).toBe(200);
    expect(res.json().aliases).toEqual([]);
  });

  it("a sync never overwrites aliases, and they are not part of the species data", async () => {
    const before = (await call("GET", "/api/species/capsicum-annuum")).json();
    const { source: _s, edited: _e, aliases: _a, ...doc } = before;
    const put = await call("PUT", "/api/species/capsicum-annuum", { ...doc, aliases: ["Chili"] });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json().aliases).toEqual(["Chili"]);

    const [row] = await t.db.select().from(species).where(eq(species.id, "capsicum-annuum"));
    expect(row!.aliases).toEqual(["Chili"]);
    expect(row!.data).not.toHaveProperty("aliases");

    // Syncing again leaves the stored aliases alone.
    await syncBuiltinSpecies(t.db, tmpDir);
    const after = await call("GET", "/api/species/capsicum-annuum");
    expect(after.json().aliases).toEqual(["Chili"]);
  });

  it("a user species keeps aliases beside its document", async () => {
    const base = (await call("GET", "/api/species/capsicum-annuum")).json();
    const { source: _s, edited: _e, aliases: _a, ...doc } = base;
    const mine = { ...doc, id: "test-aliased", names: { ...doc.names, common: "Test plant" } };
    const dup = await call("POST", "/api/species", { ...mine, aliases: ["Tester", "tester"] });
    expect(dup.statusCode).toBe(400);
    const ok = await call("POST", "/api/species", { ...mine, aliases: ["Tester"] });
    expect(ok.statusCode, ok.body).toBe(201);
    const [row] = await t.db.select().from(species).where(eq(species.id, "test-aliased"));
    expect(row!.aliases).toEqual(["Tester"]);
    expect(row!.data).not.toHaveProperty("aliases");
  });
});
