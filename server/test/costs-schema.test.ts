import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  energyPrice,
  marketPrice,
  photo,
  product,
  productContainer,
  purchase,
  purchaseLine,
  purchaseShare,
  species,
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
          .values({ lineId: line.id, targetType: "plant", targetId: crypto.randomUUID(), typed: 50, shareMinor: 930 })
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

  it("refuses a second line linking the same packet, allows two for one product", async () => {
    const p = await newPurchase();
    const id1 = crypto.randomUUID();
    const mk = (linkType: string, linkId: string, position: number) =>
      t.db.insert(purchaseLine).values({ purchaseId: p.id, position, what: "x", amountMinor: 10, linkType, linkId });
    await mk("packet", id1, 0);
    await expect(mk("packet", id1, 1)).rejects.toSatisfy(refusedBy("purchase_line_link_unique"));
    const prod = crypto.randomUUID();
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
