import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { costSummary } from "../src/costs/summary.js";
import { buildFixture, type Fixture, NOW } from "./costsFixture.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let f: Fixture;
const MONTH = { from: "2026-11-01", to: "2026-11-26" };

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  f = await buildFixture(t);
});
afterAll(() => t?.close());

describe("costSummary", () => {
  it("the mockup month: spent = bought + electricity, value grown", async () => {
    const s = await costSummary(t.db, t.app.config, MONTH, NOW);
    expect(s).toMatchObject({
      from: "2026-11-01",
      to: "2026-11-26",
      currency: "PLN",
      spent_minor: 44176,
      bought_minor: 39737,
      electricity_minor: 4439,
      kwh_price: 1.1,
      grown_minor: 1980,
      grown: { grams: 165, pieces: 0 },
    });
    // 26 days x (0.72 + 0.832) kWh.
    expect(s.kwh).toBeCloseTo(40.352, 6);
  });

  it("where it went, by kind, in amount order", async () => {
    const s = await costSummary(t.db, t.app.config, MONTH, NOW);
    expect(s.by_kind).toEqual([
      { kind: "shelf", minor: 25139 },
      { kind: "other", minor: 11301 },
      { kind: "electricity", minor: 4439 },
      { kind: "plants_seeds", minor: 3297 },
    ]);
  });

  it("by room: shares on their targets' rooms, electricity on the equipment's, the rest on No room; sums to spent", async () => {
    const s = await costSummary(t.db, t.app.config, MONTH, NOW);
    expect(s.by_room).toEqual([
      { room_id: null, name: "No room", minor: 25139 + 3297 },
      { room_id: f.grow, name: "Grow tent", minor: 4800 + 1101 + 4439 },
      { room_id: f.living, name: "Living room", minor: 5400 },
    ]);
    expect(s.by_room.reduce((a, r) => a + r.minor, 0)).toBe(s.spent_minor);
  });

  it("electricity per equipment, and what isn't counted", async () => {
    const s = await costSummary(t.db, t.app.config, MONTH, NOW);
    expect(s.electricity).toEqual([
      {
        equipment_id: f.bar,
        name: "Grow bar",
        room: "Grow tent",
        watts: 52,
        hours_per_day: 16,
        kwh: 21.632,
        minor: 2380,
      },
      { equipment_id: f.led, name: "LED", room: "Grow tent", watts: 45, hours_per_day: 16, kwh: 18.72, minor: 2059 },
    ]);
    expect(s.electricity.reduce((a, r) => a + r.minor, 0)).toBe(s.electricity_minor);
    expect(s.not_counted).toEqual([]);
    expect(s.purchases.map((p) => p.bought_on)).toEqual([...s.purchases.map((p) => p.bought_on)].sort().reverse());
    expect(s.purchases.map((p) => p.total_minor).sort((a, b) => a - b)).toEqual([1099, 1101, 2198, 4800, 5400, 25139]);
  });

  it("a month with nothing in it: zeros, empty lists, the kWh price in force", async () => {
    const s = await costSummary(t.db, t.app.config, { from: "2026-10-01", to: "2026-10-31" }, NOW);
    expect(s).toMatchObject({
      spent_minor: 0,
      bought_minor: 0,
      electricity_minor: 0,
      kwh: 0,
      kwh_price: 1.1,
      grown_minor: 0,
      grown: { grams: 0, pieces: 0 },
      by_kind: [],
      by_room: [],
      electricity: [],
      purchases: [],
    });
  });

  it("before any kWh price: null price, no NaN", async () => {
    const s = await costSummary(t.db, t.app.config, { from: "2026-08-01", to: "2026-08-31" }, NOW);
    expect(s.kwh_price).toBeNull();
    expect(Number.isFinite(s.spent_minor)).toBe(true);
  });
});

describe("GET /api/costs/summary", () => {
  const get = (q: string) =>
    t.app.inject({ method: "GET", url: `/api/costs/summary${q}`, headers: { cookie: t.cookie } });

  it("takes from and to", async () => {
    const res = await get("?from=2026-11-01&to=2026-11-26");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ spent_minor: 44176, by_kind: expect.any(Array) });
  });

  it("defaults to this month, takes a preset", async () => {
    const res = await get("");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().to >= "2026-11-26").toBe(true);
    expect((await get("?preset=last_month")).statusCode).toBe(200);
  });

  it("a custom range without dates is a 400", async () => {
    expect((await get("?preset=custom")).statusCode).toBe(400);
    expect((await get("?from=2026-11-10&to=2026-11-01")).statusCode).toBe(400);
  });
});
