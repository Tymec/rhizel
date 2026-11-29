import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  energyPrice,
  harvest,
  location,
  marketPrice,
  photo,
  plant,
  product,
  productContainer,
  purchase,
  purchaseLine,
  purchaseShare,
  seedBatch,
  species,
  vessel,
} from "../src/db/schema.js";
import { makeTestApp, type TestApp } from "./helpers.js";

let t: TestApp;
beforeAll(async () => {
  t = await makeTestApp();
});
afterAll(async () => t.close());

const refusedBy = (name: string) => (e: Error) =>
  String((e.cause as Error | undefined)?.message ?? e.message).includes(name);

function def<T>(v: T | undefined): T {
  if (v === undefined) throw new Error("row missing");
  return v;
}

const newPurchase = async () =>
  def((await t.db.insert(purchase).values({ boughtOn: "2026-11-20", shop: "Shop" }).returning())[0]);

let n = 0;
const newSpecies = async () =>
  def(
    (
      await t.db
        .insert(species)
        .values({ id: `sp-${++n}`, source: "user", data: {} })
        .returning()
    )[0],
  );

/** A real plant: rows pointing at a plant by type + id are guarded like a foreign key (0022). */
const newPlant = async () =>
  def(
    (
      await t.db
        .insert(plant)
        .values({ name: "P", speciesId: (await newSpecies()).id, origin: "bought", acquiredAt: "2026-11-01" })
        .returning()
    )[0],
  ).id;

describe("costs tables (0020)", () => {
  it("stores a row in each table with defaults", async () => {
    const p = await newPurchase();
    const line = def(
      (
        await t.db
          .insert(purchaseLine)
          .values({ purchaseId: p.id, position: 0, what: "Seeds", amountMinor: 1860 })
          .returning()
      )[0],
    );
    expect(line.quantity).toBe(1);
    expect(line.amountMinor).toBe(1860);
    const sh = def(
      (
        await t.db
          .insert(purchaseShare)
          .values({ lineId: line.id, targetType: "plant", targetId: await newPlant(), typed: 50, shareMinor: 930 })
          .returning()
      )[0],
    );
    expect(sh.typed).toBe(50);
    const e = def((await t.db.insert(energyPrice).values({ fromOn: "2026-01-01", perKwh: 1.2345 }).returning())[0]);
    expect(e.perKwh).toBe(1.2345);
    const sp = await newSpecies();
    const m = def(
      (await t.db.insert(marketPrice).values({ speciesId: sp.id, fromOn: "2026-01-01", perKg: 12 }).returning())[0],
    );
    expect(m.perKg).toBe(12);
    expect(m.perPiece).toBeNull();
  });

  it("refuses bad rows", async () => {
    const p = await newPurchase();
    const base = { purchaseId: p.id, position: 0, what: "x", amountMinor: 100 };
    await expect(t.db.insert(purchaseLine).values({ ...base, amountMinor: -1 })).rejects.toSatisfy(
      refusedBy("purchase_line_amount_check"),
    );
    await expect(t.db.insert(purchaseLine).values({ ...base, quantity: 0 })).rejects.toSatisfy(
      refusedBy("purchase_line_quantity_check"),
    );
    await expect(t.db.insert(purchaseLine).values({ ...base, linkType: "packet" })).rejects.toSatisfy(
      refusedBy("purchase_line_link_pair_check"),
    );
    await expect(
      t.db.insert(purchaseLine).values({ ...base, linkType: "packet", linkId: crypto.randomUUID(), splitMode: "even" }),
    ).rejects.toSatisfy(refusedBy("purchase_line_link_split_check"));
    await expect(t.db.insert(energyPrice).values({ fromOn: "2026-02-01", perKwh: 0 })).rejects.toSatisfy(
      refusedBy("energy_price_per_kwh_check"),
    );
    const sp = await newSpecies();
    await expect(t.db.insert(marketPrice).values({ speciesId: sp.id, fromOn: "2026-02-01" })).rejects.toSatisfy(
      refusedBy("market_price_one_check"),
    );
  });

  it("refuses unknown link, split and target types and duplicate prices", async () => {
    const p = await newPurchase();
    const base = { purchaseId: p.id, position: 0, what: "x", amountMinor: 100 };
    await expect(
      t.db.insert(purchaseLine).values({ ...base, linkType: "bogus", linkId: crypto.randomUUID() }),
    ).rejects.toSatisfy(refusedBy("purchase_line_link_type_check"));
    await expect(t.db.insert(purchaseLine).values({ ...base, splitMode: "bogus" })).rejects.toSatisfy(
      refusedBy("purchase_line_split_mode_check"),
    );
    const line = def((await t.db.insert(purchaseLine).values(base).returning())[0]);
    await expect(
      t.db
        .insert(purchaseShare)
        .values({ lineId: line.id, targetType: "bogus", targetId: crypto.randomUUID(), shareMinor: 1 }),
    ).rejects.toSatisfy(refusedBy("purchase_share_target_type_check"));
    await t.db.insert(energyPrice).values({ fromOn: "2030-01-01", perKwh: 1 });
    await expect(t.db.insert(energyPrice).values({ fromOn: "2030-01-01", perKwh: 2 })).rejects.toSatisfy(
      refusedBy("energy_price_from_on_unique"),
    );
    const sp = await newSpecies();
    await t.db.insert(marketPrice).values({ speciesId: sp.id, fromOn: "2030-01-01", perPiece: 0.5 });
    await expect(
      t.db.insert(marketPrice).values({ speciesId: sp.id, fromOn: "2030-01-01", perKg: 1 }),
    ).rejects.toSatisfy(refusedBy("market_price_species_from_unique"));
    const [m] = await t.db.select().from(marketPrice).where(eq(marketPrice.speciesId, sp.id));
    expect(m?.perPiece).toBe(0.5);
    expect(m?.perKg).toBeNull();
  });

  it("stores harvest.value_minor and seed_batch.done_at", async () => {
    const sp = await newSpecies();
    const pl = def(
      (
        await t.db
          .insert(plant)
          .values({ name: "P", speciesId: sp.id, origin: "bought", acquiredAt: "2026-11-01" })
          .returning()
      )[0],
    );
    const h = def(
      (
        await t.db.insert(harvest).values({ plantId: pl.id, time: new Date(), count: 3, valueMinor: 450 }).returning()
      )[0],
    );
    expect(h.valueMinor).toBe(450);
    const loc = def((await t.db.insert(location).values({ name: "R" }).returning())[0]);
    const v = def(
      (
        await t.db
          .insert(vessel)
          .values({ locationId: loc.id, name: "Tray", kind: "cube_tray", medium: "rockwool" })
          .returning()
      )[0],
    );
    const done = new Date("2026-11-20T10:00:00Z");
    const b = def(
      (
        await t.db
          .insert(seedBatch)
          .values({ vesselId: v.id, speciesId: sp.id, sownAt: "2026-11-01", sownCount: 5, doneAt: done })
          .returning()
      )[0],
    );
    expect(b.doneAt?.toISOString()).toBe(done.toISOString());
    const [fresh] = await t.db.select().from(seedBatch).where(eq(seedBatch.id, b.id));
    expect(fresh?.doneAt).not.toBeNull();
  });

  it("refuses a second line linking the same packet, allows two for one product", async () => {
    const p = await newPurchase();
    const id1 = crypto.randomUUID();
    const mk = (linkType: string, linkId: string, position: number) =>
      t.db.insert(purchaseLine).values({ purchaseId: p.id, position, what: "x", amountMinor: 10, linkType, linkId });
    await mk("packet", id1, 0);
    await expect(mk("packet", id1, 1)).rejects.toSatisfy(refusedBy("purchase_line_link_unique"));
    const prod = crypto.randomUUID();
    for (const type of ["equipment", "plant"]) {
      const lid = type === "plant" ? await newPlant() : crypto.randomUUID();
      await mk(type, lid, 10);
      await expect(mk(type, lid, 11)).rejects.toSatisfy(refusedBy("purchase_line_link_unique"));
    }
    await mk("product", prod, 2);
    await mk("product", prod, 3);
  });

  it("deleting a purchase removes lines and shares and nulls a container's line", async () => {
    const p = await newPurchase();
    const line = def(
      (
        await t.db
          .insert(purchaseLine)
          .values({ purchaseId: p.id, position: 0, what: "Grow A", amountMinor: 5000 })
          .returning()
      )[0],
    );
    await t.db
      .insert(purchaseShare)
      .values({ lineId: line.id, targetType: "system", targetId: crypto.randomUUID(), shareMinor: 5000 });
    const prod = def(
      (await t.db.insert(product).values({ name: "G", productRole: "nutrient", unit: "l" }).returning())[0],
    );
    const c = def(
      (
        await t.db
          .insert(productContainer)
          .values({ productId: prod.id, size: 1, openedOn: "2026-11-01", purchaseLineId: line.id })
          .returning()
      )[0],
    );
    await t.db.delete(purchase).where(eq(purchase.id, p.id));
    expect(await t.db.select().from(purchaseLine).where(eq(purchaseLine.id, line.id))).toHaveLength(0);
    expect(await t.db.select().from(purchaseShare).where(eq(purchaseShare.lineId, line.id))).toHaveLength(0);
    const after = def((await t.db.select().from(productContainer).where(eq(productContainer.id, c.id)))[0]);
    expect(after.purchaseLineId).toBeNull();
  });

  it("accepts a photo owned by a purchase", async () => {
    const p = await newPurchase();
    const [ph] = await t.db
      .insert(photo)
      .values({ ownerType: "purchase", ownerId: p.id, file: "a.jpg", thumb: "a-t.jpg", takenAt: new Date() })
      .returning();
    expect(ph?.ownerType).toBe("purchase");
  });
});
