import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { node } from "../src/db/schema.js";
import { findEntities } from "../src/mcp/find.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { ok, room, pot, vessel, plant, tool } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

const look = (query: string, kinds?: string[]) => findEntities(t.db, query, { kinds: kinds as never });

describe("find and aliases", () => {
  it("matches a plant by its alias and returns matched", async () => {
    const v = await vessel(await room());
    const p = await plant({ type: "vessel", id: v.id }, { name: "Wiktor", aliases: ["Zorbaxx"] });
    const res = await look("zorbaxx", ["plant"]);
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ id: p.id, kind: "plant", name: "Wiktor", matched: "Zorbaxx" });
  });

  it("does not set matched when the real name wins", async () => {
    const v = await vessel(await room());
    await plant({ type: "vessel", id: v.id }, { name: "Quillon", aliases: ["Quillon pepper"] });
    const res = await look("quillon", ["plant"]);
    expect(res).toHaveLength(1);
    expect(res[0]).not.toHaveProperty("matched");
  });

  it("matches accents and case in aliases", async () => {
    const v = await vessel(await room());
    const p = await plant({ type: "vessel", id: v.id }, { name: "Plain", aliases: ["Żółwik Ćma"] });
    const res = await look("ZOLWIK cma", ["plant"]);
    expect(res.map((m) => m.id)).toContain(p.id);
  });

  it("returns both things that share an alias", async () => {
    const r = await room();
    const a = await vessel(r, { name: "Tray one", aliases: ["Shared nickname"] });
    const b = await vessel(r, { name: "Tray two", aliases: ["Shared nickname"] });
    const res = await look("shared nickname", ["vessel"]);
    expect(res.map((m) => m.id).sort()).toEqual([a.id, b.id].sort());
  });

  it("gives results without an alias match no matched field", async () => {
    const r = await room();
    await vessel(r, { name: "Plainvessel", aliases: ["Other"] });
    const res = await look("plainvessel", ["vessel"]);
    expect(res).toHaveLength(1);
    expect(res[0]).not.toHaveProperty("matched");
  });

  it("matches each kind by alias", async () => {
    const r = await room("Aliasroom");
    await ok("PATCH", `/api/locations/${r}`, { aliases: ["Kwazar room"] });
    const shelf = await ok(
      "POST",
      "/api/areas",
      { location_id: r, name: "Plain shelf", aliases: ["Kwazar shelf"] },
      201,
    );
    const rack = await ok("POST", "/api/racks", { location_id: r, name: "Plain rack", aliases: ["Kwazar rack"] }, 201);
    const sys = await pot(r, { name: "Plain pot", aliases: ["Kwazar pot"] });
    const ves = await vessel(r, { name: "Plain tray", aliases: ["Kwazar tray"] });
    const eq = await tool(r, { name: "Plain tool", aliases: ["Kwazar tool"] });
    const prod = await ok(
      "POST",
      "/api/products",
      { name: "Plain feed", product_role: "nutrient", unit: "ml", size: 500, aliases: ["Kwazar feed"] },
      201,
    );
    const packet = await ok(
      "POST",
      "/api/packets",
      { species_id: "capsicum-annuum", cultivar: "Plain cultivar", count_kind: "unknown", aliases: ["Kwazar seeds"] },
      201,
    );
    await t.db.insert(node).values({ id: "rz-unit-a1b2c3", role: "unit", aliases: ["Kwazar node"] });
    const base = (await ok("GET", "/api/species/capsicum-annuum")) as Record<string, any>;
    const { source: _s, edited: _e, aliases: _a, ...doc } = base;
    const spec = await ok(
      "POST",
      "/api/species",
      { ...doc, id: "spec-9031", names: { ...doc.names, common: "Plain herb" }, aliases: ["Kwazar herb"] },
      201,
    );
    const expected: [string, string, string][] = [
      ["room", r, "Kwazar room"],
      ["area", shelf.id, "Kwazar shelf"],
      ["rack", rack.id, "Kwazar rack"],
      ["system", sys.id, "Kwazar pot"],
      ["vessel", ves.id, "Kwazar tray"],
      ["equipment", eq.id, "Kwazar tool"],
      ["product", prod.id, "Kwazar feed"],
      ["packet", packet.id, "Kwazar seeds"],
      ["node", "rz-unit-a1b2c3", "Kwazar node"],
      ["species", spec.id, "Kwazar herb"],
    ];
    for (const [kind, id, alias] of expected) {
      const res = await look(alias, [kind]);
      expect(res, kind).toHaveLength(1);
      expect(res[0], kind).toMatchObject({ id, kind, matched: alias });
    }
  });

  it("does not search seed batches", async () => {
    const v = await vessel(await room());
    const p = await ok("POST", "/api/packets", { species_id: "capsicum-annuum", count_kind: "exact", count: 10 }, 201);
    await ok(
      "POST",
      "/api/seed-batches",
      { vessel_id: v.id, packet_id: p.id, sown_count: 5, aliases: ["Batchonly nickname"] },
      201,
    );
    expect(await look("batchonly nickname")).toEqual([]);
  });
});
