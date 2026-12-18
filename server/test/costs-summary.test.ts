import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { costSummary } from "../src/costs/summary.js";
import { energyPrice, equipment, purchase, purchaseLine, purchaseShare, setting } from "../src/db/schema.js";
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
    const s = await costSummary(t.db, t.app.config, MONTH, { now: NOW });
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
    const s = await costSummary(t.db, t.app.config, MONTH, { now: NOW });
    expect(s.by_kind).toEqual([
      { kind: "shelf", minor: 25139 },
      { kind: "other", minor: 11301 },
      { kind: "electricity", minor: 4439 },
      { kind: "plants_seeds", minor: 3297 },
    ]);
  });

  it("by room: shares on their targets' rooms, electricity on the equipment's, the rest on No room; sums to spent", async () => {
    const s = await costSummary(t.db, t.app.config, MONTH, { now: NOW });
    expect(s.by_room).toEqual([
      { room_id: null, name: "No room", minor: 25139 + 3297 },
      { room_id: f.grow, name: "Grow tent", minor: 4800 + 1101 + 4439 },
      { room_id: f.living, name: "Living room", minor: 5400 },
    ]);
    expect(s.by_room.reduce((a, r) => a + r.minor, 0)).toBe(s.spent_minor);
  });

  it("electricity per equipment, and what isn't counted", async () => {
    const s = await costSummary(t.db, t.app.config, MONTH, { now: NOW });
    expect(s.electricity).toEqual([
      {
        equipment_id: f.bar,
        name: "Grow bar",
        room: "Grow tent",
        watts: 52,
        hours_per_day: 16,
        kwh: 21.632,
        minor: 2380,
        metered_days: 0,
        estimated_days: 0,
      },
      {
        equipment_id: f.led,
        name: "LED",
        room: "Grow tent",
        watts: 45,
        hours_per_day: 16,
        kwh: 18.72,
        minor: 2059,
        metered_days: 0,
        estimated_days: 0,
      },
    ]);
    expect(s.electricity.reduce((a, r) => a + r.minor, 0)).toBe(s.electricity_minor);
    expect(s.not_counted).toEqual([]);
    expect(s.purchases.map((p) => p.bought_on)).toEqual([...s.purchases.map((p) => p.bought_on)].sort().reverse());
    expect(s.purchases.map((p) => p.total_minor).sort((a, b) => a - b)).toEqual([1099, 1101, 2198, 4800, 5400, 25139]);
  });

  it("a month with nothing in it: zeros, empty lists, the kWh price in force", async () => {
    const s = await costSummary(t.db, t.app.config, { from: "2026-10-01", to: "2026-10-31" }, { now: NOW });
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
    const s = await costSummary(t.db, t.app.config, { from: "2026-08-01", to: "2026-08-31" }, { now: NOW });
    expect(s.kwh_price).toBeNull();
    expect(Number.isFinite(s.spent_minor)).toBe(true);
  });
});

describe("back-dated kWh price", () => {
  it("a second price from last month changes last month's electricity, not the month before", async () => {
    const oct = { from: "2026-10-01", to: "2026-10-31" };
    const sep = { from: "2026-09-01", to: "2026-09-30" };
    const elec = async (r: { from: string; to: string }) =>
      (await costSummary(t.db, t.app.config, r, { now: NOW })).electricity_minor;
    // A pump running since September: 100 W x 10 h = 1 kWh a day.
    const [pump] = await t.db
      .insert(equipment)
      .values({
        locationId: f.grow,
        kind: "pump",
        name: "Old pump",
        inUseSince: "2026-09-01",
        watts: 100,
        hoursPerDay: 10,
      })
      .returning();
    const [sepPrice] = await t.db.insert(energyPrice).values({ fromOn: "2026-09-01", perKwh: 1 }).returning();
    let late: { id: string } | undefined;
    try {
      expect(await elec(sep)).toBe(3000);
      expect(await elec(oct)).toBe(3410);
      // Set later, back-dated to the middle of last month.
      [late] = await t.db.insert(energyPrice).values({ fromOn: "2026-10-15", perKwh: 2 }).returning();
      expect(await elec(sep)).toBe(3000);
      expect(await elec(oct)).toBe(14 * 110 + 17 * 200);
    } finally {
      if (late) await t.db.delete(energyPrice).where(eq(energyPrice.id, late.id));
      await t.db.delete(energyPrice).where(eq(energyPrice.id, sepPrice!.id));
      await t.db.delete(equipment).where(eq(equipment.id, pump!.id));
    }
  });
});

describe("No room", () => {
  it("a share on a room id with no room behind it folds into the one No room entry", async () => {
    const [p] = await t.db.insert(purchase).values({ boughtOn: "2026-07-01" }).returning();
    const [a, b] = await t.db
      .insert(purchaseLine)
      .values([
        { purchaseId: p!.id, position: 0, what: "Ghost room thing", amountMinor: 500, splitMode: "even" },
        { purchaseId: p!.id, position: 1, what: "General", amountMinor: 250 },
      ])
      .returning();
    await t.db
      .insert(purchaseShare)
      .values({ lineId: a!.id, targetType: "room", targetId: crypto.randomUUID(), shareMinor: 500 });
    expect(b).toBeDefined();
    const s = await costSummary(t.db, t.app.config, { from: "2026-07-01", to: "2026-07-31" }, { now: NOW });
    expect(s.by_room).toEqual([{ room_id: null, name: "No room", minor: 750 }]);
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

  it("no currency set: the request's locale picks it", async () => {
    await t.db.delete(setting).where(eq(setting.key, "currency"));
    try {
      const res = await t.app.inject({
        method: "GET",
        url: "/api/costs/summary?from=2026-11-01&to=2026-11-26",
        headers: { cookie: t.cookie, "accept-language": "pl-PL,pl;q=0.9,en;q=0.8" },
      });
      expect(res.json().currency).toBe("PLN");
      const card = await t.app.inject({
        method: "GET",
        url: `/api/costs/scope?type=plant&id=${f.monstera[0]}`,
        headers: { cookie: t.cookie, "accept-language": "pl-PL" },
      });
      expect(card.json().badge.line).toContain("zł");
      const gb = await t.app.inject({
        method: "GET",
        url: "/api/costs/summary?from=2026-11-01&to=2026-11-26",
        headers: { cookie: t.cookie, "accept-language": "en-GB" },
      });
      expect(gb.json().currency).toBe("GBP");
    } finally {
      await t.db.insert(setting).values({ key: "currency", value: "PLN" });
    }
  });

  it("a custom range without dates is a 400", async () => {
    expect((await get("?preset=custom")).statusCode).toBe(400);
    expect((await get("?from=2026-11-10&to=2026-11-01")).statusCode).toBe(400);
  });
});
