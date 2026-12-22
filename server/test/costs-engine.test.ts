import { randomUUID } from "node:crypto";
import { addDays, parseLocalTime } from "@rhizel/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { USER, withActor } from "../src/activity/context.js";
import { type Atom, attribute, costsIn, energyDays, notCounted } from "../src/costs/engine.js";
import { noonIn, occupantsAt } from "../src/costs/occupancy.js";
import {
  batchCount,
  energyPrice,
  equipment,
  equipmentPeriod,
  equipmentServes,
  placement,
  plant,
  product,
  productContainer,
  productUse,
  purchase,
  purchaseLine,
  purchaseShare,
  seedBatch,
  seedPacket,
} from "../src/db/schema.js";
import { openContainer } from "../src/gear/products.js";
import { careApi } from "./careHelpers.js";
import { makeTestApp, type TestApp } from "./helpers.js";

/**
 * The mockups' numbers, in a grower's own zone (Warsaw, CET in November). Range: 1-26 Nov 2026, "now" the
 * evening of the 26th. LED 45 W x 16 h = 0.72 kWh/day x 1.10 = 79.2 grosze/day, half on each tote.
 */
const TZ = "Europe/Warsaw";
const RANGE = { from: "2026-11-01", to: "2026-11-26" };
const NOW = new Date("2026-11-26T19:00:00Z");
const at = (local: string) => parseLocalTime(local, TZ)!;
const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}`;

let t: TestApp;
const { room, tote, vessel } = careApi(() => t);

let roomId: string;
let toteA: { id: string; sites: { id: string }[] };
let toteB: { id: string; sites: { id: string }[] };
const basil: string[] = [];
let ledId: string;
let atoms: Atom[];

async function addPlant(name: string, where: { siteId?: string; vesselId?: string }, extra: object = {}) {
  const [p] = await t.db
    .insert(plant)
    .values({ name, speciesId: "capsicum-annuum", origin: "bought", acquiredAt: "2026-10-01", ...extra })
    .returning();
  if (where.siteId || where.vesselId) {
    await t.db.insert(placement).values({
      plantId: p!.id,
      siteId: where.siteId ?? null,
      vesselId: where.vesselId ?? null,
      validFrom: at("2026-10-01T09:00"),
    });
  }
  return p!.id;
}

async function addEquipment(v: Partial<typeof equipment.$inferInsert>, serves: { type: string; id: string }[] = []) {
  const [e] = await t.db
    .insert(equipment)
    .values({ locationId: roomId, kind: "light", name: "Light", inUseSince: "2026-10-01", ...v })
    .returning();
  for (const s of serves)
    await t.db.insert(equipmentServes).values({ equipmentId: e!.id, targetType: s.type, targetId: s.id });
  return e!.id;
}

async function addLine(boughtOn: string, line: Partial<typeof purchaseLine.$inferInsert> & { amountMinor: number }) {
  const [p] = await t.db.insert(purchase).values({ boughtOn }).returning();
  const [l] = await t.db
    .insert(purchaseLine)
    .values({ purchaseId: p!.id, position: 0, what: "Thing", ...line })
    .returning();
  return { purchaseId: p!.id, lineId: l!.id };
}

const sum = (xs: Atom[]) => xs.reduce((a, x) => a + x.minor, 0);

beforeAll(async () => {
  t = await makeTestApp({ species: true });
  roomId = await room();
  toteA = await tote(roomId);
  toteB = await tote(roomId);
  for (let i = 0; i < 4; i++) basil.push(await addPlant(`Basil ${i + 1}`, { siteId: toteA.sites[i]!.id }));
  basil.push(await addPlant("Basil 5", { siteId: toteB.sites[0]!.id }));
  // Basil 2 moves to tote B on the morning of the 15th.
  await t.db
    .update(placement)
    .set({ validTo: at("2026-11-15T08:00") })
    .where(eq(placement.plantId, basil[1]!));
  await t.db
    .insert(placement)
    .values({ plantId: basil[1]!, siteId: toteB.sites[1]!.id, validFrom: at("2026-11-15T08:00") });
  // Basil 3 ends on the evening of the 10th (its placement closes with it).
  await t.db
    .update(plant)
    .set({ status: "dead", endedAt: at("2026-11-10T18:00") })
    .where(eq(plant.id, basil[2]!));
  await t.db
    .update(placement)
    .set({ validTo: at("2026-11-10T18:00") })
    .where(eq(placement.plantId, basil[2]!));

  await t.db.insert(energyPrice).values({ fromOn: "2026-11-01", perKwh: 1.1 });
  ledId = await addEquipment({ name: "LED", watts: 45, hoursPerDay: 16 }, [
    { type: "system", id: toteA.id },
    { type: "system", id: toteB.id },
  ]);
});
afterAll(() => t?.close());

describe("energy", () => {
  beforeAll(async () => {
    atoms = await attribute(t.db, TZ, RANGE, NOW);
  });

  it("LED 45 W x 16 h over 26 days: 18.72 kWh, 2059.2 grosze, half on each tote", async () => {
    const led = atoms.filter((x) => x.ref.equipment_id === ledId);
    expect(led.every((x) => x.source === "energy" && x.part === "electricity" && x.kind === "electricity")).toBe(true);
    expect(led.every((x) => x.room_id === roomId)).toBe(true);
    expect(sum(led)).toBeCloseTo(2059.2, 6);
    expect(sum(led.filter((x) => x.first.id === toteA.id))).toBeCloseTo(1029.6, 6);
    expect(sum(led.filter((x) => x.first.id === toteB.id))).toBeCloseTo(1029.6, 6);
    const rows = (await energyDays(t.db, TZ, RANGE, NOW)).filter((r) => r.equipment_id === ledId);
    expect(rows).toHaveLength(26);
    expect(rows.reduce((a, r) => a + r.kwh, 0)).toBeCloseTo(18.72, 9);
    expect(rows[0]).toMatchObject({ day: day(1), room_id: roomId, watts: 45, hours_per_day: 16, name: "LED" });
    expect(rows[0]!.minor).toBeCloseTo(79.2, 9);
  });

  it("tote A's half goes evenly over its 4 plants", () => {
    const d5 = atoms.filter((x) => x.ref.equipment_id === ledId && x.day === day(5) && x.first.id === toteA.id);
    expect(d5.map((x) => x.final.id).sort()).toEqual(basil.slice(0, 4).sort());
    for (const x of d5) {
      expect(x.final.type).toBe("plant");
      expect(x.minor).toBeCloseTo(9.9, 9);
    }
  });

  it("Basil 2, moved to tote B on the 15th: tote A's share days 1-14, tote B's from the 15th", () => {
    const b2 = atoms.filter((x) => x.ref.equipment_id === ledId && x.final.id === basil[1]);
    const days = (id: string) => b2.filter((x) => x.first.id === id).map((x) => x.day);
    expect(days(toteA.id)).toEqual(Array.from({ length: 14 }, (_, i) => day(i + 1)));
    expect(days(toteB.id)).toEqual(Array.from({ length: 12 }, (_, i) => day(i + 15)));
    // Tote A: 4 plants days 1-10, 3 on 11-14; tote B: Basil 5 + Basil 2 from the 15th.
    expect(sum(b2)).toBeCloseTo(10 * 9.9 + 4 * 13.2 + 12 * 19.8, 6);
  });

  it("a plant ended on the 10th gets no energy after the 10th", () => {
    const b3 = atoms.filter((x) => x.ref.equipment_id === ledId && x.final.id === basil[2]);
    expect(b3.map((x) => x.day)).toEqual(Array.from({ length: 10 }, (_, i) => day(i + 1)));
    expect(sum(b3)).toBeCloseTo(99, 9);
  });

  it("a tote with no plants keeps its share", async () => {
    const empty = await tote(roomId);
    const fan = await addEquipment({ name: "Fan", kind: "fan", watts: 10, hoursPerDay: 24 }, [
      { type: "system", id: empty.id },
    ]);
    const got = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.equipment_id === fan);
    expect(got).toHaveLength(26);
    for (const x of got)
      expect(x).toMatchObject({ first: { type: "system", id: empty.id }, final: { type: "system", id: empty.id } });
    expect(sum(got)).toBeCloseTo(26 * 0.24 * 1.1 * 100, 6);
  });

  it("equipment serving nothing lands on its room", async () => {
    const pump = await addEquipment({ name: "Pump", kind: "pump", watts: 5, hoursPerDay: 24, inUseSince: day(20) });
    const got = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.equipment_id === pump);
    expect(got.map((x) => x.day)).toEqual([20, 21, 22, 23, 24, 25, 26].map(day));
    for (const x of got)
      expect(x).toMatchObject({ first: { type: "room", id: roomId }, final: { type: "room", id: roomId } });
  });

  it("never counts future days, and stops before the day equipment was retired", async () => {
    const lamp = await addEquipment({
      name: "Lamp",
      watts: 10,
      hoursPerDay: 10,
      status: "retired",
      retiredAt: at("2026-11-04T15:00"),
    });
    const got = await attribute(t.db, TZ, { from: "2026-11-01", to: "2026-11-30" }, NOW);
    expect(got.filter((x) => x.ref.equipment_id === lamp).map((x) => x.day)).toEqual([1, 2, 3].map(day));
    expect(got.filter((x) => x.ref.equipment_id === ledId).every((x) => x.day <= day(26))).toBe(true);
  });

  it("a day with no kWh price: kWh counted, no money", async () => {
    const range = { from: "2026-10-30", to: "2026-11-01" };
    const got = (await attribute(t.db, TZ, range, NOW)).filter((x) => x.ref.equipment_id === ledId);
    const oct = got.filter((x) => x.day < "2026-11-01");
    expect(oct.length).toBeGreaterThan(0);
    for (const x of oct) {
      expect(x.minor).toBe(0);
      expect(x.kwh).toBeGreaterThan(0);
    }
    const rows = (await energyDays(t.db, TZ, range, NOW)).filter((r) => r.equipment_id === ledId);
    expect(rows.map((r) => [r.day, r.minor])).toEqual([
      ["2026-10-30", null],
      ["2026-10-31", null],
      ["2026-11-01", expect.closeTo(79.2, 9)],
    ]);
    expect(rows[0]!.kwh).toBeCloseTo(0.72, 9);
  });

  it("metered with no plug or estimate, watts or hours missing: not counted, no atoms", async () => {
    const metered = await addEquipment({ name: "Plug", power: "metered" });
    const noWatts = await addEquipment({ name: "No watts", hoursPerDay: 5 });
    const noHours = await addEquipment({ name: "No hours", watts: 30 });
    const off = await addEquipment({ name: "Off", power: "none" });
    const gone = await addEquipment({ name: "Gone", status: "retired", retiredAt: at("2026-11-02T10:00") });
    const nc = await notCounted(t.db);
    const mine = nc.filter((r) => [metered, noWatts, noHours, off, gone].includes(r.equipment_id));
    expect(mine.sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { equipment_id: noHours, name: "No hours", room_id: roomId, reason: "hours" },
      { equipment_id: noWatts, name: "No watts", room_id: roomId, reason: "watts" },
      { equipment_id: metered, name: "Plug", room_id: roomId, reason: "metered" },
    ]);
    const got = await attribute(t.db, TZ, RANGE, NOW);
    expect(got.some((x) => [metered, noWatts, noHours, off, gone].includes(x.ref.equipment_id ?? ""))).toBe(false);
  });
});

describe("purchases and uses", () => {
  it("Part A 5 l at 89.00, 40 ml on tote A: 71.2 grosze on the tote, 17.8 on each of its 4 plants", async () => {
    const [p] = await t.db.insert(product).values({ name: "Part A", productRole: "nutrient", unit: "l" }).returning();
    const { lineId, purchaseId } = await addLine(day(2), { amountMinor: 8900, linkType: "product", linkId: p!.id });
    const [c] = await t.db
      .insert(productContainer)
      .values({ productId: p!.id, size: 5, openedOn: day(2), purchaseLineId: lineId })
      .returning();
    const [u] = await t.db
      .insert(productUse)
      .values({
        productId: p!.id,
        containerId: c!.id,
        amount: 40,
        time: at("2026-11-05T10:00"),
        targetType: "system",
        targetId: toteA.id,
        context: "care",
      })
      .returning();
    const got = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.use_id === u!.id);
    expect(got).toHaveLength(4);
    expect(sum(got)).toBeCloseTo(71.2, 9);
    for (const x of got) {
      expect(x).toMatchObject({
        day: day(5),
        source: "use",
        part: "shelf",
        kind: "shelf",
        first: { type: "system", id: toteA.id },
        final: { type: "plant" },
        room_id: roomId,
        ref: { line_id: lineId, purchase_id: purchaseId },
      });
      expect(x.minor).toBeCloseTo(17.8, 9);
    }
    // A container of two bought on one line: each costs half the line.
    const { lineId: two } = await addLine(day(2), {
      amountMinor: 8900,
      quantity: 2,
      linkType: "product",
      linkId: p!.id,
    });
    await t.db.update(productContainer).set({ purchaseLineId: two }).where(eq(productContainer.id, c!.id));
    const half = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.use_id === u!.id);
    expect(sum(half)).toBeCloseTo(35.6, 9);
  });

  it("a container with no line: its uses cost nothing", async () => {
    const [p] = await t.db.insert(product).values({ name: "Part B", productRole: "nutrient", unit: "ml" }).returning();
    const [c] = await t.db
      .insert(productContainer)
      .values({ productId: p!.id, size: 500, openedOn: day(2) })
      .returning();
    const [u] = await t.db
      .insert(productUse)
      .values({
        productId: p!.id,
        containerId: c!.id,
        amount: 10,
        time: at("2026-11-05T10:00"),
        targetType: "plant",
        targetId: basil[0]!,
        context: "care",
      })
      .returning();
    expect((await attribute(t.db, TZ, RANGE, NOW)).some((x) => x.ref.use_id === u!.id)).toBe(false);
  });

  it("shares: a system share passes to its plants that day, a room share stays on the room", async () => {
    const { lineId } = await addLine(day(12), { amountMinor: 3000, splitMode: "even" });
    await t.db.insert(purchaseShare).values([
      { lineId, targetType: "system", targetId: toteA.id, shareMinor: 1500 },
      { lineId, targetType: "room", targetId: roomId, shareMinor: 1500 },
    ]);
    const got = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.line_id === lineId);
    const onTote = got.filter((x) => x.first.id === toteA.id);
    // On the 12th tote A holds Basil 1, 2 and 4 (3 ended on the 10th).
    expect(onTote.map((x) => x.final.id).sort()).toEqual([basil[0], basil[1], basil[3]].sort());
    for (const x of onTote) expect(x.minor).toBeCloseTo(500, 9);
    expect(got.filter((x) => x.first.id === roomId)).toEqual([
      expect.objectContaining({
        minor: 1500,
        source: "share",
        part: "bought",
        kind: "other",
        final: { type: "room", id: roomId },
        room_id: roomId,
        day: day(12),
      }),
    ]);
  });

  it("a plant link lands on the plant, with the room it stood in", async () => {
    const { lineId } = await addLine(day(3), { amountMinor: 2500, linkType: "plant", linkId: basil[4]! });
    expect((await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.line_id === lineId)).toEqual([
      expect.objectContaining({
        minor: 2500,
        source: "plant_link",
        part: "bought",
        kind: "plants_seeds",
        first: { type: "plant", id: basil[4] },
        final: { type: "plant", id: basil[4] },
        room_id: roomId,
      }),
    ]);
  });

  it("an equipment purchase of 199.00 stays on the room, never a plant", async () => {
    const { lineId } = await addLine(day(4), { amountMinor: 19900, linkType: "equipment", linkId: ledId });
    expect((await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.line_id === lineId)).toEqual([
      expect.objectContaining({
        minor: 19900,
        source: "equipment_link",
        part: null,
        kind: "equipment",
        first: { type: "room", id: roomId },
        final: { type: "room", id: roomId },
        room_id: roomId,
        ref: expect.objectContaining({ equipment_id: ledId }),
      }),
    ]);
  });

  it("the range filters on the day; lifetime takes everything", async () => {
    const { lineId } = await addLine("2026-09-01", { amountMinor: 100, linkType: "plant", linkId: basil[0]! });
    expect((await attribute(t.db, TZ, RANGE, NOW)).some((x) => x.ref.line_id === lineId)).toBe(false);
    expect((await attribute(t.db, TZ, { from: null, to: day(26) }, NOW)).some((x) => x.ref.line_id === lineId)).toBe(
      true,
    );
  });
});

describe("seeds and batches", () => {
  it("packet 10.99, 30 seeds exact, batch sown 6: 219.8 on the batch, then 109.9 on each of 2 graduates", async () => {
    const tray = await vessel(roomId);
    const [pk] = await t.db
      .insert(seedPacket)
      .values({ speciesId: "capsicum-annuum", countKind: "exact", count: 24 })
      .returning();
    const { lineId } = await addLine(day(1), { amountMinor: 1099, linkType: "packet", linkId: pk!.id });
    const [b] = await t.db
      .insert(seedBatch)
      .values({
        vesselId: tray.id,
        speciesId: "capsicum-annuum",
        sownAt: day(3),
        sownCount: 6,
        packetId: pk!.id,
        packetTaken: 6,
      })
      .returning();
    const before = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.batch_id === b!.id);
    expect(before).toEqual([
      expect.objectContaining({
        day: day(3),
        source: "seeds",
        part: "seeds",
        kind: "plants_seeds",
        first: { type: "batch", id: b!.id },
        final: { type: "batch", id: b!.id },
        room_id: roomId,
        ref: expect.objectContaining({ line_id: lineId }),
      }),
    ]);
    expect(before[0]!.minor).toBeCloseTo(219.8, 9);
    // The packet line itself never lands anywhere.
    expect(
      (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.line_id === lineId && x.source !== "seeds"),
    ).toEqual([]);

    const g1 = await addPlant("Pepper 1", {}, { origin: "seed", originBatchId: b!.id, acquiredAt: day(20) });
    const g2 = await addPlant("Pepper 2", {}, { origin: "seed", originBatchId: b!.id, acquiredAt: day(20) });
    const after = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.batch_id === b!.id);
    expect(after.map((x) => x.final.id).sort()).toEqual([g1, g2].sort());
    for (const x of after) {
      expect(x.first).toEqual({ type: "batch", id: b!.id });
      expect(x.minor).toBeCloseTo(109.9, 9);
    }
  });

  it("approximate packets price per the count they came with; unknown or unpriced make no atom", async () => {
    const tray = await vessel(roomId);
    const sow = async (countKind: string, count: number | null, priced: boolean) => {
      const [pk] = await t.db.insert(seedPacket).values({ speciesId: "capsicum-annuum", countKind, count }).returning();
      if (priced) await addLine(day(1), { amountMinor: 1000, linkType: "packet", linkId: pk!.id });
      const [b] = await t.db
        .insert(seedBatch)
        .values({ vesselId: tray.id, speciesId: "capsicum-annuum", sownAt: day(3), sownCount: 5, packetId: pk!.id })
        .returning();
      return (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.batch_id === b!.id);
    };
    const approx = await sow("approx", 50, true);
    expect(approx).toHaveLength(1);
    expect(approx[0]!.minor).toBeCloseTo(100, 9);
    expect(await sow("unknown", null, true)).toEqual([]);
    expect(await sow("exact", 20, false)).toEqual([]);
  });

  it("a heat mat on a seed tray reaches its active batch; after the batch is done it stays on the tray", async () => {
    const tray = await vessel(roomId);
    const [b] = await t.db
      .insert(seedBatch)
      .values({
        vesselId: tray.id,
        speciesId: "capsicum-annuum",
        sownAt: day(2),
        sownCount: 12,
        status: "done",
        doneAt: at("2026-11-20T12:00"),
      })
      .returning();
    const mat = await addEquipment({ name: "Heat mat", kind: "heater", watts: 20, hoursPerDay: 24 }, [
      { type: "vessel", id: tray.id },
    ]);
    const got = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.equipment_id === mat);
    const onBatch = got.filter((x) => x.final.type === "batch").map((x) => x.day);
    const onTray = got.filter((x) => x.final.type === "vessel").map((x) => x.day);
    expect(onBatch).toEqual(Array.from({ length: 19 }, (_, i) => day(i + 2)));
    expect(onTray).toEqual([day(1), ...Array.from({ length: 6 }, (_, i) => day(i + 21))]);
    for (const x of got) expect(x.first).toEqual({ type: "vessel", id: tray.id });
    expect(await occupantsAt(t.db, TZ, { type: "vessel", id: tray.id }, day(10))).toEqual({
      plants: [],
      batches: [b!.id],
    });
    expect(await occupantsAt(t.db, TZ, { type: "vessel", id: tray.id }, day(21))).toEqual({ plants: [], batches: [] });
  });

  it("a legacy done batch with no done_at counts until its last count or graduate", async () => {
    const tray = await vessel(roomId);
    const [b] = await t.db
      .insert(seedBatch)
      .values({ vesselId: tray.id, speciesId: "capsicum-annuum", sownAt: day(2), sownCount: 4, status: "done" })
      .returning();
    await addPlant("Late graduate", {}, { origin: "seed", originBatchId: b!.id, acquiredAt: day(8) });
    const occ = (d: number) => occupantsAt(t.db, TZ, { type: "vessel", id: tray.id }, day(d));
    expect((await occ(8)).batches).toEqual([b!.id]);
    expect((await occ(9)).batches).toEqual([]);
  });
});

describe("review fixes", () => {
  it("a light serving plants directly: a share of a plant not alive at noon lands on the room", async () => {
    const empty = await tote(roomId);
    const gone = await addPlant("Ends on the 10th", {}, { status: "dead", endedAt: at("2026-11-10T18:00") });
    const late = await addPlant("Comes on the 20th", {}, { acquiredAt: day(20) });
    const lamp = await addEquipment({ name: "Desk lamp", watts: 30, hoursPerDay: 10 }, [
      { type: "plant", id: gone },
      { type: "plant", id: late },
      { type: "system", id: empty.id },
    ]);
    const got = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.equipment_id === lamp);
    const third = (0.3 * 1.1 * 100) / 3;
    const daysOn = (id: string) => got.filter((x) => x.final.id === id).map((x) => x.day);
    expect(daysOn(gone)).toEqual(Array.from({ length: 10 }, (_, i) => day(i + 1)));
    expect(daysOn(late)).toEqual(Array.from({ length: 7 }, (_, i) => day(i + 20)));
    expect(daysOn(empty.id)).toHaveLength(26);
    for (const x of got) expect(x.minor).toBeCloseTo(third, 9);
    const onRoom = got.filter((x) => x.first.type === "room");
    for (const x of onRoom) expect(x.final).toEqual({ type: "room", id: roomId });
    // Days 1-10: the late plant's share; 11-19: both; 20-26: the ended plant's.
    expect(onRoom).toHaveLength(10 + 2 * 9 + 7);
    expect(sum(got)).toBeCloseTo(26 * 0.3 * 1.1 * 100, 6);
  });

  it("a tray passes on only to seedlings still on it (graduated later); none left, the batch keeps it", async () => {
    const tray = await vessel(roomId);
    const [b] = await t.db
      .insert(seedBatch)
      .values({ vesselId: tray.id, speciesId: "capsicum-annuum", sownAt: day(1), sownCount: 4 })
      .returning();
    const early = await addPlant("Early", {}, { originBatchId: b!.id, acquiredAt: day(8) });
    const lives = await addPlant("Lives", {}, { originBatchId: b!.id, acquiredAt: day(24) });
    const mat = await addEquipment({ name: "Mat", kind: "heater", watts: 10, hoursPerDay: 24 }, [
      { type: "vessel", id: tray.id },
    ]);
    const got = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.equipment_id === mat);
    const on = (d: number) => got.filter((x) => x.day === day(d)).map((x) => [x.final.id, x.minor]);
    const full = 0.24 * 1.1 * 100;
    expect(on(7)).toEqual([
      [early, expect.closeTo(full / 2, 9)],
      [lives, expect.closeTo(full / 2, 9)],
    ]);
    // Acquired on the 8th: it has left the tray that day.
    expect(on(8)).toEqual([[lives, expect.closeTo(full, 9)]]);

    const tray2 = await vessel(roomId);
    const [b2] = await t.db
      .insert(seedBatch)
      .values({ vesselId: tray2.id, speciesId: "capsicum-annuum", sownAt: day(1), sownCount: 2 })
      .returning();
    const only = await addPlant("Only", {}, { originBatchId: b2!.id, acquiredAt: day(5) });
    const mat2 = await addEquipment({ name: "Mat 2", kind: "heater", watts: 10, hoursPerDay: 24 }, [
      { type: "vessel", id: tray2.id },
    ]);
    const got2 = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.equipment_id === mat2);
    expect(got2.filter((x) => x.day === day(4)).map((x) => x.final)).toEqual([{ type: "plant", id: only }]);
    expect(got2.filter((x) => x.day === day(5)).map((x) => x.final)).toEqual([{ type: "batch", id: b2!.id }]);
  });

  it("a container's price comes from its own product line, whatever the range", async () => {
    const [p] = await t.db
      .insert(product)
      .values({ name: "Cal-Mag", productRole: "supplement", unit: "ml" })
      .returning();
    const [other] = await t.db.insert(product).values({ name: "Other", productRole: "other", unit: "ml" }).returning();
    const { lineId } = await addLine("2026-09-15", { amountMinor: 5000, linkType: "product", linkId: p!.id });
    const { lineId: wrong } = await addLine(day(6), { amountMinor: 5000, linkType: "product", linkId: other!.id });
    const [c] = await t.db
      .insert(productContainer)
      .values({ productId: p!.id, size: 1000, openedOn: "2026-09-15", purchaseLineId: lineId })
      .returning();
    const [c2] = await t.db
      .insert(productContainer)
      .values({ productId: p!.id, size: 1000, openedOn: day(6), purchaseLineId: wrong })
      .returning();
    const use = async (containerId: string) =>
      (
        await t.db
          .insert(productUse)
          .values({
            productId: p!.id,
            containerId,
            amount: 100,
            time: at("2026-11-06T10:00"),
            targetType: "plant",
            targetId: basil[0]!,
            context: "care",
          })
          .returning()
      )[0]!.id;
    const u1 = await use(c!.id);
    const u2 = await use(c2!.id);
    const got = await attribute(t.db, TZ, { from: day(6), to: day(6) }, NOW);
    expect(sum(got.filter((x) => x.ref.use_id === u1))).toBeCloseTo(500, 9);
    expect(got.some((x) => x.ref.use_id === u2)).toBe(false);
  });

  it("a legacy done batch ends on its last count's day", async () => {
    const tray = await vessel(roomId);
    const [b] = await t.db
      .insert(seedBatch)
      .values({ vesselId: tray.id, speciesId: "capsicum-annuum", sownAt: day(2), sownCount: 4, status: "done" })
      .returning();
    await t.db.insert(batchCount).values([
      { batchId: b!.id, time: at("2026-11-05T09:00"), sprouted: 3, alive: 3 },
      { batchId: b!.id, time: at("2026-11-12T21:00"), sprouted: 3, alive: 2 },
    ]);
    const occ = (d: number) => occupantsAt(t.db, TZ, { type: "vessel", id: tray.id }, day(d));
    expect((await occ(12)).batches).toEqual([b!.id]);
    expect((await occ(13)).batches).toEqual([]);
  });

  it("conservation: the atoms add up to the costs they came from", async () => {
    for (const range of [RANGE, { from: null, to: day(26) }]) {
      const { costs } = await costsIn(t.db, TZ, range, NOW);
      const atoms = await attribute(t.db, TZ, range, NOW);
      const key = (x: Atom | (typeof costs)[number]) =>
        JSON.stringify([
          x.day,
          x.source,
          x.first.type,
          x.first.id,
          x.ref.line_id,
          x.ref.use_id,
          x.ref.equipment_id,
          x.ref.batch_id,
        ]);
      const want = new Map<string, number>();
      for (const c of costs) want.set(key(c), (want.get(key(c)) ?? 0) + c.minor);
      const got = new Map<string, number>();
      for (const a of atoms) got.set(key(a), (got.get(key(a)) ?? 0) + a.minor);
      expect([...got.keys()].sort()).toEqual([...want.keys()].sort());
      for (const [k, v] of want) expect(Math.abs((got.get(k) ?? 0) - v)).toBeLessThan(1e-9);
      expect(new Set(costs.map((c) => c.source))).toEqual(
        new Set(["share", "plant_link", "equipment_link", "use", "seeds", "energy"]),
      );
    }
  });
});

describe("back-dated changes and batches", () => {
  it("a back-dated new bottle takes the uses from its day, and they cost its price", async () => {
    const [p] = await t.db.insert(product).values({ name: "Grow A", productRole: "nutrient", unit: "l" }).returning();
    const { lineId: oldLine } = await addLine(day(1), { amountMinor: 1000, linkType: "product", linkId: p!.id });
    const [c] = await t.db
      .insert(productContainer)
      .values({ productId: p!.id, size: 1, openedOn: day(1), purchaseLineId: oldLine })
      .returning();
    const use = async (d: number) => {
      const [u] = await t.db
        .insert(productUse)
        .values({
          productId: p!.id,
          containerId: c!.id,
          amount: 100,
          time: at(`${day(d)}T12:00`),
          targetType: "plant",
          targetId: basil[0]!,
          context: "care",
        })
        .returning();
      return u!.id;
    };
    const early = await use(5);
    const late = await use(20);
    const cost = async (id: string) => sum((await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.use_id === id));
    expect(await cost(late)).toBeCloseTo(100, 9);
    // A new 1 l bottle at 30,00 zł, opened on the 15th: the use on the 20th moves to it.
    await withActor(USER, () => openContainer(t.db, p!.id, { opened_on: day(15), price_minor: 3000 }, day(26)));
    expect(await cost(early)).toBeCloseTo(100, 9);
    expect(await cost(late)).toBeCloseTo(300, 9);
  });

  it("a tray's dated costs reach only the seedlings still on it that day; none left, they stay on the batch", async () => {
    const tray = await vessel(roomId);
    const [b] = await t.db
      .insert(seedBatch)
      .values({ vesselId: tray.id, speciesId: "capsicum-annuum", sownAt: day(1), sownCount: 4 })
      .returning();
    const early = await addPlant("Early graduate", {}, { origin: "seed", originBatchId: b!.id, acquiredAt: day(5) });
    const late = await addPlant("Late graduate", {}, { origin: "seed", originBatchId: b!.id, acquiredAt: day(20) });
    const share = async (d: number) => {
      const { lineId } = await addLine(day(d), { amountMinor: 1000, splitMode: "even" });
      await t.db.insert(purchaseShare).values({ lineId, targetType: "vessel", targetId: tray.id, shareMinor: 1000 });
      return (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.line_id === lineId);
    };
    // The 3rd: both still on the tray.
    const third = await share(3);
    expect(third.map((x) => x.final.id).sort()).toEqual([early, late].sort());
    expect(third.every((x) => x.via_batch === b!.id)).toBe(true);
    // The 10th: only the late one is still a seedling.
    const tenth = await share(10);
    expect(tenth.map((x) => [x.final.id, x.minor])).toEqual([[late, 1000]]);
    // The 22nd: both have left; it stays on the batch.
    const later = await share(22);
    expect(later.map((x) => x.final)).toEqual([{ type: "batch", id: b!.id }]);
    expect(later[0]!.via_batch).toBe(b!.id);
  });
});

describe("equipment periods", () => {
  const period = (equipmentId: string, local: string, v: Partial<typeof equipmentPeriod.$inferInsert>) =>
    t.db.insert(equipmentPeriod).values({
      equipmentId,
      startsAt: at(local),
      active: true,
      power: "fixed",
      watts: 10,
      hoursPerDay: 10,
      serves: [],
      ...v,
    });

  it("each day uses its period: retired days cost nothing, a restore starts again, old days keep old watts", async () => {
    // Current settings say 50 W serving tote B; the periods say what it really ran on.
    const lamp = await addEquipment({ name: "Period lamp", watts: 50, hoursPerDay: 10 }, [
      { type: "system", id: toteB.id },
    ]);
    await period(lamp, "2026-10-01T09:00", { serves: [{ type: "system", id: toteA.id }] });
    await period(lamp, "2026-11-05T10:00", { active: false });
    await period(lamp, "2026-11-20T10:00", { watts: 50, serves: [{ type: "system", id: toteB.id }] });
    const got = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.equipment_id === lamp);
    const days = [...new Set(got.map((x) => x.day))];
    // Retired on the 5th: days 5-19 cost nothing.
    expect(days).toEqual([1, 2, 3, 4, 20, 21, 22, 23, 24, 25, 26].map(day));
    const early = got.filter((x) => x.day < day(5));
    expect(early.every((x) => x.first.id === toteA.id)).toBe(true);
    expect(sum(early)).toBeCloseTo(4 * 0.1 * 1.1 * 100, 6);
    const late = got.filter((x) => x.day >= day(20));
    expect(late.every((x) => x.first.id === toteB.id)).toBe(true);
    expect(sum(late)).toBeCloseTo(7 * 0.5 * 1.1 * 100, 6);
    const rows = (await energyDays(t.db, TZ, RANGE, NOW)).filter((r) => r.equipment_id === lamp);
    expect(rows[0]).toMatchObject({ watts: 10, day: day(1) });
    expect(rows.at(-1)).toMatchObject({ watts: 50, day: day(26) });
  });

  it("a system removed since leaves its share on the room", async () => {
    const lamp = await addEquipment({ name: "Shared lamp", watts: 50, hoursPerDay: 10 });
    const removed = randomUUID();
    await period(lamp, "2026-10-01T09:00", {
      serves: [
        { type: "system", id: toteA.id },
        { type: "system", id: removed },
      ],
    });
    const got = (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.ref.equipment_id === lamp);
    const on = (type: string, id: string) => sum(got.filter((x) => x.first.type === type && x.first.id === id));
    expect(got.some((x) => x.first.id === removed)).toBe(false);
    expect(on("room", roomId)).toBeGreaterThan(0);
    expect(on("room", roomId)).toBeCloseTo(on("system", toteA.id), 6);
  });

  it("the latest change on a day wins that day; days before the first period use it", async () => {
    const fan = await addEquipment({ name: "Period fan", watts: 99, hoursPerDay: 1 });
    await period(fan, "2026-11-10T08:00", { watts: 20 });
    await period(fan, "2026-11-12T08:00", { active: false });
    await period(fan, "2026-11-12T20:00", { watts: 30 });
    const rows = (await energyDays(t.db, TZ, RANGE, NOW)).filter((r) => r.equipment_id === fan);
    expect(rows).toHaveLength(26);
    expect(rows.find((r) => r.day === day(1))!.watts).toBe(20);
    expect(rows.find((r) => r.day === day(11))!.watts).toBe(20);
    expect(rows.find((r) => r.day === day(12))!.watts).toBe(30);
  });
});

describe("packet overruns", () => {
  const batch = async (packetId: string, sownCount: number, packetTaken: number) => {
    const tray = await vessel(roomId);
    const [b] = await t.db
      .insert(seedBatch)
      .values({ vesselId: tray.id, speciesId: "capsicum-annuum", sownAt: day(3), sownCount, packetId, packetTaken })
      .returning();
    return b!.id;
  };
  const seedsOf = async (ids: string[]) =>
    (await attribute(t.db, TZ, RANGE, NOW)).filter((x) => x.source === "seeds" && ids.includes(x.ref.batch_id!));

  it("a batch linked later never makes an exact packet charge more than it cost", async () => {
    const [pk] = await t.db
      .insert(seedPacket)
      .values({ speciesId: "capsicum-annuum", countKind: "exact", count: 0 })
      .returning();
    await addLine(day(1), { amountMinor: 1000, linkType: "packet", linkId: pk!.id });
    const a = await batch(pk!.id, 10, 10);
    const b = await batch(pk!.id, 10, 0);
    const got = await seedsOf([a, b]);
    expect(sum(got)).toBeCloseTo(1000, 9);
    expect(sum(got.filter((x) => x.ref.batch_id === b))).toBeCloseTo(500, 9);
  });

  it("a linked-later batch whose count rose is charged for every seed it sowed", async () => {
    const [pk] = await t.db
      .insert(seedPacket)
      .values({ speciesId: "capsicum-annuum", countKind: "exact", count: 8 })
      .returning();
    await addLine(day(1), { amountMinor: 1000, linkType: "packet", linkId: pk!.id });
    const b = await batch(pk!.id, 12, 2);
    // Started with 8 + 2 = 10 seeds, but the batch sowed 12: priced per 12.
    expect(sum(await seedsOf([b]))).toBeCloseTo(1000, 9);
  });

  it("an approximate packet sown past its count charges at most its price", async () => {
    const [pk] = await t.db
      .insert(seedPacket)
      .values({ speciesId: "capsicum-annuum", countKind: "approx", count: 20 })
      .returning();
    await addLine(day(1), { amountMinor: 1000, linkType: "packet", linkId: pk!.id });
    const got = await seedsOf([await batch(pk!.id, 15, 0), await batch(pk!.id, 15, 0)]);
    expect(sum(got)).toBeCloseTo(1000, 9);
  });
});

describe("occupancy", () => {
  it("plants in a system at noon of a day", async () => {
    const occ = (d: number) => occupantsAt(t.db, TZ, { type: "system", id: toteA.id }, day(d));
    expect((await occ(5)).plants.sort()).toEqual(basil.slice(0, 4).sort());
    expect((await occ(15)).plants.sort()).toEqual([basil[0], basil[3]].sort());
    expect((await occ(15)).batches).toEqual([]);
  });

  it("noon is local noon, across DST", () => {
    expect(noonIn(TZ, "2026-11-05").toISOString()).toBe("2026-11-05T11:00:00.000Z");
    expect(noonIn(TZ, "2026-07-05").toISOString()).toBe("2026-07-05T10:00:00.000Z");
    expect(noonIn(TZ, "2026-03-29").toISOString()).toBe("2026-03-29T10:00:00.000Z");
    expect(addDays("2026-03-28", 1)).toBe("2026-03-29");
  });
});
