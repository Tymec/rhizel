import { desc } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { activity, node } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, vessel: newVessel, pot, plant } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true, nodes: true });
});
afterAll(() => t?.close());

type Made = { id: string; name: string | null; patch: string; method: "PATCH" | "PUT"; body?: object };
type Kind = {
  kind: string;
  /** Skipped from the own-name check (a seed batch has no name of its own). */
  noOwnName?: boolean;
  make: (aliases?: string[]) => Promise<Made>;
};
let n = 0;
const uniq = (s: string) => `${s} ${++n}-${Math.random().toString(36).slice(2, 6)}`;

const KINDS: Kind[] = [
  {
    kind: "area",
    make: async (aliases) => {
      const r = await room();
      const name = uniq("Shelf");
      const a = await ok("POST", "/api/areas", { location_id: r, name, ...(aliases && { aliases }) }, 201);
      return { id: a.id, name, patch: `/api/areas/${a.id}`, method: "PATCH" };
    },
  },
  {
    kind: "location",
    make: async (aliases) => {
      const name = uniq("Room");
      const l = await ok("POST", "/api/locations", { name, ...(aliases && { aliases }) }, 201);
      return { id: l.id, name, patch: `/api/locations/${l.id}`, method: "PATCH" };
    },
  },
  {
    kind: "rack",
    make: async (aliases) => {
      const name = uniq("Rack");
      const r = await ok("POST", "/api/racks", { location_id: await room(), name, ...(aliases && { aliases }) }, 201);
      return { id: r.id, name, patch: `/api/racks/${r.id}`, method: "PATCH" };
    },
  },
  {
    kind: "system",
    make: async (aliases) => {
      const name = uniq("Pot");
      const s = await pot(await room(), { name, ...(aliases && { aliases }) });
      return { id: s.id, name, patch: `/api/systems/${s.id}`, method: "PATCH" };
    },
  },
  {
    kind: "vessel",
    make: async (aliases) => {
      const name = uniq("Tray");
      const v = await newVessel(await room(), { name, ...(aliases && { aliases }) });
      return { id: v.id, name, patch: `/api/vessels/${v.id}`, method: "PATCH" };
    },
  },
  {
    kind: "batch",
    noOwnName: true,
    make: async (aliases) => {
      const v = await newVessel(await room());
      const p = await ok(
        "POST",
        "/api/packets",
        { species_id: "capsicum-annuum", count_kind: "exact", count: 10 },
        201,
      );
      const b = await ok(
        "POST",
        "/api/seed-batches",
        { vessel_id: v.id, packet_id: p.id, sown_count: 5, ...(aliases && { aliases }) },
        201,
      );
      return { id: b.id, name: null, patch: `/api/seed-batches/${b.id}`, method: "PATCH" };
    },
  },
  {
    kind: "plant",
    make: async (aliases) => {
      const name = uniq("Plant");
      const v = await newVessel(await room());
      const p = await plant({ type: "vessel", id: v.id }, { name, ...(aliases && { aliases }) });
      return { id: p.id, name, patch: `/api/plants/${p.id}`, method: "PATCH" };
    },
  },
  {
    kind: "equipment",
    make: async (aliases) => {
      const name = uniq("Lamp");
      const e = await ok(
        "POST",
        "/api/equipment",
        { location_id: await room(), kind: "light", name, watts: 20, hours_per_day: 12, ...(aliases && { aliases }) },
        201,
      );
      return { id: e.id, name, patch: `/api/equipment/${e.id}`, method: "PATCH" };
    },
  },
  {
    kind: "product",
    make: async (aliases) => {
      const name = uniq("Feed");
      const p = await ok(
        "POST",
        "/api/products",
        { name, product_role: "nutrient", unit: "ml", size: 500, ...(aliases && { aliases }) },
        201,
      );
      return { id: p.id, name, patch: `/api/products/${p.id}`, method: "PATCH" };
    },
  },
  {
    kind: "packet",
    make: async (aliases) => {
      const name = uniq("Cultivar");
      const p = await ok(
        "POST",
        "/api/packets",
        { species_id: "capsicum-annuum", cultivar: name, count_kind: "unknown", ...(aliases && { aliases }) },
        201,
      );
      return { id: p.id, name, patch: `/api/packets/${p.id}`, method: "PATCH" };
    },
  },
  {
    kind: "species",
    make: async (aliases) => {
      const id = `alias-${Math.random().toString(36).slice(2, 8)}`;
      const name = uniq("Herb");
      const {
        source: _s,
        edited: _e,
        aliases: _a,
        ...base
      } = (await ok("GET", "/api/species/capsicum-annuum")) as Record<string, any>;
      const body = { ...base, id, names: { ...base.names, common: name } };
      const s = await ok("POST", "/api/species", { ...body, ...(aliases && { aliases }) }, 201);
      return { id: s.id, name, patch: `/api/species/${id}`, method: "PUT", body };
    },
  },
];

const send = async (m: Made, extra: object) => api(m.method, m.patch, { ...(m.body ?? {}), ...extra });
const lastActivity = async () => (await t.db.select().from(activity).orderBy(desc(activity.time)).limit(1))[0]!;

describe.each(KINDS)("aliases on $kind", ({ kind, make, noOwnName }) => {
  it(`${kind} create accepts aliases and the view returns them`, async () => {
    const m = await make(["First", "Second"]);
    const res = await send(m, kind === "area" ? { kind: "other" } : {});
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().aliases).toEqual(["First", "Second"]);
  });

  it(`${kind} patch replaces the aliases`, async () => {
    const m = await make(["First", "Second"]);
    const res = await send(m, { aliases: ["Zed", "Alpha"] });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().aliases).toEqual(["Zed", "Alpha"]);
    expect((await send(m, { aliases: [] })).json().aliases).toEqual([]);
  });

  it(`${kind} patch without aliases keeps them`, async () => {
    const m = await make(["Keep"]);
    const res = await send(
      m,
      kind === "area"
        ? { kind: "other" }
        : kind === "location"
          ? { notes: "x" }
          : ["system", "equipment", "product", "packet"].includes(kind)
            ? { notes: "x" }
            : kind === "vessel"
              ? { kind: "cube_tray" }
              : kind === "batch"
                ? { first_sprout_on: null }
                : kind === "plant"
                  ? { cultivar: "x" }
                  : kind === "rack"
                    ? { name: uniq("Rack") }
                    : {},
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().aliases).toEqual(["Keep"]);
  });

  (noOwnName ? it.skip : it)(`${kind} refuses an alias equal to its own name`, async () => {
    const m = await make();
    const res = await send(m, { aliases: [m.name!.toUpperCase()] });
    expect(res.statusCode, res.body).toBe(400);
  });

  it(`${kind} refuses eleven aliases with 400`, async () => {
    const m = await make();
    const res = await send(m, { aliases: Array.from({ length: 11 }, (_, i) => `Other ${i}`) });
    expect(res.statusCode, res.body).toBe(400);
  });

  it(`${kind} patch writes the alias change into the activity diff`, async () => {
    const m = await make();
    await send(m, { aliases: ["Changed"] });
    const last = await lastActivity();
    const data = last.data as { changes?: Record<string, unknown>; fields?: string[] };
    expect(JSON.stringify(data)).toContain("aliases");
    if (data.changes) expect(data.changes.aliases).toEqual([[], ["Changed"]]);
  });
});

describe("alias order and nodes", () => {
  it("alias lists come back in the order they were saved", async () => {
    const m = await KINDS[1]!.make(["Zulu", "Alpha", "Mike"]);
    expect((await send(m, {})).json().aliases).toEqual(["Zulu", "Alpha", "Mike"]);
  });

  it("a node with no name still takes aliases", async () => {
    await t.db.insert(node).values({ id: "rz-unit-a1b2c3", role: "unit" });
    const res = await api("PATCH", "/api/nodes/rz-unit-a1b2c3", { aliases: ["Greenhouse unit"] });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().aliases).toEqual(["Greenhouse unit"]);
    const again = await api("PATCH", "/api/nodes/rz-unit-a1b2c3", { aliases: ["Greenhouse unit", "Spare"] });
    expect(again.json().aliases).toEqual(["Greenhouse unit", "Spare"]);
  });
});
