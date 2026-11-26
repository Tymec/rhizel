import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { maintenance } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, tote, pot, plant, vessel } = careApi(() => t);
beforeAll(async () => {
  t = await makeTestApp({ species: true });
});
afterAll(() => t?.close());

type P = { id: string; name: string };
const uniq = (p: string) => `${p} ${randomUUID().slice(0, 8)}`;
const product = (name: string, extra: object = {}): Promise<P> =>
  ok("POST", "/api/products", { name: uniq(name), product_role: "nutrient", unit: "l", size: 1, ...extra }, 201);
const tenLitres = async () =>
  tote(await room(), { container: { shape: "rect", dims_mm: { l: 400, w: 300, h: 220 }, volume_l: 10 } });
const dose = (q: string) => ok("GET", `/api/dose?${q}`);
const change = (sysId: string, uses: { product_id: string; amount: number }[], kind = "reservoir_change") =>
  ok("POST", "/api/maintenance", { scope_type: "system", scope_id: sysId, kind, uses }, 201);
const grow = (sys: { sites: { id: string }[] }, stages: string[]) =>
  Promise.all(stages.map((stage, i) => plant({ type: "site", id: sys.sites[i]!.id }, { stage })));

describe("dose prefill", () => {
  it("no history: no items, litres from the reservoir", async () => {
    const sys = await tenLitres();
    expect(await dose(`scope_type=system&scope_id=${sys.id}`)).toEqual({ litres: 10, stage: null, items: [] });
  });

  it("the last change's nutrients and supplements, dosed for the stage most plants are in", async () => {
    const sys = await tenLitres();
    await grow(sys, ["flowering", "flowering", "vegetative"]);
    const a = await product("Part A", { dose_by_stage: { flowering: 4, vegetative: 2 }, dose_per_l: 3 });
    const b = await product("Part B");
    const calmag = await product("Cal-Mag", { product_role: "supplement", dose_per_l: 1 });
    const hocl = await product("HOCl", { product_role: "sanitiser", unit: "ml", size: 1000, dose_per_l: 2 });
    await change(sys.id, [
      { product_id: a.id, amount: 30 },
      { product_id: b.id, amount: 35 },
      { product_id: calmag.id, amount: 8 },
      { product_id: hocl.id, amount: 20 },
    ]);
    expect(await dose(`scope_type=system&scope_id=${sys.id}`)).toEqual({
      litres: 10,
      stage: "flowering",
      items: [
        { product_id: a.id, name: a.name, amount: 40, per_l: 4, from: "stage" },
        { product_id: b.id, name: b.name, amount: 35, per_l: null, from: "last" },
        { product_id: calmag.id, name: calmag.name, amount: 10, per_l: 1, from: "per_l" },
      ],
    });
  });

  it("a tie goes to the later stage", async () => {
    const sys = await tenLitres();
    await grow(sys, ["vegetative", "flowering"]);
    expect((await dose(`scope_type=system&scope_id=${sys.id}`)).stage).toBe("flowering");
  });

  it("the newest nutrient-kind log with nutrients wins; other kinds and ended plants don't count", async () => {
    const sys = await tenLitres();
    const [veg] = await grow(sys, ["vegetative", "flowering"]);
    await ok("POST", `/api/plants/${veg!.id}/end`, { status: "dead", reason: "Root rot" });
    const old = await product("Old A", { dose_per_l: 1 });
    const fresh = await product("New A", { dose_per_l: 2 });
    await change(sys.id, [{ product_id: old.id, amount: 10 }]);
    await change(sys.id, [{ product_id: fresh.id, amount: 20 }], "top_up");
    await change(sys.id, [{ product_id: old.id, amount: 10 }], "clean");
    const d = await dose(`scope_type=system&scope_id=${sys.id}`);
    expect(d.stage).toBe("flowering");
    expect(d.items.map((i: { product_id: string }) => i.product_id)).toEqual([fresh.id]);
  });

  it("an archived product in the last set is left out; litres overrides the volume", async () => {
    const sys = await tenLitres();
    const a = await product("Part A", { dose_per_l: 2 });
    const gone = await product("Gone", { dose_per_l: 2 });
    await change(sys.id, [
      { product_id: a.id, amount: 20 },
      { product_id: gone.id, amount: 20 },
    ]);
    await ok("POST", `/api/products/${gone.id}/archive`);
    const d = await dose(`scope_type=system&scope_id=${sys.id}&litres=3.5`);
    expect(d.litres).toBe(3.5);
    expect(d.items).toEqual([{ product_id: a.id, name: a.name, amount: 7, per_l: 2, from: "per_l" }]);
  });

  it("never a 0 ml row: a zero dose for the stage is left out", async () => {
    const sys = await tenLitres();
    await grow(sys, ["seedling"]);
    const a = await product("Part A", { dose_by_stage: { seedling: 0 }, dose_per_l: 2 });
    await change(sys.id, [{ product_id: a.id, amount: 20 }]);
    expect((await dose(`scope_type=system&scope_id=${sys.id}`)).items).toEqual([]);
  });

  it("a plant in a system gets its system's prefill; a vessel falls back to last litres, else 1", async () => {
    const sys = await tenLitres();
    const [p] = await grow(sys, ["flowering"]);
    const a = await product("Part A", { dose_per_l: 2 });
    await change(sys.id, [{ product_id: a.id, amount: 20 }]);
    expect(await dose(`scope_type=plant&scope_id=${p!.id}`)).toMatchObject({
      litres: 10,
      stage: "flowering",
      items: [{ product_id: a.id, amount: 20 }],
    });

    const v = await vessel(await room());
    expect(await dose(`scope_type=vessel&scope_id=${v.id}`)).toEqual({ litres: 1, stage: null, items: [] });
    await ok(
      "POST",
      "/api/maintenance",
      {
        scope_type: "vessel",
        scope_id: v.id,
        kind: "fertilize",
        data: { litres: 2 },
        uses: [{ product_id: a.id, amount: 4 }],
      },
      201,
    );
    expect(await dose(`scope_type=vessel&scope_id=${v.id}`)).toMatchObject({ litres: 2, items: [{ amount: 4 }] });
  });

  it("a potted plant's fertilize gets its last set at its own last litres, never the pot's size", async () => {
    const r = await room();
    const potted = await pot(r);
    const pl = await plant({ type: "site", id: potted.sites[0]!.id }, { stage: "vegetative" });
    const feed = await product("Tomato feed");
    const q = `scope_type=plant&scope_id=${pl.id}&kind=fertilize`;
    // Nothing yet: 1 L, not the 5 L pot.
    expect(await dose(q)).toEqual({ litres: 1, stage: "vegetative", items: [] });
    await ok(
      "POST",
      "/api/maintenance",
      {
        scope_type: "plant",
        scope_id: pl.id,
        kind: "fertilize",
        data: { litres: 2 },
        uses: [{ product_id: feed.id, amount: 6 }],
      },
      201,
    );
    expect(await dose(q)).toMatchObject({ litres: 2, items: [{ product_id: feed.id, amount: 6, from: "last" }] });
    // Without a kind it reads as a reservoir change, on the pot.
    expect(await dose(`scope_type=plant&scope_id=${pl.id}`)).toMatchObject({ items: [] });
  });

  it("change water without a reservoir volume takes the last litres, not the container's", async () => {
    const r = await room();
    const potted = await pot(r);
    expect(await dose(`scope_type=system&scope_id=${potted.id}&kind=change_water`)).toMatchObject({ litres: 1 });
    expect(await dose(`scope_type=system&scope_id=${potted.id}&kind=fertilize`)).toMatchObject({ litres: 1 });
    expect(await dose(`scope_type=system&scope_id=${potted.id}`)).toMatchObject({ litres: 5 });
  });

  it("an old row with litres as text doesn't break the prefill", async () => {
    const v = await vessel(await room());
    await t.db.insert(maintenance).values({
      scopeType: "vessel",
      scopeId: v.id,
      kind: "fertilize",
      time: new Date(),
      data: { litres: "lots" },
      source: "user",
    });
    expect(await dose(`scope_type=vessel&scope_id=${v.id}`)).toEqual({ litres: 1, stage: null, items: [] });
  });

  it("an unknown scope is 404", async () => {
    expect((await api("GET", `/api/dose?scope_type=system&scope_id=${randomUUID()}`)).statusCode).toBe(404);
  });
});
