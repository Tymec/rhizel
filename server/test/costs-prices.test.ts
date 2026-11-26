import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { harvestValueMinor, priceOn } from "../src/costs/prices.js";
import { activity } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
const { api, ok, room, plant, vessel } = careApi(() => t);
let roomId: string;
beforeAll(async () => {
  t = await makeTestApp({ species: true });
  roomId = await room();
});
afterAll(() => t?.close());

const grow = async (species_id: string) =>
  (await plant({ type: "vessel", id: (await vessel(roomId)).id }, { species_id })).id as string;
const harvests = async (id: string) => (await ok("GET", `/api/plants/${id}/harvests`)).harvests as any[];

describe("priceOn", () => {
  const rows = [
    { from_on: "2026-01-01", per_kwh: 1.1 },
    { from_on: "2025-01-01", per_kwh: 0.98 },
  ];
  it("takes the latest price on or before the day, rows in any order", () => {
    expect(priceOn(rows, "2025-12-31")?.per_kwh).toBe(0.98);
    expect(priceOn(rows, "2026-01-01")?.per_kwh).toBe(1.1);
    expect(priceOn(rows, "2024-06-01")).toBeNull();
    expect(priceOn([], "2026-01-01")).toBeNull();
  });
});

describe("harvestValueMinor", () => {
  const h = (weight_g: number | null, count: number | null, value_minor: number | null = null) => ({
    weight_g,
    count,
    value_minor,
  });
  it("override beats prices; per_kg then per_piece; rounds half away from zero", () => {
    expect(harvestValueMinor(h(50, null, 500), { per_kg: 40, per_piece: null })).toEqual({
      minor: 500,
      from: "override",
    });
    expect(harvestValueMinor(h(50, null), { per_kg: 40, per_piece: null })).toEqual({ minor: 200, from: "per_kg" });
    // 175 g at 0.2/kg is exactly 3.5 minor units (the float product is 3.4999999999999996): rounds up to 4.
    expect(harvestValueMinor(h(175, null), { per_kg: 0.2, per_piece: null }).minor).toBe(4);
    expect(harvestValueMinor(h(1, null), { per_kg: 0.5, per_piece: null }).minor).toBe(0);
    expect(harvestValueMinor(h(1, null), { per_kg: 1, per_piece: null }).minor).toBe(0);
    expect(harvestValueMinor(h(5, null), { per_kg: 1, per_piece: null }).minor).toBe(1);
    expect(harvestValueMinor(h(null, 3), { per_kg: 40, per_piece: 5 })).toEqual({ minor: 1500, from: "per_piece" });
    expect(harvestValueMinor(h(100, 2), { per_kg: null, per_piece: 5 })).toEqual({ minor: 1000, from: "per_piece" });
    expect(harvestValueMinor(h(100, null), { per_kg: null, per_piece: 5 })).toEqual({ minor: null, from: null });
    expect(harvestValueMinor(h(100, null), null)).toEqual({ minor: null, from: null });
  });
});

describe("energy prices", () => {
  it("lists newest first, replaces the same day, deletes", async () => {
    await ok("POST", "/api/energy-prices", { from_on: "2025-01-01", per_kwh: 0.98 }, 201);
    await ok("POST", "/api/energy-prices", { from_on: "2026-01-01", per_kwh: 1.1 }, 201);
    await ok("POST", "/api/energy-prices", { from_on: "2026-01-01", per_kwh: 1.2 }, 201);
    const list = await ok("GET", "/api/energy-prices");
    expect(list.map((p: any) => [p.from_on, p.per_kwh])).toEqual([
      ["2026-01-01", 1.2],
      ["2025-01-01", 0.98],
    ]);
    await ok("DELETE", `/api/energy-prices/${list[0].id}`, undefined, 204);
    expect(await ok("GET", "/api/energy-prices")).toHaveLength(1);
    expect((await api("DELETE", `/api/energy-prices/${list[0].id}`)).statusCode).toBe(404);
    expect((await api("POST", "/api/energy-prices", { from_on: "2026-01-01", per_kwh: 0 })).statusCode).toBe(400);
  });
});

describe("market prices and harvest values", () => {
  it("values harvests by the price in force on their day", async () => {
    const id = await grow("capsicum-annuum");
    const p = await ok("POST", "/api/species/capsicum-annuum/prices", { from_on: "2026-09-01", per_kg: 40 }, 201);
    const a = await ok("POST", `/api/plants/${id}/harvests`, { at: "2026-11-20T12:00:00Z", weight_g: 50 }, 201);
    const b = await ok("POST", `/api/plants/${id}/harvests`, { at: "2026-08-30T12:00:00Z", weight_g: 50 }, 201);
    const c = await ok("POST", `/api/plants/${id}/harvests`, { at: "2026-11-21T12:00:00Z", weight_g: 50 }, 201);
    expect([a.value_minor, a.value_from, a.override_minor]).toEqual([200, "per_kg", null]);
    const patched = await ok("PATCH", `/api/plants/${id}/harvests/${c.id}`, { value_minor: 500 });
    expect([patched.value_minor, patched.value_from, patched.override_minor]).toEqual([500, "override", 500]);
    let list = await harvests(id);
    const by = (i: string) => list.find((x) => x.id === i);
    expect([by(a.id).value_minor, by(a.id).value_from]).toEqual([200, "per_kg"]);
    expect([by(b.id).value_minor, by(b.id).value_from]).toEqual([null, null]);
    expect([by(c.id).value_minor, by(c.id).value_from]).toEqual([500, "override"]);
    // A later price never rewrites the past.
    await ok("POST", "/api/species/capsicum-annuum/prices", { from_on: "2026-11-25", per_kg: 48 }, 201);
    list = await harvests(id);
    expect(by(a.id).value_minor).toBe(200);
    // Clearing the override falls back to the price.
    const cleared = await ok("PATCH", `/api/plants/${id}/harvests/${c.id}`, { value_minor: null });
    expect([cleared.value_minor, cleared.value_from, cleared.override_minor]).toEqual([200, "per_kg", null]);
    list = await harvests(id);
    expect(by(c.id).override_minor).toBeNull();
    expect([by(c.id).value_minor, by(c.id).value_from]).toEqual([200, "per_kg"]);
    const prices = await ok("GET", "/api/species/capsicum-annuum/prices");
    expect(prices.map((x: any) => x.from_on)).toEqual(["2026-11-25", "2026-09-01"]);
    await ok("DELETE", `/api/species/capsicum-annuum/prices/${p.id}`, undefined, 204);
    expect(await ok("GET", "/api/species/capsicum-annuum/prices")).toHaveLength(1);
  });

  it("values a count-only harvest by the piece price; same day replaces", async () => {
    const id = await grow("fragaria-vesca");
    await ok("POST", "/api/species/fragaria-vesca/prices", { from_on: "2026-01-01", per_piece: 4 }, 201);
    await ok("POST", "/api/species/fragaria-vesca/prices", { from_on: "2026-01-01", per_piece: 5 }, 201);
    expect(await ok("GET", "/api/species/fragaria-vesca/prices")).toHaveLength(1);
    await ok("POST", `/api/plants/${id}/harvests`, { at: "2026-11-20T12:00:00Z", count: 3 }, 201);
    const [h] = await harvests(id);
    expect([h.value_minor, h.value_from]).toEqual([1500, "per_piece"]);
  });

  it("uses the grower's day, not UTC", async () => {
    const before = (await ok("GET", "/api/settings")).timezone as string;
    await ok("PATCH", "/api/settings", { timezone: "Pacific/Auckland" });
    let priceId: string | undefined;
    try {
      const id = await grow("citrullus-lanatus");
      priceId = (await ok("POST", "/api/species/citrullus-lanatus/prices", { from_on: "2026-11-21", per_kg: 10 }, 201))
        .id;
      // 20 Nov 20:00 UTC is already 21 Nov in Auckland.
      await ok("POST", `/api/plants/${id}/harvests`, { at: "2026-11-20T20:00:00Z", weight_g: 1000 }, 201);
      expect((await harvests(id))[0].value_minor).toBe(1000);
    } finally {
      await ok("PATCH", "/api/settings", { timezone: before });
      if (priceId) await ok("DELETE", `/api/species/citrullus-lanatus/prices/${priceId}`, undefined, 204);
    }
  });

  it("404s for an unknown species or price; needs a price", async () => {
    expect((await api("GET", "/api/species/nope/prices")).statusCode).toBe(404);
    expect((await api("POST", "/api/species/nope/prices", { from_on: "2026-01-01", per_kg: 1 })).statusCode).toBe(404);
    expect((await api("POST", "/api/species/capsicum-annuum/prices", { from_on: "2026-01-01" })).statusCode).toBe(400);
    expect(
      (await api("DELETE", "/api/species/capsicum-annuum/prices/00000000-0000-4000-8000-000000000000")).statusCode,
    ).toBe(404);
  });

  it("logs set and delete", async () => {
    const rows = await t.db.select({ action: activity.action }).from(activity);
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ["energy_price.set", "energy_price.delete", "market_price.set", "market_price.delete"])
      expect(actions.has(a as never)).toBe(true);
  });
});
