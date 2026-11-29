import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  equipment,
  equipmentServes,
  healthIssue,
  location,
  maintenance,
  plant,
  product,
  productContainer,
  productUse,
  species,
  treatment,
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

async function seed() {
  const [loc0] = await t.db.insert(location).values({ name: "Room" }).returning();
  const loc = def(loc0);
  const [eq1a] = await t.db
    .insert(equipment)
    .values({ locationId: loc.id, kind: "light", name: "LED panel", watts: 45, hoursPerDay: 16 })
    .returning();
  await t.db.insert(equipmentServes).values({ equipmentId: def(eq1a).id, targetType: "system", targetId: loc.id });
  const [p0] = await t.db.insert(product).values({ name: "Grow A", productRole: "nutrient", unit: "l" }).returning();
  const p = def(p0);
  const [c0] = await t.db
    .insert(productContainer)
    .values({ productId: p.id, size: 5, openedOn: "2026-11-01" })
    .returning();
  const c = def(c0);
  const [m0] = await t.db
    .insert(maintenance)
    .values({ scopeType: "system", scopeId: loc.id, kind: "reservoir_change", time: new Date() })
    .returning();
  return { loc, eq1: def(eq1a), p, c, m: def(m0) };
}

describe("gear tables (0017)", () => {
  it("stores a row in each table with defaults", async () => {
    const { eq1, p, c, m } = await seed();
    expect(eq1.power).toBe("fixed");
    expect(eq1.status).toBe("active");
    expect(eq1.inUseSince).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(p.doseByStage).toEqual({});
    const [u0] = await t.db
      .insert(productUse)
      .values({
        productId: p.id,
        containerId: c.id,
        amount: 40,
        time: new Date(),
        targetType: "system",
        targetId: m.scopeId,
        maintenanceId: m.id,
        context: "care",
      })
      .returning();
    expect(def(u0).amount).toBe(40);
  });

  it("refuses a use tied to both a care log and a treatment", async () => {
    const { p, c, m } = await seed();
    await expect(
      t.db.insert(productUse).values({
        productId: p.id,
        containerId: c.id,
        amount: 1,
        time: new Date(),
        targetType: "system",
        targetId: m.scopeId,
        maintenanceId: m.id,
        treatmentId: m.id,
        context: "care",
      }),
    ).rejects.toSatisfy(refusedBy("product_use_one_log_check"));
  });

  it("deletes a use with its care log", async () => {
    const { p, c, m } = await seed();
    const [u0] = await t.db
      .insert(productUse)
      .values({
        productId: p.id,
        containerId: c.id,
        amount: 5,
        time: new Date(),
        targetType: "system",
        targetId: m.scopeId,
        maintenanceId: m.id,
        context: "care",
      })
      .returning();
    await t.db.delete(maintenance).where(eq(maintenance.id, m.id));
    expect(
      await t.db
        .select()
        .from(productUse)
        .where(eq(productUse.id, def(u0).id)),
    ).toEqual([]);
  });

  it("refuses hours_per_day over 24, zero watts and a zero amount", async () => {
    const { loc, p, c } = await seed();
    const base = { locationId: loc.id, kind: "fan", name: "Fan" };
    await expect(t.db.insert(equipment).values({ ...base, hoursPerDay: 25 })).rejects.toSatisfy(
      refusedBy("equipment_hours_check"),
    );
    await expect(t.db.insert(equipment).values({ ...base, watts: 0 })).rejects.toSatisfy(
      refusedBy("equipment_watts_check"),
    );
    await expect(
      t.db.insert(productUse).values({
        productId: p.id,
        containerId: c.id,
        amount: 0,
        time: new Date(),
        targetType: "system",
        targetId: loc.id,
        context: "other",
      }),
    ).rejects.toSatisfy(refusedBy("product_use_amount_check"));
  });

  it("deletes a use with its treatment", async () => {
    const { p, c } = await seed();
    const [sp] = await t.db.insert(species).values({ id: "basil", source: "user", data: {} }).returning();
    const [pl] = await t.db
      .insert(plant)
      .values({ name: "Basil 1", speciesId: def(sp).id, origin: "bought", acquiredAt: "2026-11-01" })
      .returning();
    const [hi] = await t.db
      .insert(healthIssue)
      .values({ plantId: def(pl).id, kind: "pest", name: "Aphids", severity: "low", startedAt: new Date() })
      .returning();
    const [tr] = await t.db
      .insert(treatment)
      .values({ healthIssueId: def(hi).id, time: new Date(), what: "Soap spray" })
      .returning();
    const [u] = await t.db
      .insert(productUse)
      .values({
        productId: p.id,
        containerId: c.id,
        amount: 3,
        time: new Date(),
        targetType: "plant",
        targetId: def(pl).id,
        treatmentId: def(tr).id,
        context: "treatment",
      })
      .returning();
    await t.db.delete(treatment).where(eq(treatment.id, def(tr).id));
    expect(
      await t.db
        .select()
        .from(productUse)
        .where(eq(productUse.id, def(u).id)),
    ).toEqual([]);
  });

  it("deletes serves with their equipment and containers with their product", async () => {
    const { eq1, p } = await seed();
    await t.db.delete(equipment).where(eq(equipment.id, eq1.id));
    expect(await t.db.select().from(equipmentServes).where(eq(equipmentServes.equipmentId, eq1.id))).toEqual([]);
    await t.db.delete(product).where(eq(product.id, p.id));
    expect(await t.db.select().from(productContainer).where(eq(productContainer.productId, p.id))).toEqual([]);
  });
});
