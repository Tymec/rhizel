import { badgeLine } from "@rhizel/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scopeMoney } from "../src/costs/scope.js";
import { harvest, plant, purchase, purchaseLine, purchaseShare, seedBatch } from "../src/db/schema.js";
import { careApi } from "./careHelpers.js";
import { buildFixture, type Fixture, TODAY } from "./costsFixture.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
let f: Fixture;
const zl = (minor: number) =>
  new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" }).format(minor / 100);
const money = (type: "plant" | "system" | "vessel" | "room" | "batch", id: string) =>
  scopeMoney(t.db, t.app.config, { type, id }, TODAY, { locale: "pl-PL" });
const d = (names: string[], via: { type: "system" | "vessel"; name: string } | null = null, more = 0) => ({
  names,
  more,
  via,
  batches: [],
});
const toteA = { type: "system" as const, name: "Tote A" };
const get = (url: string) => t.app.inject({ method: "GET", url, headers: { cookie: t.cookie } });

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  f = await buildFixture(t);
});
afterAll(() => t?.close());

describe("plant cards", () => {
  it("Basil 2: 16,33 zł out, 7,20 zł back, behind on rent at 44 %", async () => {
    const m = await money("plant", f.basil[1]!);
    expect(m).toMatchObject({
      // The seeds (6 Oct) are lifetime only.
      month_minor: 1578,
      lifetime_minor: 1633,
      gave_back_minor: 720,
      passed_on: null,
      since: "2026-10-20",
    });
    expect(m.parts).toEqual([
      { part: "bought", minor: 1200, detail: d(["Net cups"], toteA) },
      { part: "electricity", minor: 257, detail: d(["LED"], toteA) },
      { part: "shelf", minor: 121, detail: d(["Part A", "Part B", "pH Down"], toteA) },
      {
        part: "seeds",
        minor: 55,
        detail: { names: [], more: 0, via: null, batches: [{ sown_on: "2026-10-06", plants: 4 }] },
      },
    ]);
    expect(m.parts.reduce((a, p) => a + p.minor, 0)).toBe(m.lifetime_minor);
    // This month leaves out the October seeds.
    expect(m.month_parts.map((p) => [p.part, p.minor])).toEqual([
      ["bought", 1200],
      ["electricity", 257],
      ["shelf", 121],
    ]);
    expect(m.month_parts.reduce((a, p) => a + p.minor, 0)).toBe(m.month_minor);
    const vars = { name: "Basil 2", owed: zl(913), times: "0,4", cost: zl(1633) };
    expect(m.badge).toEqual({ tier: "behind", pct: 44, line: badgeLine("behind", f.basil[1]!, vars) });
    expect(m.badge!.line).toContain("9,13");
  });

  it("a Monstera with only a pots share and no market price: paid in good looks", async () => {
    const m = await money("plant", f.monstera[0]!);
    expect(m).toMatchObject({ month_minor: 1800, lifetime_minor: 1800, gave_back_minor: 0 });
    expect(m.parts).toEqual([{ part: "bought", minor: 1800, detail: d(["Pots"]) }]);
    expect(m.badge).toMatchObject({ tier: "good_looks", pct: 0 });
    expect(m.badge!.line).toContain("18,00");
  });

  it("a plant with no costs: zeros, no parts, no badge", async () => {
    expect(await money("plant", f.lonely)).toEqual({
      month_minor: 0,
      lifetime_minor: 0,
      gave_back_minor: 0,
      passed_on: null,
      parts: [],
      month_parts: [],
      since: "2026-11-01",
      badge: null,
      equipment: [],
    });
  });
});

describe("system, vessel, room and batch cards", () => {
  it("tote A: everything that landed on it, all passed on to its 4 plants", async () => {
    const m = await money("system", f.toteA.id);
    expect(m).toMatchObject({
      month_minor: 6313,
      lifetime_minor: 6313,
      gave_back_minor: 0,
      passed_on: { month_minor: 6313, lifetime_minor: 6313, plants: 4, batches: 0 },
      badge: null,
      since: "2026-11-01",
    });
    // A system's own card names no "via": the money landed on it.
    expect(m.parts).toEqual([
      { part: "bought", minor: 4800, detail: d(["Net cups"]) },
      { part: "electricity", minor: 1030, detail: d(["LED"]) },
      { part: "shelf", minor: 483, detail: d(["Part A", "Part B", "pH Down"]) },
    ]);
  });

  it("an empty vessel: zeros", async () => {
    expect(await money("vessel", f.tray.id)).toMatchObject({
      month_minor: 0,
      lifetime_minor: 0,
      passed_on: { month_minor: 0, lifetime_minor: 0, plants: 0, batches: 0 },
      parts: [],
      since: null,
    });
  });

  it("the grow tent: overhead, its systems', vessels' and plants' costs", async () => {
    const m = await money("room", f.grow);
    // Tote A 6312.93 + tote B 1029.6 + grow bar 2379.52 + film 1101 + Basil 4's treatment 34.39 (+ seeds 219.8).
    expect(m).toMatchObject({ month_minor: 10857, lifetime_minor: 11077, passed_on: null, badge: null });
    expect(m.parts.reduce((a, p) => a + p.minor, 0)).toBe(11077);
    expect(m.month_parts.reduce((a, p) => a + p.minor, 0)).toBe(10857);
    expect(m.month_parts.some((p) => p.part === "seeds")).toBe(false);
    expect(m.parts.find((p) => p.part === "shelf")!.detail).toMatchObject({
      names: ["Part A", "Part B", "Cal-Mag"],
      more: 1,
    });
  });

  it("the batch: its seeds", async () => {
    expect(await money("batch", f.batch)).toMatchObject({
      month_minor: 0,
      lifetime_minor: 220,
      parts: [
        {
          part: "seeds",
          minor: 220,
          detail: { names: [], more: 0, via: null, batches: [{ sown_on: "2026-10-06", plants: 4 }] },
        },
      ],
      month_parts: [],
      since: "2026-10-06",
    });
  });

  it("a vessel with a batch still growing: what passed on counts the batch", async () => {
    const tray = await careApi(() => t).vessel(f.grow, { name: "Sprouting tray" });
    const [b] = await t.db
      .insert(seedBatch)
      .values({ vesselId: tray.id, speciesId: "capsicum-annuum", sownAt: "2026-11-02", sownCount: 4 })
      .returning();
    const [p] = await t.db.insert(purchase).values({ boughtOn: "2026-11-10" }).returning();
    const [l] = await t.db
      .insert(purchaseLine)
      .values({ purchaseId: p!.id, position: 0, what: "Domes", amountMinor: 900, splitMode: "even" })
      .returning();
    await t.db
      .insert(purchaseShare)
      .values({ lineId: l!.id, targetType: "vessel", targetId: tray.id, shareMinor: 900 });
    expect(await money("vessel", tray.id)).toMatchObject({
      month_minor: 900,
      passed_on: { month_minor: 900, lifetime_minor: 900, plants: 0, batches: 1 },
      month_parts: [{ part: "bought", minor: 900, detail: d(["Domes"]) }],
    });
    // The batch's own card shows what the tray passed to it.
    expect(await money("batch", b!.id)).toMatchObject({
      month_minor: 900,
      lifetime_minor: 900,
      passed_on: { month_minor: 0, lifetime_minor: 0, plants: 0, batches: 0 },
      month_parts: [{ part: "bought", minor: 900 }],
    });
    // A seedling that graduates after the purchase day: the domes reach it, and still show on the batch.
    const [grad] = await t.db
      .insert(plant)
      .values({
        name: "Sprout 1",
        speciesId: "capsicum-annuum",
        origin: "seed",
        originBatchId: b!.id,
        acquiredAt: "2026-11-15",
      })
      .returning();
    expect(await money("batch", b!.id)).toMatchObject({
      month_minor: 900,
      passed_on: { month_minor: 900, lifetime_minor: 900, plants: 1, batches: 0 },
    });
    expect(await money("plant", grad!.id)).toMatchObject({ month_minor: 900 });
    expect(await money("vessel", tray.id)).toMatchObject({
      passed_on: { month_minor: 900, plants: 1, batches: 0 },
    });
  });

  it("this month's electricity per equipment on the card", async () => {
    expect((await money("system", f.toteA.id)).equipment).toEqual([{ equipment_id: f.led, minor: 1030 }]);
    const room = await money("room", f.grow);
    expect(room.equipment.map((e) => e.equipment_id)).toEqual([f.bar, f.led]);
    expect((await money("plant", f.monstera[0]!)).equipment).toEqual([]);
  });

  it("a fruiting species with no market price and no harvests is a freeloader; a display plant, good looks", async () => {
    const chili = async (name: string, tracking: "full" | "display") => {
      const [p] = await t.db
        .insert(plant)
        .values({ name, speciesId: "capsicum-chinense", origin: "bought", acquiredAt: "2026-11-01", tracking })
        .returning();
      const [pu] = await t.db.insert(purchase).values({ boughtOn: "2026-11-02" }).returning();
      await t.db
        .insert(purchaseLine)
        .values({ purchaseId: pu!.id, position: 0, what: name, amountMinor: 1703, linkType: "plant", linkId: p!.id });
      return p!.id;
    };
    expect((await money("plant", await chili("Chili 1", "full"))).badge).toMatchObject({ tier: "freeloader", pct: 0 });
    expect((await money("plant", await chili("Chili 2", "display"))).badge).toMatchObject({ tier: "good_looks" });
  });

  it("GET /api/costs/scope: 200, unknown id 404, bad type 400", async () => {
    const ok = await get(`/api/costs/scope?type=plant&id=${f.monstera[0]}`);
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ lifetime_minor: 1800, badge: { tier: "good_looks" } });
    expect((await get(`/api/costs/scope?type=system&id=${f.basil[0]}`)).statusCode).toBe(404);
    expect((await get(`/api/costs/scope?type=shelf&id=${f.basil[0]}`)).statusCode).toBe(400);
  });
});

describe("history costs", () => {
  type Ev = { id: string; kind: string; data: Record<string, unknown> };
  const timeline = async (url: string) => {
    const res = await get(url);
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as Ev[];
  };

  it("the reservoir change on tote A: 1,45 zł at the system, 0,36 zł on Basil 2", async () => {
    const sys = await timeline(`/api/systems/${f.toteA.id}/timeline`);
    expect(sys.find((e) => e.id === `maintenance:${f.reservoir}`)!.data.cost_minor).toBe(145);
    expect(sys.find((e) => e.id === `maintenance:${f.plainLog}`)!.data.cost_minor).toBeNull();
    const b2 = await timeline(`/api/plants/${f.basil[1]}/timeline`);
    expect(b2.find((e) => e.id === `maintenance:${f.reservoir}`)!.data.cost_minor).toBe(36);
    expect(b2.find((e) => e.id === `harvest:${f.harvest2}`)!.data.value_minor).toBe(720);
  });

  it("a treatment's uses cost on the plant's timeline", async () => {
    const b4 = await timeline(`/api/plants/${f.basil[3]}/timeline`);
    expect(b4.find((e) => e.id === `treatment:${f.treatment}`)!.data.cost_minor).toBe(34);
  });

  it("a harvest with no market price has no value", async () => {
    const [h] = await t.db
      .insert(harvest)
      .values({ plantId: f.monstera[2]!, time: new Date("2026-11-20T10:00:00Z"), count: 1 })
      .returning();
    const m = await timeline(`/api/plants/${f.monstera[2]}/timeline`);
    expect(m.find((e) => e.id === `harvest:${h!.id}`)!.data.value_minor).toBeNull();
  });
});
